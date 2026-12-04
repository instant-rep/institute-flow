"""Branches (owner manages them; everyone lists the ones they work at)."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import User, current_user, in_scope, require
from backend.config import pool

router = APIRouter()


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


@router.get("/branches")
def list_branches(user: User = Depends(current_user)):
    with pool.connection() as conn:
        return list_branches_for(conn, user)


def clean(v: Optional[str]) -> Optional[str]:
    return v.strip() or None if v else None


@router.post("/branches", status_code=201)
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


@router.put("/branches/{branch_id}")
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
