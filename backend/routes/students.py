"""Students: lists, reports, bootstrap data, lookup, transfers, deactivate and reactivate."""
import csv
import io
import re
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from backend.auth import (
    ALL_ROLES,
    MANAGEMENT,
    User,
    check_student,
    current_user,
    require,
)
from backend.config import pool
from backend.routes.batches import list_batches_for, list_trainers_for
from backend.routes.branches import clean, list_branches_for
from backend.routes.company import company
from backend.routes.enquiries import list_enquiries_for

router = APIRouter()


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


@router.get("/students")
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


@router.get("/students/{student_id}/report")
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
                          pb.name as paid_at, p.cancelled_at is not null as cancelled
                   from payments p left join profiles r on r.id = p.received_by
                   join enrollments e on e.id = p.enrollment_id join students st on st.id = e.student_id
                   join branches pb on pb.id = coalesce(p.paid_at_branch_id, st.branch_id)
                   where p.enrollment_id = %s order by p.paid_date, p.id""",
                (e["enrollment_id"],),
            ).fetchall()
    return {"student": s, "enrollments": enrollments}


@router.get("/reports/students.csv")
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
                  s.branch_id as branch, sb.name as "branchName", sb.code as "branchCode", e.batch_id as batch,
                  e.discount, coalesce(e.discount_reason, '') as "discountReason", e.settled_on as settled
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
                  coalesce(p.gstin, '') as gstin, coalesce(p.branch_id, s.branch_id) as rev,
                  p.cancelled_at is not null as cancelled, p.cancelled_at::date as cancelled_on,
                  coalesce(p.cancel_reason, '') as cancel_reason, coalesce(cx.full_name, '') as cancelled_by
           from payments p left join profiles r on r.id = p.received_by
           left join profiles cx on cx.id = p.cancelled_by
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
    refunds = conn.execute(
        """select f.enrollment_id, f.refund_date as date, f.amount, f.mode, coalesce(f.reason, '') as reason,
                  coalesce(u.full_name, '') as by, f.branch_id as rev
           from refunds f left join profiles u on u.id = f.refunded_by
           where f.enrollment_id = any(%s::bigint[]) order by f.refund_date, f.id""", (eids,)
    ).fetchall()
    by_e_sched, by_e_pay, by_s_moves, by_e_ref = {}, {}, {}, {}
    for f in refunds:
        by_e_ref.setdefault(f.pop("enrollment_id"), []).append(f)
    for t in schedule:
        by_e_sched.setdefault(t.pop("enrollment_id"), []).append(t)
    for p in payments:
        by_e_pay.setdefault(p.pop("enrollment_id"), []).append(p)
    for mv in moves:
        by_s_moves.setdefault(mv.pop("student_id"), []).append(mv)
    for x in students:
        x["schedule"] = by_e_sched.get(x["eid"], [])
        x["payments"] = by_e_pay.get(x["eid"], [])
        x["refunds"] = by_e_ref.get(x["eid"], [])
        x["moves"] = by_s_moves.get(x["sid"], [])
    return students


@router.get("/bootstrap")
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
        trainers = list_trainers_for(conn)
        batches = list_batches_for(conn, user)
        firm = company(conn)
        enquiries = list_enquiries_for(conn, user)
    return {"enquiries": enquiries, "company": firm, "courses": courses, "branches": branches, "students": students,
            "my_branches": user.branches, "all_branches": all_branches, "trainers": trainers, "batches": batches}


@router.get("/students/lookup")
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


@router.post("/students/{student_id}/transfer")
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
        # Batches belong to a branch, so the student leaves theirs and joins one at the new branch.
        conn.execute("update enrollments set batch_id = null where student_id = %s", (student_id,))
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


@router.post("/students/{student_id}/deactivate")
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
                                    where enrollment_id = e.id and cancelled_at is null)""",
            (student_id,),
        )
    return {"status": "Left"}


@router.post("/students/{student_id}/reactivate")
def reactivate(student_id: int, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        check_student(conn, user, student_id)
        if conn.execute(
            "select 1 from refunds r join enrollments e on e.id = r.enrollment_id where e.student_id = %s", (student_id,)
        ).fetchone():
            raise HTTPException(409, "This student was refunded when they left. Enroll them again as a new admission instead.")
        conn.execute("update enrollments set settled_on = null where student_id = %s", (student_id,))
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
