"""Courses."""
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import MANAGEMENT, User, current_user, require
from backend.config import pool

router = APIRouter()


class CourseIn(BaseModel):
    name: str = Field(min_length=2)
    default_fee: Optional[Decimal] = Field(default=None, gt=0)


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
            "insert into courses (name, default_fee) values (%s, %s) returning id, name, default_fee",
            (body.name.strip(), body.default_fee),
        ).fetchone()
