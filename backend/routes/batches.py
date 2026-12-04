"""Trainers and batches, and putting a student's course enrollment in a batch."""
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import ALL_ROLES, MANAGEMENT, User, check_student, current_user, in_scope, require
from backend.config import pool
from backend.routes.branches import clean

router = APIRouter()


# ---------- trainers ----------

class TrainerIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    phone: Optional[str] = Field(default=None, max_length=30)
    email: Optional[str] = Field(default=None, max_length=120)
    skills: Optional[str] = Field(default=None, max_length=200)
    active: bool = True


TRAINER_COLS = """t.id, t.name, coalesce(t.phone, '') as phone, coalesce(t.email, '') as email,
       coalesce(t.skills, '') as skills, t.active"""


def list_trainers_for(conn) -> list[dict]:
    # Trainers are shared by every branch, so everyone can pick from the full list.
    return conn.execute(f"select {TRAINER_COLS} from trainers t order by t.active desc, t.name").fetchall()


@router.get("/trainers")
def list_trainers(user: User = Depends(current_user)):
    with pool.connection() as conn:
        return list_trainers_for(conn)


def trainer_values(body: TrainerIn) -> tuple:
    return (body.name.strip(), clean(body.phone), clean(body.email), clean(body.skills), body.active)


@router.post("/trainers", status_code=201)
def add_trainer(body: TrainerIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        if conn.execute("select 1 from trainers where lower(name) = lower(%s)", (body.name.strip(),)).fetchone():
            raise HTTPException(409, "A trainer with that name already exists.")
        tid = conn.execute(
            "insert into trainers (name, phone, email, skills, active) values (%s, %s, %s, %s, %s) returning id",
            trainer_values(body),
        ).fetchone()["id"]
        return conn.execute(f"select {TRAINER_COLS} from trainers t where t.id = %s", (tid,)).fetchone()


@router.put("/trainers/{trainer_id}")
def edit_trainer(trainer_id: int, body: TrainerIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        if conn.execute("select 1 from trainers where lower(name) = lower(%s) and id <> %s",
                        (body.name.strip(), trainer_id)).fetchone():
            raise HTTPException(409, "A trainer with that name already exists.")
        done = conn.execute(
            "update trainers set name = %s, phone = %s, email = %s, skills = %s, active = %s where id = %s returning id",
            (*trainer_values(body), trainer_id),
        ).fetchone()
        if not done:
            raise HTTPException(404, "Trainer not found.")
        return conn.execute(f"select {TRAINER_COLS} from trainers t where t.id = %s", (trainer_id,)).fetchone()


# ---------- batches ----------

class BatchIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    branch_id: int
    course_id: int
    trainer_id: Optional[int] = None
    timing: Optional[str] = Field(default=None, max_length=80)
    start_date: Optional[date] = None
    seats: Optional[int] = Field(default=None, gt=0, le=1000)
    active: bool = True


BATCH_COLS = """b.id, b.name, b.branch_id as branch, b.course_id, c.name as course, b.trainer_id as trainer,
       coalesce(t.name, '') as trainer_name, coalesce(b.timing, '') as timing, b.start_date, b.seats, b.active,
       (select count(*) from enrollments e join students s on s.id = e.student_id
         where e.batch_id = b.id and s.status = 'Active') as students"""
BATCH_FROM = "batches b join courses c on c.id = b.course_id left join trainers t on t.id = b.trainer_id"


def list_batches_for(conn, user: User) -> list[dict]:
    return conn.execute(
        f"select {BATCH_COLS} from {BATCH_FROM} where " + in_scope("b.branch_id") + " order by b.active desc, b.name",
        user.scope(),
    ).fetchall()


@router.get("/batches")
def list_batches(user: User = Depends(current_user)):
    with pool.connection() as conn:
        return list_batches_for(conn, user)


def check_batch_body(conn, user: User, body: BatchIn, batch_id: Optional[int] = None):
    if not user.sees(body.branch_id):
        raise HTTPException(403, "You can only add batches to branches you manage.")
    if not conn.execute("select 1 from branches where id = %s", (body.branch_id,)).fetchone():
        raise HTTPException(422, "Choose the branch.")
    if not conn.execute("select 1 from courses where id = %s and active", (body.course_id,)).fetchone():
        raise HTTPException(422, "Choose the course.")
    if body.trainer_id is not None and not conn.execute(
        "select 1 from trainers where id = %s and active", (body.trainer_id,)
    ).fetchone():
        raise HTTPException(422, "That trainer doesn't exist or is turned off.")
    if conn.execute(
        "select 1 from batches where branch_id = %s and lower(name) = lower(%s) and id <> coalesce(%s, 0)",
        (body.branch_id, body.name.strip(), batch_id),
    ).fetchone():
        raise HTTPException(409, "This branch already has a batch with that name.")


def batch_values(body: BatchIn) -> tuple:
    return (body.name.strip(), body.branch_id, body.course_id, body.trainer_id, clean(body.timing),
            body.start_date, body.seats, body.active)


@router.post("/batches", status_code=201)
def add_batch(body: BatchIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        check_batch_body(conn, user, body)
        bid = conn.execute(
            """insert into batches (name, branch_id, course_id, trainer_id, timing, start_date, seats, active)
               values (%s, %s, %s, %s, %s, %s, %s, %s) returning id""",
            batch_values(body),
        ).fetchone()["id"]
        return conn.execute(f"select {BATCH_COLS} from {BATCH_FROM} where b.id = %s", (bid,)).fetchone()


@router.put("/batches/{batch_id}")
def edit_batch(batch_id: int, body: BatchIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        old = conn.execute("select branch_id, course_id from batches where id = %s for update", (batch_id,)).fetchone()
        if not old or not user.sees(old["branch_id"]):
            raise HTTPException(404, "Batch not found.")
        check_batch_body(conn, user, body, batch_id)
        if (old["branch_id"], old["course_id"]) != (body.branch_id, body.course_id) and conn.execute(
            "select 1 from enrollments where batch_id = %s", (batch_id,)
        ).fetchone():
            raise HTTPException(409, "Students are in this batch, so its branch and course can't change. Make a new batch instead.")
        conn.execute(
            """update batches set name = %s, branch_id = %s, course_id = %s, trainer_id = %s, timing = %s,
                      start_date = %s, seats = %s, active = %s where id = %s""",
            (*batch_values(body), batch_id),
        )
        return conn.execute(f"select {BATCH_COLS} from {BATCH_FROM} where b.id = %s", (batch_id,)).fetchone()


def check_batch_for(conn, batch_id: int, branch_id: int, course_id: int):
    """A batch a student of this branch and course can join."""
    b = conn.execute("select branch_id, course_id, active from batches where id = %s", (batch_id,)).fetchone()
    if not b or not b["active"]:
        raise HTTPException(422, "That batch doesn't exist or is closed.")
    if b["branch_id"] != branch_id or b["course_id"] != course_id:
        raise HTTPException(422, "Pick a batch of the student's branch and course.")


class EnrollmentBatchIn(BaseModel):
    batch_id: Optional[int] = None  # None takes them out of their batch


@router.put("/enrollments/{enrollment_id}/batch")
def set_enrollment_batch(enrollment_id: int, body: EnrollmentBatchIn, user: User = Depends(require(*ALL_ROLES))):
    with pool.connection() as conn:
        e = conn.execute("select student_id, course_id from enrollments where id = %s", (enrollment_id,)).fetchone()
        if not e:
            raise HTTPException(404, "Enrollment not found.")
        s = check_student(conn, user, e["student_id"])
        if body.batch_id is not None:
            check_batch_for(conn, body.batch_id, s["branch_id"], e["course_id"])
        conn.execute("update enrollments set batch_id = %s where id = %s", (body.batch_id, enrollment_id))
    return {"enrollment_id": enrollment_id, "batch_id": body.batch_id}
