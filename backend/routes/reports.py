"""Branch, manager, staff and transfer report rows, and the dashboard numbers."""
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException

from backend.auth import MANAGEMENT, User, in_scope, require
from backend.config import pool

router = APIRouter()


@router.get("/reports/branches")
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
               where p.cancelled_at is null and """ + rng.format(c="p.paid_date") + """
                 and (""" + in_scope("coalesce(p.branch_id, s.branch_id)") + " or " + in_scope("coalesce(p.paid_at_branch_id, s.branch_id)") + """)
               order by p.paid_date, p.id""", sc
        ).fetchall()
        # Refunds count as money going out of the student's branch, so totals are net.
        payments += conn.execute(
            """select f.refund_date as date, 'Refund' as receipt, -f.amount as amount, 'Refund' as mode,
                      coalesce(f.branch_id, s.branch_id) as rev, coalesce(f.branch_id, s.branch_id) as at,
                      f.refunded_by::text as by_id, coalesce(r.full_name, '') as by, coalesce(r.role, '') as by_role,
                      'STU-' || lpad(s.id::text, 4, '0') as student, s.name, c.name as course
               from refunds f join enrollments e on e.id = f.enrollment_id
               join students s on s.id = e.student_id join courses c on c.id = e.course_id
               left join profiles r on r.id = f.refunded_by
               where """ + rng.format(c="f.refund_date") + " and " + in_scope("coalesce(f.branch_id, s.branch_id)") + """
               order by f.refund_date, f.id""", sc
        ).fetchall()
        payments.sort(key=lambda p: p["date"])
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
@router.get("/dashboard")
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
               where p.cancelled_at is null and p.paid_date >= date_trunc('month', current_date) - interval '5 months' and (%(all_br)s or s.branch_id = any(%(br)s::bigint[]))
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
