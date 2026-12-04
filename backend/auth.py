"""Sign-in check, roles and branch scoping shared by every route."""
from typing import Optional

import httpx
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from backend.config import SUPABASE_ANON_KEY, SUPABASE_URL, pool

ALL_ROLES = ("owner", "manager", "staff")
MANAGEMENT = ("owner", "manager")
bearer = HTTPBearer(auto_error=False)



class User(BaseModel):
    id: str
    name: str
    role: str
    # Branches this login works at now. Owners see every branch, so theirs is left empty.
    branches: list[int] = []

    @property
    def all_branches(self) -> bool:
        return self.role == "owner"

    def sees(self, branch_id: int) -> bool:
        return self.all_branches or branch_id in self.branches

    def scope(self, branch: Optional[int] = None) -> dict:
        """SQL parameters for "(%(all_br)s or x.branch_id = any(%(br)s::bigint[]))".
        branch narrows to one branch (the screen's branch switcher)."""
        if branch is not None:
            if not self.sees(branch):
                raise HTTPException(403, "You don't have access to that branch.")
            return {"all_br": False, "br": [branch]}
        return {"all_br": self.all_branches, "br": self.branches}


IN_SCOPE = "(%(all_br)s or {col} = any(%(br)s::bigint[]))"


def in_scope(col: str = "s.branch_id") -> str:
    return IN_SCOPE.format(col=col)


def open_branches(conn, uid: str) -> list[int]:
    return [r["branch_id"] for r in conn.execute(
        "select branch_id from user_branches where user_id = %s::uuid and to_date is null order by branch_id",
        (uid,),
    ).fetchall()]


def check_student(conn, user: "User", student_id: int) -> dict:
    """The student, if this login may see them; otherwise "not found"."""
    s = conn.execute("select id, status, branch_id from students where id = %s", (student_id,)).fetchone()
    if not s or not user.sees(s["branch_id"]):
        raise HTTPException(404, "Student not found.")
    return s


def current_user(creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer)) -> User:
    """Check the Supabase login token, then load the person's role."""
    if not creds:
        raise HTTPException(401, "Sign in first.")
    try:
        r = httpx.get(
            f"{SUPABASE_URL}/auth/v1/user",
            headers={"Authorization": f"Bearer {creds.credentials}", "apikey": SUPABASE_ANON_KEY},
            timeout=10,
        )
    except httpx.HTTPError:
        raise HTTPException(503, "Can't reach the login service. Try again.") from None
    if r.status_code != 200:
        raise HTTPException(401, "Your session expired. Sign in again.")
    uid = r.json()["id"]
    with pool.connection() as conn:
        p = conn.execute(
            "select full_name, role, active from profiles where id = %s::uuid", (uid,)
        ).fetchone()
        branches = open_branches(conn, uid) if p and p["role"] != "owner" else []
    if not p:
        raise HTTPException(403, "Your account has no access yet. Ask the owner to add you.")
    if not p["active"]:
        raise HTTPException(403, "Your login has been turned off. Ask the owner.")
    return User(id=uid, name=p["full_name"], role=p["role"], branches=branches)


def require(*roles: str):
    def check(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(403, "You don't have access to this.")
        return user
    return check
