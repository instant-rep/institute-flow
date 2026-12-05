"""Enroll a new student with an installment schedule."""
from datetime import date
from decimal import ROUND_DOWN, Decimal
from typing import Optional

from dateutil.relativedelta import relativedelta
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import ALL_ROLES, User, check_student, in_scope, require
from backend.config import pool
from backend.routes.batches import check_batch_for
from backend.routes.enquiries import mark_joined

router = APIRouter()


class EnrollIn(BaseModel):
    # Either pass student_id for an existing student, or the new student's details.
    student_id: Optional[int] = None
    name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    guardian_name: Optional[str] = None
    course_id: int
    total_fee: Decimal = Field(gt=0)  # course fee before any discount
    discount: Decimal = Field(default=Decimal("0"), ge=0)
    discount_reason: Optional[str] = Field(default=None, max_length=200)
    installments: int = Field(ge=1, le=24)
    months_between: int = Field(ge=1, le=12)
    start_date: date = Field(default_factory=date.today)
    # Branch for a new student. Can be left out when the login works at one branch only.
    branch_id: Optional[int] = None
    # Optional batch of this branch and course.
    batch_id: Optional[int] = None
    # The enquiry this student came from; it is marked Joined.
    enquiry_id: Optional[int] = None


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


@router.post("/enroll", status_code=201)
def enroll(body: EnrollIn, user: User = Depends(require(*ALL_ROLES))):
    if not body.student_id and not (body.name and body.name.strip()):
        raise HTTPException(422, "Enter the student name.")
    discount = body.discount.quantize(Decimal("0.01"))
    total = body.total_fee.quantize(Decimal("0.01")) - discount
    if total <= 0:
        raise HTTPException(422, "The discount must be less than the course fee.")
    if discount and not (body.discount_reason and body.discount_reason.strip()):
        raise HTTPException(422, "Enter the reason for the discount.")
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
            sid, bid = s["id"], s["branch_id"]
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
        if body.batch_id is not None:
            check_batch_for(conn, body.batch_id, bid, body.course_id)
        if body.enquiry_id is not None:
            mark_joined(conn, user, body.enquiry_id, sid)

        eid = conn.execute(
            """insert into enrollments (student_id, course_id, total_fee, installments, start_date, batch_id,
                                        discount, discount_reason)
               values (%s, %s, %s, %s, %s, %s, %s, %s) returning id""",
            (sid, body.course_id, total, body.installments, body.start_date, body.batch_id,
             discount, body.discount_reason.strip() if discount else None),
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
