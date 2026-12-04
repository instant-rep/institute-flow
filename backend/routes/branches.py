"""Branches (owner manages them; everyone lists the ones they work at)."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from backend.auth import User, current_user, in_scope, require
from backend.config import pool
from backend.routes.company import check_gstin

router = APIRouter()


class BranchIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    code: str = Field(pattern=r"^[A-Za-z]{2,5}$")
    address: Optional[str] = Field(default=None, max_length=300)
    phone: Optional[str] = Field(default=None, max_length=30)
    gstin: Optional[str] = None  # empty: the company GSTIN is used
    manager_id: Optional[str] = None

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, v: Optional[str]) -> Optional[str]:
        return check_gstin(v)


class BranchEdit(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    address: Optional[str] = Field(default=None, max_length=300)
    phone: Optional[str] = Field(default=None, max_length=30)
    active: bool = True
    gstin: Optional[str] = None  # empty: the company GSTIN is used
    # The branch manager's login. Left out, the current manager stays.
    manager_id: Optional[str] = None

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, v: Optional[str]) -> Optional[str]:
        return check_gstin(v)


BRANCH_COLS = """b.id, b.name, b.code, coalesce(b.address, '') as address, coalesce(b.phone, '') as phone, coalesce(b.gstin, '') as gstin, b.active,
       (select count(*) from students s where s.branch_id = b.id and s.status = 'Active') as active_students,
       coalesce((select string_agg(p.full_name, ', ' order by p.full_name) from user_branches ub
                 join profiles p on p.id = ub.user_id
                 where ub.branch_id = b.id and ub.to_date is null and p.role = 'manager' and p.active), '') as managers,
       coalesce((select array_agg(p.id::text order by p.full_name) from user_branches ub
                 join profiles p on p.id = ub.user_id
                 where ub.branch_id = b.id and ub.to_date is null and p.role = 'manager' and p.active), '{}'::text[]) as manager_ids"""


def assign_manager(conn, branch_id: int, manager_id: Optional[str]):
    """Make manager_id this branch's manager from today. The previous manager's link to this
    branch ends yesterday (kept for manager reports); their other branches stay as they are."""
    if not manager_id:
        return
    m = conn.execute(
        "select role, active from profiles where id::text = %s", (manager_id,)
    ).fetchone()
    if not m or m["role"] != "manager" or not m["active"]:
        raise HTTPException(422, "Pick an active manager login.")
    # Other managers' open links to this branch: made today -> removed, older -> ended yesterday.
    others = """p.id = ub.user_id and p.role = 'manager' and ub.branch_id = %(b)s
                and ub.to_date is null and ub.user_id::text <> %(m)s"""
    args = {"b": branch_id, "m": manager_id}
    conn.execute("delete from user_branches ub using profiles p where " + others + " and ub.from_date >= current_date", args)
    conn.execute("update user_branches ub set to_date = current_date - 1 from profiles p where " + others, args)
    conn.execute(
        """insert into user_branches (user_id, branch_id)
           select %s::uuid, %s where not exists (select 1 from user_branches
             where user_id::text = %s and branch_id = %s and to_date is null)""",
        (manager_id, branch_id, manager_id, branch_id),
    )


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
            "insert into branches (name, code, address, phone, gstin) values (%s, %s, %s, %s, %s) returning id",
            (body.name.strip(), code, clean(body.address), clean(body.phone), body.gstin),
        ).fetchone()["id"]
        assign_manager(conn, bid, body.manager_id)
        return conn.execute(f"select {BRANCH_COLS} from branches b where b.id = %s", (bid,)).fetchone()


@router.put("/branches/{branch_id}")
def edit_branch(branch_id: int, body: BranchEdit, user: User = Depends(require("owner"))):
    """Name, address, phone, GSTIN, on/off and manager. The code stays fixed because receipts carry it."""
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
            "update branches set name = %s, address = %s, phone = %s, gstin = %s, active = %s where id = %s returning id",
            (body.name.strip(), clean(body.address), clean(body.phone), body.gstin, body.active, branch_id),
        ).fetchone()
        if not done:
            raise HTTPException(404, "Branch not found.")
        assign_manager(conn, branch_id, body.manager_id)
        return conn.execute(f"select {BRANCH_COLS} from branches b where b.id = %s", (branch_id,)).fetchone()
