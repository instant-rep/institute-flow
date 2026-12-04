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
    # Branches this login works at now. Owners see every branch, so theirs is left empty.
    branches: list[int] = []

    @property
    def all_branches(self) -> bool:
        return self.role == "owner"

    def sees(self, branch_id: int) -> bool:
        return self.all_branches or branch_id in self.branches

    def scope(self, branch: Optional[int] = None) -> dict:
        """SQL parameters for "(%(all_br)s or x.branch_id = any(%(br)s::bigint[]))".
        branch narrows to one branch (the screen's branch switcher)."""
        if branch is not None:
            if not self.sees(branch):
                raise HTTPException(403, "You don't have access to that branch.")
            return {"all_br": False, "br": [branch]}
        return {"all_br": self.all_branches, "br": self.branches}


IN_SCOPE = "(%(all_br)s or {col} = any(%(br)s::bigint[]))"


def in_scope(col: str = "s.branch_id") -> str:
    return IN_SCOPE.format(col=col)


def open_branches(conn, uid: str) -> list[int]:
    return [r["branch_id"] for r in conn.execute(
        "select branch_id from user_branches where user_id = %s::uuid and to_date is null order by branch_id",
        (uid,),
    ).fetchall()]


def check_student(conn, user: "User", student_id: int) -> dict:
    """The student, if this login may see them; otherwise "not found"."""
    s = conn.execute("select id, status, branch_id from students where id = %s", (student_id,)).fetchone()
    if not s or not user.sees(s["branch_id"]):
        raise HTTPException(404, "Student not found.")
    return s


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
        branches = open_branches(conn, uid) if p and p["role"] != "owner" else []
    if not p:
        raise HTTPException(403, "Your account has no access yet. Ask the owner to add you.")
    if not p["active"]:
        raise HTTPException(403, "Your login has been turned off. Ask the owner.")
    return User(id=uid, name=p["full_name"], role=p["role"], branches=branches)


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


# ---------- branches ----------

class BranchIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    code: str = Field(pattern=r"^[A-Za-z]{2,5}$")
    address: Optional[str] = Field(default=None, max_length=300)
    phone: Optional[str] = Field(default=None, max_length=30)


class BranchEdit(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    address: Optional[str] = Field(default=None, max_length=300)
    phone: Optional[str] = Field(default=None, max_length=30)
    active: bool = True


BRANCH_COLS = """b.id, b.name, b.code, coalesce(b.address, '') as address, coalesce(b.phone, '') as phone, b.active,
       (select count(*) from students s where s.branch_id = b.id and s.status = 'Active') as active_students,
       coalesce((select string_agg(p.full_name, ', ' order by p.full_name) from user_branches ub
                 join profiles p on p.id = ub.user_id
                 where ub.branch_id = b.id and ub.to_date is null and p.role = 'manager' and p.active), '') as managers"""


def list_branches_for(conn, user: User) -> list[dict]:
    return conn.execute(
        f"select {BRANCH_COLS} from branches b where " + in_scope("b.id") + " order by b.active desc, b.name",
        user.scope(),
    ).fetchall()


@app.get("/branches")
def list_branches(user: User = Depends(current_user)):
    with pool.connection() as conn:
        return list_branches_for(conn, user)


def clean(v: Optional[str]) -> Optional[str]:
    return v.strip() or None if v else None


@app.post("/branches", status_code=201)
def add_branch(body: BranchIn, user: User = Depends(require("owner"))):
    code = body.code.upper()
    with pool.connection() as conn:
        clash = conn.execute(
            "select name, code from branches where lower(name) = lower(%s) or code = %s",
            (body.name.strip(), code),
        ).fetchone()
        if clash:
            raise HTTPException(409, "A branch with that name already exists." if clash["code"] != code
                                else f"The code {code} is already used by {clash['name']}.")
        bid = conn.execute(
            "insert into branches (name, code, address, phone) values (%s, %s, %s, %s) returning id",
            (body.name.strip(), code, clean(body.address), clean(body.phone)),
        ).fetchone()["id"]
        return conn.execute(f"select {BRANCH_COLS} from branches b where b.id = %s", (bid,)).fetchone()


@app.put("/branches/{branch_id}")
def edit_branch(branch_id: int, body: BranchEdit, user: User = Depends(require("owner"))):
    """Name, address, phone and on/off. The code stays fixed because receipts carry it."""
    with pool.connection() as conn:
        if conn.execute(
            "select 1 from branches where lower(name) = lower(%s) and id <> %s", (body.name.strip(), branch_id)
        ).fetchone():
            raise HTTPException(409, "A branch with that name already exists.")
        if not body.active and conn.execute(
            "select count(*) as n from branches where active and id <> %s", (branch_id,)
        ).fetchone()["n"] == 0:
            raise HTTPException(409, "Keep at least one branch turned on.")
        done = conn.execute(
            "update branches set name = %s, address = %s, phone = %s, active = %s where id = %s returning id",
            (body.name.strip(), clean(body.address), clean(body.phone), body.active, branch_id),
        ).fetchone()
        if not done:
            raise HTTPException(404, "Branch not found.")
        return conn.execute(f"select {BRANCH_COLS} from branches b where b.id = %s", (branch_id,)).fetchone()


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
    # Branch for a new student. Can be left out when the login works at one branch only.
    branch_id: Optional[int] = None


def pick_branch(conn, user: User, branch_id: Optional[int]) -> int:
    """The branch a new student joins: the one chosen, or the only one this login can use."""
    usable = [r["id"] for r in conn.execute(
        "select b.id from branches b where b.active and " + in_scope("b.id") + " order by b.id", user.scope()
    ).fetchall()]
    if branch_id is None:
        if len(usable) == 1:
            return usable[0]
        raise HTTPException(422, "Choose the branch." if usable else
                            "Your login isn't linked to a branch yet. Ask the owner.")
    if branch_id not in usable:
        raise HTTPException(403, "You can't add students to that branch.")
    return branch_id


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
            s = check_student(conn, user, body.student_id)
            if s["status"] != "Active":
                raise HTTPException(409, "This student has left. Reactivate them first.")
            sid = s["id"]
        else:
            bid = pick_branch(conn, user, body.branch_id)
            sid = conn.execute(
                """insert into students (name, phone, email, guardian_name, joined_on, created_by, branch_id)
                   values (%s, %s, %s, %s, %s, %s::uuid, %s) returning id""",
                (body.name.strip(), body.phone, body.email, body.guardian_name,
                 body.start_date, user.id, bid),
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
    # Branch where the money is paid. Can be left out when the login works at one branch.
    paid_at_branch_id: Optional[int] = None


def branch_on(conn, student_id: int, day: date, current: int) -> int:
    """The student's branch on a given day: the branch they left in their first move
    after that day, or their current branch if they haven't moved since."""
    r = conn.execute(
        """select from_branch_id from student_transfers where student_id = %s and moved_on > %s
           order by moved_on, id limit 1""", (student_id, day)
    ).fetchone()
    return r["from_branch_id"] if r else current


def pay_branch(conn, user: User, wanted: Optional[int], student_branch: int) -> int:
    """The branch taking the payment: the one chosen, else the login's only branch,
    else the student's own branch if this login works there."""
    usable = [r["id"] for r in conn.execute(
        "select b.id from branches b where b.active and " + in_scope("b.id") + " order by b.id", user.scope()
    ).fetchall()]
    if wanted is not None:
        if wanted not in usable:
            raise HTTPException(403, "You can't take payments for that branch.")
        return wanted
    if len(usable) == 1:
        return usable[0]
    if student_branch in usable:
        return student_branch
    raise HTTPException(422, "Choose the branch where this payment is made." if usable else
                        "Your login isn't linked to a branch yet. Ask the owner.")


@app.post("/payments", status_code=201)
def add_payment(body: PaymentIn, user: User = Depends(require(*ALL_ROLES))):
    amount = body.amount.quantize(Decimal("0.01"))
    if body.paid_date > date.today():
        raise HTTPException(422, "Payment date can't be in the future.")
    with pool.connection() as conn:
        # Lock this enrollment so two people can't overpay at the same moment.
        e = conn.execute(
            """select e.total_fee, e.status, s.status as student_status, s.branch_id, s.id as student_id
               from enrollments e join students s on s.id = e.student_id
               where e.id = %s for update of e""",
            (body.enrollment_id,),
        ).fetchone()
        if not e:
            raise HTTPException(404, "Enrollment not found.")
        # Any branch can take a payment for any student; revenue stays with the student's branch.
        at = pay_branch(conn, user, body.paid_at_branch_id, e["branch_id"])
        if e["status"] != "Active" or e["student_status"] != "Active":
            raise HTTPException(409, "This student isn't active. Reactivate them to record payments.")
        paid = conn.execute(
            "select coalesce(sum(amount), 0) as paid from payments where enrollment_id = %s",
            (body.enrollment_id,),
        ).fetchone()["paid"]
        balance = e["total_fee"] - paid
        if amount > balance:
            raise HTTPException(422, f"Amount is more than the balance of {balance}.")
        # Next number in this branch's receipt book. The row lock keeps it gap-free
        # when two counters save at the same moment.
        n = conn.execute(
            """update branches set next_receipt = next_receipt + 1 where id = %s
               returning code, next_receipt - 1 as n""", (at,)
        ).fetchone()
        row = conn.execute(
            """insert into payments (enrollment_id, amount, paid_date, mode, received_by, paid_at_branch_id,
                                     receipt_no, branch_id)
               values (%s, %s, %s, %s, %s::uuid, %s, %s, %s) returning id, receipt_no""",
            (body.enrollment_id, amount, body.paid_date, body.mode, user.id, at, f"{n['code']}-{n['n']}",
             branch_on(conn, e["student_id"], body.paid_date, e["branch_id"])),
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
            """select p.receipt_no, p.amount, p.paid_date, s.name, c.name as course, s.branch_id,
                      pb.id as at, pb.name as at_name, coalesce(pb.address, '') as at_address
               from payments p join enrollments e on e.id = p.enrollment_id
               join students s on s.id = e.student_id join courses c on c.id = e.course_id
               join branches pb on pb.id = coalesce(p.paid_at_branch_id, s.branch_id)
               where p.receipt_no = %s""",
            (body.receipt_no,),
        ).fetchone()
    if not p or not (user.sees(p["branch_id"]) or user.sees(p["at"])):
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
        f"Regards,\nSEEYAM, {p['at_name']} branch\n{p['at_address']}\n"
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

def student_rows(conn, user: User, q: str, status: str, pending_only: bool, branch: Optional[int] = None):
    return conn.execute(
        """select enrollment_id, student_id,
                  'STU-' || lpad(student_id::text, 4, '0') as student_code,
                  name, phone, course, student_status, enrollment_status,
                  total_fee, paid, balance, next_due
           from vw_enrollment_summary
           where (%(st)s = 'All' or student_status = %(st)s)
             and (%(q)s = '' or name ilike %(like)s or course ilike %(like)s)
             and (not %(pend)s or balance > 0)
             and (%(all_br)s or branch_id = any(%(br)s::bigint[]))
           order by name, enrollment_id""",
        {"st": status, "q": q.strip(), "like": f"%{q.strip()}%", "pend": pending_only, **user.scope(branch)},
    ).fetchall()


@app.get("/students")
def list_students(
    q: str = "",
    status: Literal["Active", "Left", "All"] = "Active",
    pending_only: bool = False,
    branch: Optional[int] = None,
    user: User = Depends(current_user),
):
    """All-students report, one row per enrollment, with totals."""
    with pool.connection() as conn:
        rows = student_rows(conn, user, q, status, pending_only, branch)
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
        check_student(conn, user, student_id)
        s = conn.execute(
            """select s.id, 'STU-' || lpad(s.id::text, 4, '0') as student_code,
                      s.name, s.phone, s.email, s.guardian_name, s.joined_on,
                      s.status, s.left_on, s.left_reason, d.full_name as deactivated_by,
                      b.name as branch, b.code as branch_code
               from students s left join profiles d on d.id = s.deactivated_by
               join branches b on b.id = s.branch_id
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
                """select p.receipt_no, p.paid_date, p.mode, p.amount, r.full_name as received_by,
                          pb.name as paid_at
                   from payments p left join profiles r on r.id = p.received_by
                   join enrollments e on e.id = p.enrollment_id join students st on st.id = e.student_id
                   join branches pb on pb.id = coalesce(p.paid_at_branch_id, st.branch_id)
                   where p.enrollment_id = %s order by p.paid_date, p.id""",
                (e["enrollment_id"],),
            ).fetchall()
    return {"student": s, "enrollments": enrollments}


@app.get("/reports/students.csv")
def export_csv(
    q: str = "",
    status: Literal["Active", "Left", "All"] = "Active",
    pending_only: bool = False,
    branch: Optional[int] = None,
    user: User = Depends(require(*ALL_ROLES)),
):
    with pool.connection() as conn:
        rows = student_rows(conn, user, q, status, pending_only, branch)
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


STUDENT_WHERE = "(%(all_br)s or s.branch_id = any(%(br)s::bigint[]))"


def load_students(conn, where: str, params: dict) -> list[dict]:
    """Students in the shape the screen uses: latest enrollment, its installment
    schedule and payment history. where filters the students table (alias s)."""
    students = conn.execute(
        f"""select s.id as sid, 'STU-' || lpad(s.id::text, 4, '0') as id,
                  s.name, coalesce(s.phone, '') as phone, coalesce(s.email, '') as email,
                  s.joined_on as joined, s.status, s.left_on as "leftDate",
                  s.left_reason as "leftReason", d.full_name as "deactivatedBy",
                  e.id as eid, c.name as course, e.total_fee as total, e.start_date,
                  s.branch_id as branch, sb.name as "branchName", sb.code as "branchCode"
           from students s
           join lateral (select * from enrollments e where e.student_id = s.id
                         order by e.id desc limit 1) e on true
           join courses c on c.id = e.course_id
           join branches sb on sb.id = s.branch_id
           left join profiles d on d.id = s.deactivated_by
           where {where}
           order by s.id""", params
    ).fetchall()
    eids = [x["eid"] for x in students]
    schedule = conn.execute(
        """select enrollment_id, term_no as term, due_date as due, amount
           from fee_schedule where enrollment_id = any(%s::bigint[])
           order by enrollment_id, term_no""", (eids,)
    ).fetchall()
    # "at" is the branch where it was paid (old rows: the student's branch).
    payments = conn.execute(
        """select p.enrollment_id, p.paid_date as date, p.receipt_no as receipt, p.mode,
                  p.amount, coalesce(r.full_name, '') as by,
                  pb.id as at, pb.code as at_code, pb.name as at_name, coalesce(pb.address, '') as at_address,
                  coalesce(p.branch_id, s.branch_id) as rev
           from payments p left join profiles r on r.id = p.received_by
           join enrollments e on e.id = p.enrollment_id join students s on s.id = e.student_id
           join branches pb on pb.id = coalesce(p.paid_at_branch_id, s.branch_id)
           where p.enrollment_id = any(%s::bigint[])
           order by p.enrollment_id, p.paid_date, p.id""", (eids,)
    ).fetchall()
    moves = conn.execute(
        """select t.student_id, t.moved_on as on, t.reason, coalesce(m.full_name, '') as by,
                  t.from_branch_id as "from", fb.name as from_name, t.to_branch_id as "to", tb.name as to_name
           from student_transfers t join branches fb on fb.id = t.from_branch_id
           join branches tb on tb.id = t.to_branch_id left join profiles m on m.id = t.moved_by
           where t.student_id = any(%s::bigint[]) order by t.moved_on, t.id""", ([x["sid"] for x in students],)
    ).fetchall()
    by_e_sched, by_e_pay, by_s_moves = {}, {}, {}
    for t in schedule:
        by_e_sched.setdefault(t.pop("enrollment_id"), []).append(t)
    for p in payments:
        by_e_pay.setdefault(p.pop("enrollment_id"), []).append(p)
    for mv in moves:
        by_s_moves.setdefault(mv.pop("student_id"), []).append(mv)
    for x in students:
        x["schedule"] = by_e_sched.get(x["eid"], [])
        x["payments"] = by_e_pay.get(x["eid"], [])
        x["moves"] = by_s_moves.get(x["sid"], [])
    return students


@app.get("/bootstrap")
def bootstrap(user: User = Depends(current_user)):
    """Everything the screen needs in one call: courses, branches, and each student with
    their latest enrollment, its installment schedule and payment history."""
    with pool.connection() as conn:
        courses = conn.execute(
            "select id, name, default_fee from courses where active order by name"
        ).fetchall()
        branches = list_branches_for(conn, user)
        students = load_students(conn, STUDENT_WHERE, user.scope())
        # Names of every branch, for showing where a student moved to or from.
        all_branches = conn.execute("select id, name, code, active from branches order by name").fetchall()
    return {"courses": courses, "branches": branches, "students": students,
            "my_branches": user.branches, "all_branches": all_branches}


@app.get("/students/lookup")
def lookup_student(q: str, user: User = Depends(require(*ALL_ROLES))):
    """Find a student of any branch by student ID (STU-0012 or 12) or full phone number,
    so a payment can be taken at whichever branch they walk into."""
    q = q.strip()
    m = re.fullmatch(r"(?i)(?:stu-?)?0*(\d{1,7})", q)
    digits = re.sub(r"\D", "", q)
    if m and len(digits) < 8:
        where, params = "s.id = %(id)s", {"id": int(m.group(1))}
    elif len(digits) >= 8:
        where, params = "right(regexp_replace(coalesce(s.phone, ''), '\\D', '', 'g'), 10) = right(%(ph)s, 10)", {"ph": digits}
    else:
        raise HTTPException(422, "Enter the student ID (like STU-0012) or their full phone number.")
    with pool.connection() as conn:
        found = load_students(conn, where, params)
    return found[:5]


# ---------- branch transfer ----------

class TransferIn(BaseModel):
    to_branch_id: int
    moved_on: date = Field(default_factory=date.today)
    reason: Optional[str] = Field(default=None, max_length=300)


@app.post("/students/{student_id}/transfer")
def transfer(student_id: int, body: TransferIn, user: User = Depends(require(*MANAGEMENT))):
    """Move a student to another branch. Their balance and installments move with them.
    Payments dated before the move keep counting towards the old branch."""
    with pool.connection() as conn:
        s = check_student(conn, user, student_id)
        s = conn.execute("select id, status, branch_id, joined_on from students where id = %s for update",
                         (student_id,)).fetchone()
        if s["status"] != "Active":
            raise HTTPException(409, "Reactivate the student before moving them.")
        if body.to_branch_id == s["branch_id"]:
            raise HTTPException(422, "The student is already at that branch.")
        if not conn.execute("select 1 from branches where id = %s and active", (body.to_branch_id,)).fetchone():
            raise HTTPException(422, "Choose an active branch.")
        if body.moved_on > date.today():
            raise HTTPException(422, "The move date can't be in the future.")
        last = conn.execute("select max(moved_on) as d from student_transfers where student_id = %s",
                            (student_id,)).fetchone()["d"]
        floor = max(d for d in (s["joined_on"], last) if d)
        if body.moved_on < floor:
            raise HTTPException(422, f"The move date can't be before {floor:%d %b %Y}.")
        conn.execute(
            """insert into student_transfers (student_id, from_branch_id, to_branch_id, moved_on, reason, moved_by)
               values (%s, %s, %s, %s, %s, %s::uuid)""",
            (student_id, s["branch_id"], body.to_branch_id, body.moved_on, clean(body.reason), user.id),
        )
        conn.execute("update students set branch_id = %s where id = %s", (body.to_branch_id, student_id))
        # Payments already recorded stay with the old branch, unless dated after the move
        # (a move entered late, with payments the new branch has taken since).
        moved = conn.execute(
            """update payments p set branch_id = %s from enrollments e
               where e.id = p.enrollment_id and e.student_id = %s and p.paid_date > %s
                 and p.branch_id = %s returning p.id""",
            (body.to_branch_id, student_id, body.moved_on, s["branch_id"]),
        ).fetchall()
    return {"student_id": student_id, "branch_id": body.to_branch_id, "payments_moved": len(moved)}


# ---------- deactivate and reactivate ----------

class DeactivateIn(BaseModel):
    reason: str = Field(min_length=2)
    left_on: date = Field(default_factory=date.today)


@app.post("/students/{student_id}/deactivate")
def deactivate(student_id: int, body: DeactivateIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        check_student(conn, user, student_id)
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
        check_student(conn, user, student_id)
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
    # Branches for a manager or staff login (owners see every branch).
    branch_ids: list[int] = []


class BranchesIn(BaseModel):
    branch_ids: list[int]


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


def check_can_manage(user: User, target_role: str, target_branches: Optional[list[int]] = None):
    if user.role != "owner" and target_role != "staff":
        raise HTTPException(403, "Only the owner can manage owner and manager logins.")
    # A manager looks after staff at their own branches only.
    if user.role == "manager" and target_branches is not None and not set(target_branches) & set(user.branches):
        raise HTTPException(403, "That staff login works at a branch you don't manage.")


def target_profile(conn, uid: str) -> dict:
    p = conn.execute("select id, role, active from profiles where id = %s::uuid", (uid,)).fetchone()
    if not p:
        raise HTTPException(404, "Login not found.")
    p["branches"] = open_branches(conn, uid)
    return p


def valid_branches(conn, user: User, wanted: list[int]) -> list[int]:
    """Branch ids a login may be linked to by this person: active branches, and for a
    manager only the branches they manage."""
    wanted = sorted(set(wanted))
    ok = {r["id"] for r in conn.execute(
        "select b.id from branches b where b.active and b.id = any(%s::bigint[])", (wanted,)
    ).fetchall()}
    if set(wanted) - ok:
        raise HTTPException(422, "One of those branches doesn't exist or is turned off.")
    if not user.all_branches and set(wanted) - set(user.branches):
        raise HTTPException(403, "You can only add people to branches you manage.")
    return wanted


def set_branches(conn, uid: str, keep: list[int]):
    """Make keep the person's current branches. Ended links keep their dates for reports;
    a link made today and removed today is simply deleted."""
    conn.execute(
        """delete from user_branches where user_id = %s::uuid and to_date is null
             and from_date >= current_date and not (branch_id = any(%s::bigint[]))""",
        (uid, keep),
    )
    conn.execute(
        """update user_branches set to_date = current_date - 1
           where user_id = %s::uuid and to_date is null and not (branch_id = any(%s::bigint[]))""",
        (uid, keep),
    )
    conn.execute(
        """insert into user_branches (user_id, branch_id)
           select %s::uuid, b from unnest(%s::bigint[]) b
           where not exists (select 1 from user_branches ub where ub.user_id = %s::uuid
                               and ub.branch_id = b and ub.to_date is null)""",
        (uid, keep, uid),
    )


@app.get("/users")
def list_users(user: User = Depends(require(*MANAGEMENT))):
    """Owner: everyone. Manager: themselves and the people at the branches they manage."""
    with pool.connection() as conn:
        return conn.execute(
            """select * from (
                 select p.id::text as id, p.full_name as name, u.email, p.role, p.active,
                        u.last_sign_in_at as last_sign_in,
                        coalesce(array_agg(ub.branch_id order by ub.branch_id)
                                 filter (where ub.branch_id is not null), '{}') as branches
                 from profiles p left join auth.users u on u.id = p.id
                 left join user_branches ub on ub.user_id = p.id and ub.to_date is null
                 group by p.id, u.email, u.last_sign_in_at) x
               where %(all_br)s or x.id = %(me)s or x.branches && %(br)s::bigint[]
               order by x.active desc, case x.role when 'owner' then 0 when 'manager' then 1 else 2 end, x.name""",
            {**user.scope(), "me": user.id},
        ).fetchall()


@app.post("/users", status_code=201)
def add_user(body: NewUserIn, user: User = Depends(require(*MANAGEMENT))):
    check_can_manage(user, body.role)
    branch_ids: list[int] = []
    if body.role != "owner":
        if not body.branch_ids and len(user.branches) == 1:
            body.branch_ids = user.branches  # a manager with one branch adds staff to it
        if not body.branch_ids:
            raise HTTPException(422, "Choose at least one branch for this login.")
        with pool.connection() as conn:
            branch_ids = valid_branches(conn, user, body.branch_ids)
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
            set_branches(conn, uid, branch_ids)
    except Exception:
        admin_auth("DELETE", f"users/{uid}")  # don't leave a login with no role behind
        raise HTTPException(500, "Could not save the new login. Try again.")
    return {"id": uid, "name": body.full_name.strip(), "role": body.role, "branches": branch_ids}


@app.put("/users/{uid}/branches")
def change_branches(uid: str, body: BranchesIn, user: User = Depends(require(*MANAGEMENT))):
    """Move a manager or staff login between branches. A manager can only add or remove
    their own branches on a staff login; other branches on it are left as they are."""
    with pool.connection() as conn:
        t = target_profile(conn, uid)
        if t["role"] == "owner":
            raise HTTPException(409, "Owners see every branch; there is nothing to change.")
        check_can_manage(user, t["role"], t["branches"] if user.role == "manager" else None)
        wanted = valid_branches(conn, user, body.branch_ids)
        if user.role == "manager":
            wanted = sorted(set(wanted) | (set(t["branches"]) - set(user.branches)))
        if not wanted:
            raise HTTPException(422, "Keep at least one branch. To stop someone signing in, turn their login off.")
        set_branches(conn, uid, wanted)
    return {"id": uid, "branches": wanted}


@app.post("/users/{uid}/password")
def reset_password(uid: str, body: PasswordIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        t = target_profile(conn, uid)
        check_can_manage(user, t["role"], t["branches"])
    admin_auth("PUT", f"users/{uid}", {"password": body.password})
    return {"ok": True}


@app.post("/users/{uid}/active")
def set_active(uid: str, active: bool, user: User = Depends(require(*MANAGEMENT))):
    if uid == user.id:
        raise HTTPException(409, "You can't turn off your own login.")
    with pool.connection() as conn:
        t = target_profile(conn, uid)
        check_can_manage(user, t["role"], t["branches"])
        conn.execute("update profiles set active = %s where id = %s::uuid", (active, uid))
    return {"ok": True}


# ---------- branch, manager and staff reports ----------

@app.get("/reports/branches")
def branch_reports(date_from: Optional[date] = None, date_to: Optional[date] = None,
                   user: User = Depends(require(*MANAGEMENT))):
    """Raw rows for the branch-wise, manager-wise, staff-wise and transfer reports.
    Payments count to their revenue branch (the student's branch on the paid date);
    a payment taken at one of this login's branches for another branch's student is
    included too, so cross-branch collections show. The screen does the totals."""
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "The from date is after the to date.")
    sc = {**user.scope(), "f": date_from, "t": date_to}
    rng = "(%(f)s::date is null or {c} >= %(f)s) and (%(t)s::date is null or {c} <= %(t)s)"
    with pool.connection() as conn:
        branches = conn.execute(
            "select id, name, code, active from branches b where " + in_scope("b.id") + " order by b.active desc, b.name", sc
        ).fetchall()
        payments = conn.execute(
            """select p.paid_date as date, p.receipt_no as receipt, p.amount, p.mode,
                      coalesce(p.branch_id, s.branch_id) as rev, coalesce(p.paid_at_branch_id, s.branch_id) as at,
                      p.received_by::text as by_id, coalesce(r.full_name, '') as by, coalesce(r.role, '') as by_role,
                      'STU-' || lpad(s.id::text, 4, '0') as student, s.name, c.name as course
               from payments p join enrollments e on e.id = p.enrollment_id
               join students s on s.id = e.student_id join courses c on c.id = e.course_id
               left join profiles r on r.id = p.received_by
               where """ + rng.format(c="p.paid_date") + """
                 and (""" + in_scope("coalesce(p.branch_id, s.branch_id)") + " or " + in_scope("coalesce(p.paid_at_branch_id, s.branch_id)") + """)
               order by p.paid_date, p.id""", sc
        ).fetchall()
        # The branch a student joined at: where they were before their first move.
        joins = conn.execute(
            """select x.* from (
                 select 'STU-' || lpad(s.id::text, 4, '0') as student, s.name, s.joined_on as date,
                        coalesce((select t.from_branch_id from student_transfers t where t.student_id = s.id
                                  order by t.moved_on, t.id limit 1), s.branch_id) as branch,
                        (select e.total_fee from enrollments e where e.student_id = s.id order by e.id desc limit 1) as fee
                 from students s where """ + rng.format(c="s.joined_on") + """) x
               where """ + in_scope("x.branch"), sc
        ).fetchall()
        tenures = conn.execute(
            """select ub.user_id::text as user_id, p.full_name as name, p.role, p.active,
                      ub.branch_id as branch, ub.from_date as "from", ub.to_date as "to"
               from user_branches ub join profiles p on p.id = ub.user_id
               where """ + in_scope("ub.branch_id") + """
                 and (%(t)s::date is null or ub.from_date <= %(t)s)
                 and (%(f)s::date is null or ub.to_date is null or ub.to_date >= %(f)s)
               order by p.full_name, ub.from_date""", sc
        ).fetchall()
        transfers = conn.execute(
            """select t.moved_on as date, 'STU-' || lpad(s.id::text, 4, '0') as student, s.name,
                      t.from_branch_id as "from", t.to_branch_id as "to", coalesce(t.reason, '') as reason,
                      coalesce(m.full_name, '') as by
               from student_transfers t join students s on s.id = t.student_id
               left join profiles m on m.id = t.moved_by
               where """ + rng.format(c="t.moved_on") + " and (" + in_scope("t.from_branch_id") + " or " + in_scope("t.to_branch_id") + """)
               order by t.moved_on, t.id""", sc
        ).fetchall()
        # Where each branch stands today (not limited by the dates).
        standing = conn.execute(
            """select branch_id as branch, count(distinct student_id) as students,
                      coalesce(sum(total_fee), 0) as fee, coalesce(sum(paid), 0) as paid, coalesce(sum(balance), 0) as outstanding
               from vw_enrollment_summary
               where student_status = 'Active' and enrollment_status = 'Active' and """ + in_scope("branch_id") + """
               group by branch_id""", sc
        ).fetchall()
    return {"branches": branches, "payments": payments, "joins": joins, "tenures": tenures,
            "transfers": transfers, "standing": standing}


# ---------- dashboard ----------

@app.get("/dashboard")
def dashboard(branch: Optional[int] = None, user: User = Depends(require(*MANAGEMENT))):
    sc = user.scope(branch)
    with pool.connection() as conn:
        totals = conn.execute(
            """select count(distinct student_id) as active_students,
                      coalesce(sum(total_fee), 0) as total_fee,
                      coalesce(sum(paid), 0) as collected,
                      coalesce(sum(balance), 0) as outstanding
               from vw_enrollment_summary
               where student_status = 'Active' and enrollment_status = 'Active' and (%(all_br)s or branch_id = any(%(br)s::bigint[]))""", sc
        ).fetchone()
        left_unpaid = conn.execute(
            "select coalesce(sum(balance), 0) as unpaid from vw_enrollment_summary where student_status = 'Left' and (%(all_br)s or branch_id = any(%(br)s::bigint[]))", sc
        ).fetchone()["unpaid"]
        monthly = conn.execute(
            """select to_char(date_trunc('month', p.paid_date), 'YYYY-MM') as month, sum(p.amount) as collected
               from payments p join enrollments e on e.id = p.enrollment_id join students s on s.id = e.student_id
               where p.paid_date >= date_trunc('month', current_date) - interval '5 months' and (%(all_br)s or s.branch_id = any(%(br)s::bigint[]))
               group by 1 order by 1""", sc
        ).fetchall()
        courses = conn.execute(
            """select course, count(*) as students, sum(total_fee) as total_fee, sum(paid) as collected
               from vw_enrollment_summary
               where student_status = 'Active' and enrollment_status = 'Active' and (%(all_br)s or branch_id = any(%(br)s::bigint[]))
               group by course order by course""", sc
        ).fetchall()
        overdue = conn.execute(
            """select s.student_id, s.name, s.course, min(v.due_date) as overdue_since,
                      sum(v.remaining) as amount
               from vw_term_status v join vw_enrollment_summary s on s.enrollment_id = v.enrollment_id
               where v.status = 'Overdue' and s.student_status = 'Active' and (%(all_br)s or s.branch_id = any(%(br)s::bigint[]))
               group by s.student_id, s.name, s.course
               order by amount desc limit 20""", sc
        ).fetchall()
        due_soon = conn.execute(
            """select s.student_id, s.name, s.course, min(v.due_date) as due_date,
                      sum(v.remaining) as amount
               from vw_term_status v join vw_enrollment_summary s on s.enrollment_id = v.enrollment_id
               where v.status = 'Due' and s.student_status = 'Active' and (%(all_br)s or s.branch_id = any(%(br)s::bigint[]))
               group by s.student_id, s.name, s.course
               order by due_date limit 20""", sc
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
