"""Corrections: cancel a wrong payment, give a discount, refund or settle a student who left."""
from datetime import date
from decimal import Decimal
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import MANAGEMENT, User, check_student, require
from backend.config import pool
from backend.routes.branches import clean
from backend.routes.payments import branch_on

router = APIRouter()


def paid_on(conn, enrollment_id: int) -> Decimal:
    return conn.execute(
        "select coalesce(sum(amount), 0) as n from payments where enrollment_id = %s and cancelled_at is null",
        (enrollment_id,),
    ).fetchone()["n"]


def locked_enrollment(conn, user: User, enrollment_id: int) -> dict:
    e = conn.execute(
        """select e.id, e.student_id, e.total_fee, e.discount, e.status, e.settled_on,
                  s.status as student_status, s.branch_id
           from enrollments e join students s on s.id = e.student_id
           where e.id = %s for update of e""",
        (enrollment_id,),
    ).fetchone()
    if not e:
        raise HTTPException(404, "Enrollment not found.")
    check_student(conn, user, e["student_id"])
    return e


# ---------- cancel a wrong payment ----------

class CancelIn(BaseModel):
    reason: str = Field(min_length=3, max_length=200)


@router.post("/payments/{receipt_no}/cancel")
def cancel_payment(receipt_no: str, body: CancelIn, user: User = Depends(require(*MANAGEMENT))):
    """The receipt stays in the records, marked cancelled, and stops counting towards the fee."""
    with pool.connection() as conn:
        p = conn.execute(
            "select id, enrollment_id, cancelled_at from payments where receipt_no = %s for update", (receipt_no,)
        ).fetchone()
        if not p:
            raise HTTPException(404, "Receipt not found.")
        if p["cancelled_at"]:
            raise HTTPException(409, "This receipt is already cancelled.")
        e = locked_enrollment(conn, user, p["enrollment_id"])
        if e["settled_on"]:
            raise HTTPException(409, "This student's account was settled when they left, so its payments can't change.")
        conn.execute(
            "update payments set cancelled_at = now(), cancelled_by = %s::uuid, cancel_reason = %s where id = %s",
            (user.id, body.reason.strip(), p["id"]),
        )
        # A student who had paid in full and left may owe again: their open terms come back.
    return {"receipt_no": receipt_no, "cancelled": True}


# ---------- discount after enrollment ----------

class DiscountIn(BaseModel):
    amount: Decimal = Field(gt=0)
    reason: str = Field(min_length=2, max_length=200)


def trim_schedule(conn, enrollment_id: int, cut: Decimal, paid: Decimal):
    """Take cut off the unpaid part of the installments, starting from the last one.
    Terms that come to zero are removed; paid terms never change."""
    terms = conn.execute(
        "select id, amount from fee_schedule where enrollment_id = %s order by term_no", (enrollment_id,)
    ).fetchall()
    cum, unpaid = Decimal("0"), []
    for t in terms:
        start = cum
        cum += t["amount"]
        unpaid.append(max(Decimal("0"), min(t["amount"], cum - max(paid, start))))
    for t, open_part in zip(reversed(terms), reversed(unpaid), strict=True):
        if cut <= 0:
            break
        take = min(cut, open_part)
        if take <= 0:
            continue
        cut -= take
        if t["amount"] - take <= 0:
            conn.execute("delete from fee_schedule where id = %s", (t["id"],))
        else:
            conn.execute("update fee_schedule set amount = amount - %s where id = %s", (take, t["id"]))


@router.post("/enrollments/{enrollment_id}/discount")
def give_discount(enrollment_id: int, body: DiscountIn, user: User = Depends(require(*MANAGEMENT))):
    amount = body.amount.quantize(Decimal("0.01"))
    with pool.connection() as conn:
        e = locked_enrollment(conn, user, enrollment_id)
        if e["student_status"] != "Active" or e["status"] != "Active":
            raise HTTPException(409, "Discounts can only be given to active students.")
        paid = paid_on(conn, enrollment_id)
        balance = e["total_fee"] - paid
        if amount > balance:
            raise HTTPException(422, f"The discount can't be more than the balance of {balance}.")
        trim_schedule(conn, enrollment_id, amount, paid)
        note = body.reason.strip()
        conn.execute(
            """update enrollments set total_fee = total_fee - %s, discount = discount + %s,
                      discount_reason = case when coalesce(discount_reason, '') = '' then %s
                                             else discount_reason || '; ' || %s end
               where id = %s""",
            (amount, amount, note, note, enrollment_id),
        )
    return {"enrollment_id": enrollment_id, "total_fee": e["total_fee"] - amount, "balance": balance - amount}


# ---------- refund or settle a student who left ----------

class RefundIn(BaseModel):
    amount: Decimal = Field(ge=0)  # 0 settles the account without giving money back
    mode: Literal["UPI", "Cash", "Card", "Bank transfer"] = "Cash"
    refund_date: date = Field(default_factory=date.today)
    reason: Optional[str] = Field(default=None, max_length=200)


@router.post("/enrollments/{enrollment_id}/refund")
def refund(enrollment_id: int, body: RefundIn, user: User = Depends(require(*MANAGEMENT))):
    """Close the account of a student who left: give back up to what they paid, and write off
    whatever they still owed, so it no longer shows as pending recovery."""
    amount = body.amount.quantize(Decimal("0.01"))
    if body.refund_date > date.today():
        raise HTTPException(422, "The refund date can't be in the future.")
    with pool.connection() as conn:
        e = locked_enrollment(conn, user, enrollment_id)
        if e["student_status"] != "Left":
            raise HTTPException(409, "Deactivate the student first. Refunds are for students who left.")
        if e["settled_on"]:
            raise HTTPException(409, "This account is already settled.")
        paid = paid_on(conn, enrollment_id)
        if amount > paid:
            raise HTTPException(422, f"The refund can't be more than the {paid} they paid.")
        if amount > 0:
            conn.execute(
                """insert into refunds (enrollment_id, amount, refund_date, mode, reason, branch_id, refunded_by)
                   values (%s, %s, %s, %s, %s, %s, %s::uuid)""",
                (enrollment_id, amount, body.refund_date, body.mode, clean(body.reason),
                 branch_on(conn, e["student_id"], body.refund_date, e["branch_id"]), user.id),
            )
        conn.execute("update enrollments set settled_on = %s where id = %s", (body.refund_date, enrollment_id))
    return {"enrollment_id": enrollment_id, "refunded": amount, "written_off": max(Decimal("0"), e["total_fee"] - paid)}
