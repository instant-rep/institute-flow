"""Institute fee manager API (FastAPI + Supabase PostgreSQL)."""
import base64
import csv
import io
import os
import re
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr
from datetime import date
from decimal import ROUND_DOWN, Decimal
from typing import Literal, Optional

import httpx
from dateutil.relativedelta import relativedelta
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field

load_dotenv()
SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SUPABASE_ANON_KEY = os.environ["SUPABASE_ANON_KEY"]
# Secret key, only needed for adding staff logins and resetting their passwords.
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
# Optional: a mailbox for sending receipts. For Gmail, SMTP_PASSWORD is a 16-letter app password.
SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "465"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "").replace(" ", "")

# prepare_threshold=None keeps this working with Supabase's pooler connection.
pool = ConnectionPool(
    os.environ["DATABASE_URL"],
    min_size=0,  # serverless friendly: no idle connections kept open
    max_size=5,
    kwargs={"row_factory": dict_row, "prepare_threshold": None},
    open=True,
)

app = FastAPI(title="Institute fee manager API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)

ALL_ROLES = ("owner", "manager", "staff")
MANAGEMENT = ("owner", "manager")
bearer = HTTPBearer(auto_error=False)


# ---------- login and roles ----------

class User(BaseModel):
    id: str
    name: str
    role: str


def current_user(creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer)) -> User:
    """Check the Supabase login token, then load the person's role."""
    if not creds:
        raise HTTPException(401, "Sign in first.")
    try:
        r = httpx.get(
            f"{SUPABASE_URL}/auth/v1/user",
            headers={"Authorization": f"Bearer {creds.credentials}", "apikey": SUPABASE_ANON_KEY},
            timeout=10,
        )
    except httpx.HTTPError:
        raise HTTPException(503, "Can't reach the login service. Try again.")
    if r.status_code != 200:
        raise HTTPException(401, "Your session expired. Sign in again.")
    uid = r.json()["id"]
    with pool.connection() as conn:
        p = conn.execute(
            "select full_name, role, active from profiles where id = %s::uuid", (uid,)
        ).fetchone()
    if not p:
        raise HTTPException(403, "Your account has no access yet. Ask the owner to add you.")
    if not p["active"]:
        raise HTTPException(403, "Your login has been turned off. Ask the owner.")
    return User(id=uid, name=p["full_name"], role=p["role"])


def require(*roles: str):
    def check(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(403, "You don't have access to this.")
        return user
    return check


@app.get("/me")
def me(user: User = Depends(current_user)):
    return user


# ---------- courses ----------

class CourseIn(BaseModel):
    name: str = Field(min_length=2)
    default_fee: Optional[Decimal] = Field(default=None, gt=0)


@app.get("/courses")
def list_courses(user: User = Depends(current_user)):
    with pool.connection() as conn:
        return conn.execute(
            "select id, name, default_fee from courses where active order by name"
        ).fetchall()


@app.post("/courses", status_code=201)
def add_course(body: CourseIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        exists = conn.execute(
            "select 1 from courses where lower(name) = lower(%s)", (body.name.strip(),)
        ).fetchone()
        if exists:
            raise HTTPException(409, "That course already exists.")
        return conn.execute(
            "insert into courses (name, default_fee) values (%s, %s) returning id, name, default_fee",
            (body.name.strip(), body.default_fee),
        ).fetchone()


# ---------- enroll ----------

class EnrollIn(BaseModel):
    # Either pass student_id for an existing student, or the new student's details.
    student_id: Optional[int] = None
    name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    guardian_name: Optional[str] = None
    course_id: int
    total_fee: Decimal = Field(gt=0)
    installments: int = Field(ge=1, le=24)
    months_between: int = Field(ge=1, le=12)
    start_date: date = Field(default_factory=date.today)


@app.post("/enroll", status_code=201)
def enroll(body: EnrollIn, user: User = Depends(require(*ALL_ROLES))):
    if not body.student_id and not (body.name and body.name.strip()):
        raise HTTPException(422, "Enter the student name.")
    total = body.total_fee.quantize(Decimal("0.01"))
    # Whole-rupee installments when the fee is in whole rupees; the last term takes the remainder.
    step = Decimal("1") if total == total.to_integral_value() else Decimal("0.01")
    each = (total / body.installments).quantize(step, ROUND_DOWN)
    if each <= 0:
        raise HTTPException(422, "Total fee is too small for that many installments.")

    with pool.connection() as conn:  # one transaction: all rows are saved, or none
        if body.student_id:
            s = conn.execute(
                "select id, status from students where id = %s", (body.student_id,)
            ).fetchone()
            if not s:
                raise HTTPException(404, "Student not found.")
            if s["status"] != "Active":
                raise HTTPException(409, "This student has left. Reactivate them first.")
            sid = s["id"]
        else:
            sid = conn.execute(
                """insert into students (name, phone, email, guardian_name, joined_on, created_by)
                   values (%s, %s, %s, %s, %s, %s::uuid) returning id""",
                (body.name.strip(), body.phone, body.email, body.guardian_name,
                 body.start_date, user.id),
            ).fetchone()["id"]

        if not conn.execute(
            "select 1 from courses where id = %s and active", (body.course_id,)
        ).fetchone():
            raise HTTPException(404, "Course not found.")

        eid = conn.execute(
            """insert into enrollments (student_id, course_id, total_fee, installments, start_date)
               values (%s, %s, %s, %s, %s) returning id""",
            (sid, body.course_id, total, body.installments, body.start_date),
        ).fetchone()["id"]

        terms = []
        for i in range(body.installments):
            amount = each if i < body.installments - 1 else total - each * (body.installments - 1)
            due = body.start_date + relativedelta(months=i * body.months_between)
            terms.append((eid, i + 1, due, amount))
        with conn.cursor() as cur:
            cur.executemany(
                "insert into fee_schedule (enrollment_id, term_no, due_date, amount) values (%s, %s, %s, %s)",
                terms,
            )
    return {"student_id": sid, "enrollment_id": eid, "terms": len(terms)}


# ---------- payments ----------

class PaymentIn(BaseModel):
    enrollment_id: int
    amount: Decimal = Field(gt=0)
    mode: Literal["UPI", "Cash", "Card", "Bank transfer"]
    paid_date: date = Field(default_factory=date.today)


@app.post("/payments", status_code=201)
def add_payment(body: PaymentIn, user: User = Depends(require(*ALL_ROLES))):
    amount = body.amount.quantize(Decimal("0.01"))
    if body.paid_date > date.today():
        raise HTTPException(422, "Payment date can't be in the future.")
    with pool.connection() as conn:
        # Lock this enrollment so two people can't overpay at the same moment.
        e = conn.execute(
            """select e.total_fee, e.status, s.status as student_status
               from enrollments e join students s on s.id = e.student_id
               where e.id = %s for update of e""",
            (body.enrollment_id,),
        ).fetchone()
        if not e:
            raise HTTPException(404, "Enrollment not found.")
        if e["status"] != "Active" or e["student_status"] != "Active":
            raise HTTPException(409, "This student isn't active. Reactivate them to record payments.")
        paid = conn.execute(
            "select coalesce(sum(amount), 0) as paid from payments where enrollment_id = %s",
            (body.enrollment_id,),
        ).fetchone()["paid"]
        balance = e["total_fee"] - paid
        if amount > balance:
            raise HTTPException(422, f"Amount is more than the balance of {balance}.")
        row = conn.execute(
            """insert into payments (enrollment_id, amount, paid_date, mode, received_by)
               values (%s, %s, %s, %s, %s::uuid) returning id, receipt_no""",
            (body.enrollment_id, amount, body.paid_date, body.mode, user.id),
        ).fetchone()
    return {"payment_id": row["id"], "receipt_no": row["receipt_no"], "balance_after": balance - amount}


# ---------- email a receipt ----------

class ReceiptEmailIn(BaseModel):
    receipt_no: str = Field(min_length=1, max_length=40)
    to: str = Field(min_length=3, max_length=254)
    pdf_base64: str = Field(min_length=10, max_length=4_000_000)


EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


@app.post("/receipts/email")
def email_receipt(body: ReceiptEmailIn, user: User = Depends(require(*ALL_ROLES))):
    """Send the receipt PDF (made in the browser) to the student's email."""
    if not (SMTP_USER and SMTP_PASSWORD):
        raise HTTPException(503, "Email isn't set up yet. Add SMTP_USER and SMTP_PASSWORD in Vercel, then redeploy.")
    to = body.to.strip()
    if not EMAIL_RE.match(to):
        raise HTTPException(422, "Enter a valid email address.")
    try:
        pdf = base64.b64decode(body.pdf_base64, validate=True)
    except ValueError:
        raise HTTPException(422, "The receipt file is damaged. Try again.")
    if not pdf.startswith(b"%PDF"):
        raise HTTPException(422, "The receipt file is damaged. Try again.")
    with pool.connection() as conn:
        p = conn.execute(
            """select p.receipt_no, p.amount, p.paid_date, s.name, c.name as course
               from payments p join enrollments e on e.id = p.enrollment_id
               join students s on s.id = e.student_id join courses c on c.id = e.course_id
               where p.receipt_no = %s""",
            (body.receipt_no,),
        ).fetchone()
    if not p:
        raise HTTPException(404, "Receipt not found.")

    msg = EmailMessage()
    msg["Subject"] = f"Payment receipt {p['receipt_no']} - SEEYAM"
    msg["From"] = formataddr(("SEEYAM", SMTP_USER))
    msg["To"] = to
    msg.set_content(
        f"Dear {p['name']},\n\n"
        f"Thank you for your payment of Rs. {p['amount']:,} on {p['paid_date']:%d %b %Y} "
        f"towards {p['course']}.\n"
        f"Your receipt {p['receipt_no']} is attached.\n\n"
        "Regards,\nSEEYAM\nFirst floor, Neela Arcade, No. 7, 200 Feet Radial Rd, Thoraipakkam, Chennai 600097\n"
    )
    msg.add_attachment(pdf, maintype="application", subtype="pdf",
                       filename=f"Seeyam-receipt-{p['receipt_no']}.pdf")
    try:
        ctx = ssl.create_default_context()
        if SMTP_PORT == 465:
            server = smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, context=ctx, timeout=20)
        else:
            server = smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=20)
            server.starttls(context=ctx)
        with server:
            server.login(SMTP_USER, SMTP_PASSWORD)
            server.send_message(msg)
    except smtplib.SMTPAuthenticationError:
        raise HTTPException(502, "The mailbox refused the sign-in. Check SMTP_USER and the app password in Vercel.")
    except (smtplib.SMTPException, OSError) as e:
        raise HTTPException(502, f"Could not send the email ({e.__class__.__name__}). Try again in a minute.")
    return {"sent_to": to}


# ---------- students and reports ----------

def student_rows(conn, q: str, status: str, pending_only: bool):
    return conn.execute(
        """select enrollment_id, student_id,
                  'STU-' || lpad(student_id::text, 4, '0') as student_code,
                  name, phone, course, student_status, enrollment_status,
                  total_fee, paid, balance, next_due
           from vw_enrollment_summary
           where (%(st)s = 'All' or student_status = %(st)s)
             and (%(q)s = '' or name ilike %(like)s or course ilike %(like)s)
             and (not %(pend)s or balance > 0)
           order by name, enrollment_id""",
        {"st": status, "q": q.strip(), "like": f"%{q.strip()}%", "pend": pending_only},
    ).fetchall()


@app.get("/students")
def list_students(
    q: str = "",
    status: Literal["Active", "Left", "All"] = "Active",
    pending_only: bool = False,
    user: User = Depends(current_user),
):
    """All-students report, one row per enrollment, with totals."""
    with pool.connection() as conn:
        rows = student_rows(conn, q, status, pending_only)
    return {
        "rows": rows,
        "totals": {
            "total_fee": sum(r["total_fee"] for r in rows),
            "paid": sum(r["paid"] for r in rows),
            "balance": sum(r["balance"] for r in rows),
        },
    }


@app.get("/students/{student_id}/report")
def student_report(student_id: int, user: User = Depends(current_user)):
    """Student-wise report: fee, installment schedule, payment history, balance."""
    with pool.connection() as conn:
        s = conn.execute(
            """select s.id, 'STU-' || lpad(s.id::text, 4, '0') as student_code,
                      s.name, s.phone, s.email, s.guardian_name, s.joined_on,
                      s.status, s.left_on, s.left_reason, d.full_name as deactivated_by
               from students s left join profiles d on d.id = s.deactivated_by
               where s.id = %s""",
            (student_id,),
        ).fetchone()
        if not s:
            raise HTTPException(404, "Student not found.")
        enrollments = conn.execute(
            """select enrollment_id, course, enrollment_status, total_fee, paid, balance, next_due
               from vw_enrollment_summary where student_id = %s order by enrollment_id""",
            (student_id,),
        ).fetchall()
        for e in enrollments:
            e["schedule"] = conn.execute(
                """select term_no, due_date, amount, remaining, status
                   from vw_term_status where enrollment_id = %s order by term_no""",
                (e["enrollment_id"],),
            ).fetchall()
            e["payments"] = conn.execute(
                """select p.receipt_no, p.paid_date, p.mode, p.amount, r.full_name as received_by
                   from payments p left join profiles r on r.id = p.received_by
                   where p.enrollment_id = %s order by p.paid_date, p.id""",
                (e["enrollment_id"],),
            ).fetchall()
    return {"student": s, "enrollments": enrollments}


@app.get("/reports/students.csv")
def export_csv(
    q: str = "",
    status: Literal["Active", "Left", "All"] = "Active",
    pending_only: bool = False,
    user: User = Depends(require(*ALL_ROLES)),
):
    with pool.connection() as conn:
        rows = student_rows(conn, q, status, pending_only)
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["ID", "Name", "Phone", "Course", "Status", "Total fee", "Paid", "Balance", "Next due"])
    for r in rows:
        w.writerow([r["student_code"], r["name"], r["phone"], r["course"], r["student_status"],
                    r["total_fee"], r["paid"], r["balance"], r["next_due"] or ""])
    return StreamingResponse(
        iter([out.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=students-fee-report.csv"},
    )


@app.get("/bootstrap")
def bootstrap(user: User = Depends(current_user)):
    """Everything the screen needs in one call: courses, and each student with their
    latest enrollment, its installment schedule and payment history."""
    with pool.connection() as conn:
        courses = conn.execute(
            "select id, name, default_fee from courses where active order by name"
        ).fetchall()
        students = conn.execute(
            """select s.id as sid, 'STU-' || lpad(s.id::text, 4, '0') as id,
                      s.name, coalesce(s.phone, '') as phone, coalesce(s.email, '') as email,
                      s.joined_on as joined, s.status, s.left_on as "leftDate",
                      s.left_reason as "leftReason", d.full_name as "deactivatedBy",
                      e.id as eid, c.name as course, e.total_fee as total, e.start_date
               from students s
               join lateral (select * from enrollments e where e.student_id = s.id
                             order by e.id desc limit 1) e on true
               join courses c on c.id = e.course_id
               left join profiles d on d.id = s.deactivated_by
               order by s.id"""
        ).fetchall()
        schedule = conn.execute(
            "select enrollment_id, term_no as term, due_date as due, amount from fee_schedule order by enrollment_id, term_no"
        ).fetchall()
        payments = conn.execute(
            """select p.enrollment_id, p.paid_date as date, p.receipt_no as receipt, p.mode,
                      p.amount, coalesce(r.full_name, '') as by
               from payments p left join profiles r on r.id = p.received_by
               order by p.enrollment_id, p.paid_date, p.id"""
        ).fetchall()
    by_e_sched, by_e_pay = {}, {}
    for t in schedule:
        by_e_sched.setdefault(t.pop("enrollment_id"), []).append(t)
    for p in payments:
        by_e_pay.setdefault(p.pop("enrollment_id"), []).append(p)
    for s in students:
        s["schedule"] = by_e_sched.get(s["eid"], [])
        s["payments"] = by_e_pay.get(s["eid"], [])
    return {"courses": courses, "students": students}


# ---------- deactivate and reactivate ----------

class DeactivateIn(BaseModel):
    reason: str = Field(min_length=2)
    left_on: date = Field(default_factory=date.today)


@app.post("/students/{student_id}/deactivate")
def deactivate(student_id: int, body: DeactivateIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        done = conn.execute(
            """update students set status = 'Left', left_on = %s, left_reason = %s,
                      deactivated_by = %s::uuid
               where id = %s and status = 'Active' returning id""",
            (body.left_on, body.reason.strip(), user.id, student_id),
        ).fetchone()
        if not done:
            raise HTTPException(409, "Student not found or already left.")
        # Unpaid enrollments are cancelled, so their open terms stop showing as overdue.
        conn.execute(
            """update enrollments e set status = 'Cancelled'
               where e.student_id = %s and e.status = 'Active'
                 and e.total_fee > (select coalesce(sum(amount), 0) from payments
                                    where enrollment_id = e.id)""",
            (student_id,),
        )
    return {"status": "Left"}


@app.post("/students/{student_id}/reactivate")
def reactivate(student_id: int, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        done = conn.execute(
            """update students set status = 'Active', left_on = null, left_reason = null,
                      deactivated_by = null
               where id = %s and status = 'Left' returning id""",
            (student_id,),
        ).fetchone()
        if not done:
            raise HTTPException(409, "Student not found or already active.")
        conn.execute(
            "update enrollments set status = 'Active' where student_id = %s and status = 'Cancelled'",
            (student_id,),
        )
    return {"status": "Active"}


# ---------- staff logins (Settings) ----------
# Owners manage everyone; managers can add and manage staff only.

class NewUserIn(BaseModel):
    full_name: str = Field(min_length=2)
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=8)
    role: Literal["owner", "manager", "staff"] = "staff"


class PasswordIn(BaseModel):
    password: str = Field(min_length=8)


def admin_headers() -> dict:
    # New Supabase secret keys (sb_secret_...) are not JWTs and go only in the apikey
    # header. Legacy service_role keys (JWTs) also need the Authorization header.
    h = {"apikey": SUPABASE_SERVICE_ROLE_KEY}
    if not SUPABASE_SERVICE_ROLE_KEY.startswith("sb_"):
        h["Authorization"] = f"Bearer {SUPABASE_SERVICE_ROLE_KEY}"
    return h


def admin_auth(method: str, path: str, body: Optional[dict] = None) -> dict:
    """Call the Supabase Auth admin API with the secret service role key."""
    if not SUPABASE_SERVICE_ROLE_KEY:
        raise HTTPException(503, "Adding logins needs SUPABASE_SERVICE_ROLE_KEY in Vercel settings.")
    try:
        r = httpx.request(
            method, f"{SUPABASE_URL}/auth/v1/admin/{path}", json=body, timeout=15,
            headers=admin_headers(),
        )
    except httpx.HTTPError:
        raise HTTPException(503, "Can't reach the login service. Try again.")
    if r.status_code >= 400:
        msg = ""
        try:
            j = r.json()
            msg = j.get("msg") or j.get("message") or j.get("error_description") or ""
        except ValueError:
            pass
        if r.status_code == 422 or "already" in msg.lower():
            raise HTTPException(409, "A login with this email already exists.")
        raise HTTPException(502, msg or "The login service refused the request.")
    return r.json() if r.content else {}


def check_can_manage(user: User, target_role: str):
    if user.role != "owner" and target_role != "staff":
        raise HTTPException(403, "Only the owner can manage owner and manager logins.")


def target_profile(conn, uid: str) -> dict:
    p = conn.execute("select id, role, active from profiles where id = %s::uuid", (uid,)).fetchone()
    if not p:
        raise HTTPException(404, "Login not found.")
    return p


@app.get("/users")
def list_users(user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        return conn.execute(
            """select p.id::text as id, p.full_name as name, u.email, p.role, p.active,
                      u.last_sign_in_at as last_sign_in
               from profiles p left join auth.users u on u.id = p.id
               order by p.active desc, case p.role when 'owner' then 0 when 'manager' then 1 else 2 end, p.full_name"""
        ).fetchall()


@app.post("/users", status_code=201)
def add_user(body: NewUserIn, user: User = Depends(require(*MANAGEMENT))):
    check_can_manage(user, body.role)
    created = admin_auth("POST", "users", {
        "email": body.email.strip().lower(), "password": body.password, "email_confirm": True,
        "user_metadata": {"full_name": body.full_name.strip()},
    })
    uid = created.get("id") or (created.get("user") or {}).get("id")
    try:
        with pool.connection() as conn:
            conn.execute(
                "insert into profiles (id, full_name, role) values (%s::uuid, %s, %s)",
                (uid, body.full_name.strip(), body.role),
            )
    except Exception:
        admin_auth("DELETE", f"users/{uid}")  # don't leave a login with no role behind
        raise HTTPException(500, "Could not save the new login. Try again.")
    return {"id": uid, "name": body.full_name.strip(), "role": body.role}


@app.post("/users/{uid}/password")
def reset_password(uid: str, body: PasswordIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        check_can_manage(user, target_profile(conn, uid)["role"])
    admin_auth("PUT", f"users/{uid}", {"password": body.password})
    return {"ok": True}


@app.post("/users/{uid}/active")
def set_active(uid: str, active: bool, user: User = Depends(require(*MANAGEMENT))):
    if uid == user.id:
        raise HTTPException(409, "You can't turn off your own login.")
    with pool.connection() as conn:
        check_can_manage(user, target_profile(conn, uid)["role"])
        conn.execute("update profiles set active = %s where id = %s::uuid", (active, uid))
    return {"ok": True}


# ---------- dashboard ----------

@app.get("/dashboard")
def dashboard(user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        totals = conn.execute(
            """select count(distinct student_id) as active_students,
                      coalesce(sum(total_fee), 0) as total_fee,
                      coalesce(sum(paid), 0) as collected,
                      coalesce(sum(balance), 0) as outstanding
               from vw_enrollment_summary
               where student_status = 'Active' and enrollment_status = 'Active'"""
        ).fetchone()
        left_unpaid = conn.execute(
            "select coalesce(sum(balance), 0) as unpaid from vw_enrollment_summary where student_status = 'Left'"
        ).fetchone()["unpaid"]
        monthly = conn.execute(
            """select to_char(date_trunc('month', paid_date), 'YYYY-MM') as month, sum(amount) as collected
               from payments
               where paid_date >= date_trunc('month', current_date) - interval '5 months'
               group by 1 order by 1"""
        ).fetchall()
        courses = conn.execute(
            """select course, count(*) as students, sum(total_fee) as total_fee, sum(paid) as collected
               from vw_enrollment_summary
               where student_status = 'Active' and enrollment_status = 'Active'
               group by course order by course"""
        ).fetchall()
        overdue = conn.execute(
            """select s.student_id, s.name, s.course, min(v.due_date) as overdue_since,
                      sum(v.remaining) as amount
               from vw_term_status v join vw_enrollment_summary s on s.enrollment_id = v.enrollment_id
               where v.status = 'Overdue' and s.student_status = 'Active'
               group by s.student_id, s.name, s.course
               order by amount desc limit 20"""
        ).fetchall()
        due_soon = conn.execute(
            """select s.student_id, s.name, s.course, min(v.due_date) as due_date,
                      sum(v.remaining) as amount
               from vw_term_status v join vw_enrollment_summary s on s.enrollment_id = v.enrollment_id
               where v.status = 'Due' and s.student_status = 'Active'
               group by s.student_id, s.name, s.course
               order by due_date limit 20"""
        ).fetchall()
    rate = round(float(totals["collected"]) * 100 / float(totals["total_fee"])) if totals["total_fee"] else 0
    return {
        **totals,
        "collection_rate": rate,
        "left_students_unpaid": left_unpaid,
        "monthly_collections": monthly,
        "courses": courses,
        "overdue": overdue,
        "due_next_15_days": due_soon,
    }
