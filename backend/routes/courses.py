"""Courses."""
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import MANAGEMENT, User, current_user, require
from backend.config import pool

router = APIRouter()


class CourseIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    default_fee: Optional[Decimal] = Field(default=None, gt=0)


class CourseEdit(CourseIn):
    active: bool = True


COURSE_COLS = "id, name, default_fee, active"


def list_courses_for(conn) -> list[dict]:
    """Every course, running ones first. Turned-off ones stay for old students but aren't offered."""
    return conn.execute(f"select {COURSE_COLS} from courses order by active desc, name").fetchall()


@router.get("/courses")
def list_courses(user: User = Depends(current_user)):
    with pool.connection() as conn:
        return conn.execute(
            "select id, name, default_fee from courses where active order by name"
        ).fetchall()


@router.post("/courses", status_code=201)
def add_course(body: CourseIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        exists = conn.execute(
            "select 1 from courses where lower(name) = lower(%s)", (body.name.strip(),)
        ).fetchone()
        if exists:
            raise HTTPException(409, "That course already exists.")
        return conn.execute(
            f"insert into courses (name, default_fee) values (%s, %s) returning {COURSE_COLS}",
            (body.name.strip(), body.default_fee),
        ).fetchone()


@router.put("/courses/{course_id}")
def edit_course(course_id: int, body: CourseEdit, user: User = Depends(require(*MANAGEMENT))):
    """Rename, change the usual fee, or turn a course off. Students keep their own fee."""
    with pool.connection() as conn:
        if conn.execute(
            "select 1 from courses where lower(name) = lower(%s) and id <> %s", (body.name.strip(), course_id)
        ).fetchone():
            raise HTTPException(409, "Another course already has that name.")
        row = conn.execute(
            f"update courses set name = %s, default_fee = %s, active = %s where id = %s returning {COURSE_COLS}",
            (body.name.strip(), body.default_fee, body.active, course_id),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Course not found.")
        return row
