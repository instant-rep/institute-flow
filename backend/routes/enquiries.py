"""Walk-in and phone enquiries: log them, follow them up, and enroll the ones who join."""
import re
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from backend.auth import ALL_ROLES, User, in_scope, require
from backend.config import pool
from backend.routes.branches import clean

router = APIRouter()

SOURCES = ("Walk-in", "Phone call", "WhatsApp", "Instagram/Facebook", "Google", "Referral", "Other")
Source = Literal["Walk-in", "Phone call", "WhatsApp", "Instagram/Facebook", "Google", "Referral", "Other"]
OPEN = ("New", "Follow-up")


def phone_digits(v: str) -> str:
    return re.sub(r"\D", "", v or "")[-10:]


class EnquiryIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    phone: str = Field(max_length=30)
    email: Optional[str] = Field(default=None, max_length=120)
    course_id: Optional[int] = None  # None: not decided yet
    branch_id: Optional[int] = None  # can be left out when the login works at one branch
    source: Source = "Walk-in"
    next_follow_up: Optional[date] = None
    note: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("phone")
    @classmethod
    def phone_ok(cls, v: str) -> str:
        if len(re.sub(r"\D", "", v)) < 10:
            raise ValueError("Enter a phone number with at least 10 digits.")
        return v.strip()


class EnquiryEdit(EnquiryIn):
    status: Literal["New", "Follow-up", "Not interested"] = "New"


class NoteIn(BaseModel):
    note: str = Field(min_length=1, max_length=1000)
    # "Follow-up" sets the next call date; "Not interested" closes the enquiry.
    outcome: Literal["Follow-up", "Not interested"] = "Follow-up"
    next_follow_up: Optional[date] = None


ENQ_COLS = """q.id, q.name, q.phone, coalesce(q.email, '') as email, coalesce(c.name, '') as course,
       q.course_id, q.branch_id as branch, q.source, q.status, q.next_follow_up as follow,
       case when q.student_id is null then null else 'STU-' || lpad(q.student_id::text, 4, '0') end as student,
       coalesce(u.full_name, '') as by, q.created_at::date as created"""
ENQ_FROM = "enquiries q left join courses c on c.id = q.course_id left join profiles u on u.id = q.created_by"


def list_enquiries_for(conn, user: User, where: str = "true", params: Optional[dict] = None) -> list[dict]:
    """Enquiries in the shape the screen uses, each with its notes (oldest first)."""
    rows = conn.execute(
        f"select {ENQ_COLS} from {ENQ_FROM} where " + in_scope("q.branch_id") + f" and {where} order by q.id desc",
        {**user.scope(), **(params or {})},
    ).fetchall()
    notes = conn.execute(
        """select n.enquiry_id, n.note, n.next_follow_up as follow, n.created_at as at, coalesce(u.full_name, '') as by
           from enquiry_notes n left join profiles u on u.id = n.created_by
           where n.enquiry_id = any(%s::bigint[]) order by n.created_at, n.id""",
        ([r["id"] for r in rows],),
    ).fetchall()
    by_q: dict = {}
    for n in notes:
        by_q.setdefault(n.pop("enquiry_id"), []).append(n)
    for r in rows:
        r["notes"] = by_q.get(r["id"], [])
    return rows


def one(conn, user: User, enquiry_id: int) -> dict:
    found = list_enquiries_for(conn, user, "q.id = %(qid)s", {"qid": enquiry_id})
    if not found:
        raise HTTPException(404, "Enquiry not found.")
    return found[0]


def check_enquiry(conn, user: User, enquiry_id: int, lock: bool = False) -> dict:
    q = conn.execute("select id, branch_id, status, student_id from enquiries where id = %s"
                     + (" for update" if lock else ""), (enquiry_id,)).fetchone()
    if not q or not user.sees(q["branch_id"]):
        raise HTTPException(404, "Enquiry not found.")
    return q


def check_body(conn, user: User, body: EnquiryIn, enquiry_id: Optional[int] = None) -> int:
    """The branch the enquiry belongs to, after checking the course and duplicates."""
    from backend.routes.enroll import pick_branch  # enroll imports this module
    branch = pick_branch(conn, user, body.branch_id)
    if body.course_id is not None and not conn.execute(
        "select 1 from courses where id = %s and active", (body.course_id,)
    ).fetchone():
        raise HTTPException(422, "Choose the course.")
    if body.next_follow_up and body.next_follow_up < date.today() and enquiry_id is None:
        raise HTTPException(422, "The follow-up date can't be in the past.")
    dup = conn.execute(
        """select q.name, q.created_at::date as on, b.name as branch from enquiries q join branches b on b.id = q.branch_id
           where right(regexp_replace(q.phone, '\\D', '', 'g'), 10) = %s and q.status in ('New', 'Follow-up')
             and q.id <> coalesce(%s, 0) limit 1""",
        (phone_digits(body.phone), enquiry_id),
    ).fetchone()
    if dup:
        raise HTTPException(409, f"This number already has an open enquiry: {dup['name']}, "
                                 f"{dup['on'].strftime('%d %b %Y')} at {dup['branch']}. Add a note to that one instead.")
    return branch


@router.get("/enquiries")
def list_enquiries(user: User = Depends(require(*ALL_ROLES))):
    with pool.connection() as conn:
        return list_enquiries_for(conn, user)


@router.post("/enquiries", status_code=201)
def add_enquiry(body: EnquiryIn, user: User = Depends(require(*ALL_ROLES))):
    with pool.connection() as conn:
        branch = check_body(conn, user, body)
        qid = conn.execute(
            """insert into enquiries (name, phone, email, course_id, branch_id, source, next_follow_up, created_by)
               values (%s, %s, %s, %s, %s, %s, %s, %s::uuid) returning id""",
            (body.name.strip(), body.phone, clean(body.email), body.course_id, branch, body.source,
             body.next_follow_up, user.id),
        ).fetchone()["id"]
        if clean(body.note):
            conn.execute(
                "insert into enquiry_notes (enquiry_id, note, next_follow_up, created_by) values (%s, %s, %s, %s::uuid)",
                (qid, clean(body.note), body.next_follow_up, user.id),
            )
        return one(conn, user, qid)


@router.put("/enquiries/{enquiry_id}")
def edit_enquiry(enquiry_id: int, body: EnquiryEdit, user: User = Depends(require(*ALL_ROLES))):
    with pool.connection() as conn:
        q = check_enquiry(conn, user, enquiry_id, lock=True)
        if q["status"] == "Joined":
            raise HTTPException(409, "This enquiry has joined as a student. Change their details on the student profile.")
        branch = check_body(conn, user, body, enquiry_id)
        conn.execute(
            """update enquiries set name = %s, phone = %s, email = %s, course_id = %s, branch_id = %s, source = %s,
                      status = %s, next_follow_up = %s, updated_at = now() where id = %s""",
            (body.name.strip(), body.phone, clean(body.email), body.course_id, branch, body.source, body.status,
             None if body.status == "Not interested" else body.next_follow_up, enquiry_id),
        )
        return one(conn, user, enquiry_id)


@router.post("/enquiries/{enquiry_id}/notes", status_code=201)
def add_note(enquiry_id: int, body: NoteIn, user: User = Depends(require(*ALL_ROLES))):
    with pool.connection() as conn:
        q = check_enquiry(conn, user, enquiry_id, lock=True)
        if q["status"] == "Joined":
            raise HTTPException(409, "This enquiry has already joined as a student.")
        follow = body.next_follow_up if body.outcome == "Follow-up" else None
        if body.outcome == "Follow-up" and not follow:
            raise HTTPException(422, "Pick the next follow-up date.")
        if follow and follow < date.today():
            raise HTTPException(422, "The follow-up date can't be in the past.")
        conn.execute(
            "insert into enquiry_notes (enquiry_id, note, next_follow_up, created_by) values (%s, %s, %s, %s::uuid)",
            (enquiry_id, body.note.strip(), follow, user.id),
        )
        conn.execute("update enquiries set status = %s, next_follow_up = %s, updated_at = now() where id = %s",
                     (body.outcome, follow, enquiry_id))
        return one(conn, user, enquiry_id)


def mark_joined(conn, user: User, enquiry_id: int, student_id: int):
    """Called by enroll, in the same transaction: the enquiry became this student."""
    q = check_enquiry(conn, user, enquiry_id, lock=True)
    if q["status"] == "Joined":
        raise HTTPException(409, "This enquiry has already joined as a student.")
    conn.execute(
        "update enquiries set status = 'Joined', student_id = %s, next_follow_up = null, updated_at = now() where id = %s",
        (student_id, enquiry_id),
    )
