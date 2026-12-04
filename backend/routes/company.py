"""Company name, address and default GSTIN printed on receipts and reports (owner edits them)."""
import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from backend.auth import User, current_user, require
from backend.config import pool

router = APIRouter()

# 2-digit state code, 10-character PAN, entity number, Z, check character.
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
COMPANY_COLS = "name, tagline, address, gstin"


def check_gstin(v: Optional[str], required: bool = False) -> Optional[str]:
    """Upper-cased GSTIN, or None when empty and allowed. Raises a clear message when the format is wrong."""
    v = re.sub(r"\s", "", v or "").upper()
    if not v:
        if required:
            raise ValueError("Enter the GSTIN.")
        return None
    if not GSTIN_RE.match(v):
        raise ValueError("A GSTIN has 15 characters, like 33ABCDE1234F1Z5. Check it and try again.")
    return v


def company(conn) -> dict:
    return conn.execute(f"select {COMPANY_COLS} from company_settings where id = 1").fetchone() or {}


def gstin_for(conn, branch_id: int) -> str:
    """The GSTIN for a receipt issued at this branch: its own, else the company's."""
    return conn.execute(
        """select coalesce(nullif(b.gstin, ''), c.gstin) as g
           from branches b cross join company_settings c where b.id = %s and c.id = 1""", (branch_id,)
    ).fetchone()["g"]


class CompanyIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    tagline: str = Field(default="", max_length=120)
    address: str = Field(min_length=5, max_length=300)
    gstin: str

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, v: str) -> str:
        return check_gstin(v, required=True)


@router.get("/company")
def get_company(user: User = Depends(current_user)):
    with pool.connection() as conn:
        return company(conn)


@router.put("/company")
def save_company(body: CompanyIn, user: User = Depends(require("owner"))):
    with pool.connection() as conn:
        conn.execute(
            """update company_settings set name = %s, tagline = %s, address = %s, gstin = %s,
                      updated_at = now(), updated_by = %s::uuid where id = 1""",
            (body.name.strip(), body.tagline.strip(), body.address.strip(), body.gstin, user.id),
        )
        saved = company(conn)
    if not saved:
        raise HTTPException(500, "Company settings are missing. Run db/migrations/006_company_gstin.sql.")
    return saved
