"""Record payments, numbered per branch, and email receipts."""
import base64
import re
import smtplib
import ssl
from datetime import date
from decimal import Decimal
from email.message import EmailMessage
from email.utils import formataddr
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import ALL_ROLES, User, in_scope, require
from backend.config import SMTP_HOST, SMTP_PASSWORD, SMTP_PORT, SMTP_USER, pool
from backend.routes.company import company, gstin_for

router = APIRouter()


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


@router.post("/payments", status_code=201)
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
            "select coalesce(sum(amount), 0) as paid from payments where enrollment_id = %s and cancelled_at is null",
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
                                     receipt_no, branch_id, gstin)
               values (%s, %s, %s, %s, %s::uuid, %s, %s, %s, %s) returning id, receipt_no, gstin""",
            (body.enrollment_id, amount, body.paid_date, body.mode, user.id, at, f"{n['code']}-{n['n']}",
             branch_on(conn, e["student_id"], body.paid_date, e["branch_id"]), gstin_for(conn, at)),
        ).fetchone()
    return {"payment_id": row["id"], "receipt_no": row["receipt_no"], "gstin": row["gstin"],
            "balance_after": balance - amount}



# ---------- email a receipt ----------
class ReceiptEmailIn(BaseModel):
    receipt_no: str = Field(min_length=1, max_length=40)
    to: str = Field(min_length=3, max_length=254)
    pdf_base64: str = Field(min_length=10, max_length=4_000_000)


EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


@router.post("/receipts/email")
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
        raise HTTPException(422, "The receipt file is damaged. Try again.") from None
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
        brand = company(conn).get("name") or "SEEYAM"
    if not p or not (user.sees(p["branch_id"]) or user.sees(p["at"])):
        raise HTTPException(404, "Receipt not found.")

    msg = EmailMessage()
    msg["Subject"] = f"Payment receipt {p['receipt_no']} - {brand}"
    msg["From"] = formataddr((brand, SMTP_USER))
    msg["To"] = to
    msg.set_content(
        f"Dear {p['name']},\n\n"
        f"Thank you for your payment of Rs. {p['amount']:,} on {p['paid_date']:%d %b %Y} "
        f"towards {p['course']}.\n"
        f"Your receipt {p['receipt_no']} is attached.\n\n"
        f"Regards,\n{brand}, {p['at_name']} branch\n{p['at_address']}\n"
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
        raise HTTPException(502, "The mailbox refused the sign-in. Check SMTP_USER and the app password in Vercel.") from None
    except (smtplib.SMTPException, OSError) as e:
        raise HTTPException(502, f"Could not send the email ({e.__class__.__name__}). Try again in a minute.") from None
    return {"sent_to": to}
