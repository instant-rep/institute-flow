"""Logins: who am I, and Settings (add, branches, reset password, on/off)."""
from typing import Literal, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from backend.auth import MANAGEMENT, User, current_user, open_branches, require
from backend.config import SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL, pool

router = APIRouter()


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user



# Owners manage everyone; managers can add and manage staff only.

class NewUserIn(BaseModel):
    full_name: str = Field(min_length=2)
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=8)
    role: Literal["owner", "manager", "staff"] = "staff"
    # Branches for a manager or staff login (owners see every branch).
    branch_ids: list[int] = []


class BranchesIn(BaseModel):
    branch_ids: list[int]


class PasswordIn(BaseModel):
    password: str = Field(min_length=8)


def admin_headers() -> dict:
    # New Supabase secret keys (sb_secret_...) are not JWTs and go only in the apikey
    # header. Legacy service_role keys (JWTs) also need the Authorization header.
    h = {"apikey": SUPABASE_SERVICE_ROLE_KEY}
    if not SUPABASE_SERVICE_ROLE_KEY.startswith("sb_"):
        h["Authorization"] = f"Bearer {SUPABASE_SERVICE_ROLE_KEY}"
    return h


def admin_auth(method: str, path: str, body: Optional[dict] = None) -> dict:
    """Call the Supabase Auth admin API with the secret service role key."""
    if not SUPABASE_SERVICE_ROLE_KEY:
        raise HTTPException(503, "Adding logins needs SUPABASE_SERVICE_ROLE_KEY in Vercel settings.")
    try:
        r = httpx.request(
            method, f"{SUPABASE_URL}/auth/v1/admin/{path}", json=body, timeout=15,
            headers=admin_headers(),
        )
    except httpx.HTTPError:
        raise HTTPException(503, "Can't reach the login service. Try again.") from None
    if r.status_code >= 400:
        msg = ""
        try:
            j = r.json()
            msg = j.get("msg") or j.get("message") or j.get("error_description") or ""
        except ValueError:
            pass
        if r.status_code == 422 or "already" in msg.lower():
            raise HTTPException(409, "A login with this email already exists.")
        raise HTTPException(502, msg or "The login service refused the request.")
    return r.json() if r.content else {}


def check_can_manage(user: User, target_role: str, target_branches: Optional[list[int]] = None):
    if user.role != "owner" and target_role != "staff":
        raise HTTPException(403, "Only the owner can manage owner and manager logins.")
    # A manager looks after staff at their own branches only.
    if user.role == "manager" and target_branches is not None and not set(target_branches) & set(user.branches):
        raise HTTPException(403, "That staff login works at a branch you don't manage.")


def target_profile(conn, uid: str) -> dict:
    p = conn.execute("select id, role, active from profiles where id = %s::uuid", (uid,)).fetchone()
    if not p:
        raise HTTPException(404, "Login not found.")
    p["branches"] = open_branches(conn, uid)
    return p


def valid_branches(conn, user: User, wanted: list[int]) -> list[int]:
    """Branch ids a login may be linked to by this person: active branches, and for a
    manager only the branches they manage."""
    wanted = sorted(set(wanted))
    ok = {r["id"] for r in conn.execute(
        "select b.id from branches b where b.active and b.id = any(%s::bigint[])", (wanted,)
    ).fetchall()}
    if set(wanted) - ok:
        raise HTTPException(422, "One of those branches doesn't exist or is turned off.")
    if not user.all_branches and set(wanted) - set(user.branches):
        raise HTTPException(403, "You can only add people to branches you manage.")
    return wanted


def set_branches(conn, uid: str, keep: list[int]):
    """Make keep the person's current branches. Ended links keep their dates for reports;
    a link made today and removed today is simply deleted."""
    conn.execute(
        """delete from user_branches where user_id = %s::uuid and to_date is null
             and from_date >= current_date and not (branch_id = any(%s::bigint[]))""",
        (uid, keep),
    )
    conn.execute(
        """update user_branches set to_date = current_date - 1
           where user_id = %s::uuid and to_date is null and not (branch_id = any(%s::bigint[]))""",
        (uid, keep),
    )
    conn.execute(
        """insert into user_branches (user_id, branch_id)
           select %s::uuid, b from unnest(%s::bigint[]) b
           where not exists (select 1 from user_branches ub where ub.user_id = %s::uuid
                               and ub.branch_id = b and ub.to_date is null)""",
        (uid, keep, uid),
    )


@router.get("/users")
def list_users(user: User = Depends(require(*MANAGEMENT))):
    """Owner: everyone. Manager: themselves and the people at the branches they manage."""
    with pool.connection() as conn:
        return conn.execute(
            """select * from (
                 select p.id::text as id, p.full_name as name, u.email, p.role, p.active,
                        u.last_sign_in_at as last_sign_in,
                        coalesce(array_agg(ub.branch_id order by ub.branch_id)
                                 filter (where ub.branch_id is not null), '{}') as branches
                 from profiles p left join auth.users u on u.id = p.id
                 left join user_branches ub on ub.user_id = p.id and ub.to_date is null
                 group by p.id, u.email, u.last_sign_in_at) x
               where %(all_br)s or x.id = %(me)s or x.branches && %(br)s::bigint[]
               order by x.active desc, case x.role when 'owner' then 0 when 'manager' then 1 else 2 end, x.name""",
            {**user.scope(), "me": user.id},
        ).fetchall()


@router.post("/users", status_code=201)
def add_user(body: NewUserIn, user: User = Depends(require(*MANAGEMENT))):
    check_can_manage(user, body.role)
    branch_ids: list[int] = []
    if body.role != "owner":
        if not body.branch_ids and len(user.branches) == 1:
            body.branch_ids = user.branches  # a manager with one branch adds staff to it
        if not body.branch_ids and body.role == "staff":
            raise HTTPException(422, "Choose the branch this staff member works at.")
        with pool.connection() as conn:
            branch_ids = valid_branches(conn, user, body.branch_ids)
    created = admin_auth("POST", "users", {
        "email": body.email.strip().lower(), "password": body.password, "email_confirm": True,
        "user_metadata": {"full_name": body.full_name.strip()},
    })
    uid = created.get("id") or (created.get("user") or {}).get("id")
    try:
        with pool.connection() as conn:
            conn.execute(
                "insert into profiles (id, full_name, role) values (%s::uuid, %s, %s)",
                (uid, body.full_name.strip(), body.role),
            )
            set_branches(conn, uid, branch_ids)
    except Exception:
        admin_auth("DELETE", f"users/{uid}")  # don't leave a login with no role behind
        raise HTTPException(500, "Could not save the new login. Try again.") from None
    return {"id": uid, "name": body.full_name.strip(), "role": body.role, "branches": branch_ids}


@router.put("/users/{uid}/branches")
def change_branches(uid: str, body: BranchesIn, user: User = Depends(require(*MANAGEMENT))):
    """Move a manager or staff login between branches. A manager can only add or remove
    their own branches on a staff login; other branches on it are left as they are."""
    with pool.connection() as conn:
        t = target_profile(conn, uid)
        if t["role"] == "owner":
            raise HTTPException(409, "Owners see every branch; there is nothing to change.")
        check_can_manage(user, t["role"], t["branches"] if user.role == "manager" else None)
        wanted = valid_branches(conn, user, body.branch_ids)
        if user.role == "manager":
            wanted = sorted(set(wanted) | (set(t["branches"]) - set(user.branches)))
        if not wanted:
            raise HTTPException(422, "Keep at least one branch. To stop someone signing in, turn their login off.")
        set_branches(conn, uid, wanted)
    return {"id": uid, "branches": wanted}


@router.post("/users/{uid}/password")
def reset_password(uid: str, body: PasswordIn, user: User = Depends(require(*MANAGEMENT))):
    with pool.connection() as conn:
        t = target_profile(conn, uid)
        check_can_manage(user, t["role"], t["branches"])
    admin_auth("PUT", f"users/{uid}", {"password": body.password})
    return {"ok": True}


@router.post("/users/{uid}/active")
def set_active(uid: str, active: bool, user: User = Depends(require(*MANAGEMENT))):
    if uid == user.id:
        raise HTTPException(409, "You can't turn off your own login.")
    with pool.connection() as conn:
        t = target_profile(conn, uid)
        check_can_manage(user, t["role"], t["branches"])
        conn.execute("update profiles set active = %s where id = %s::uuid", (active, uid))
    return {"ok": True}
