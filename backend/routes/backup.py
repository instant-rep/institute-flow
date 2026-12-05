"""Owner-only backup: every app table as one JSON file the owner can keep."""
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from backend.auth import User, require
from backend.config import pool

router = APIRouter()

# Parents before children, so a restore can load them in this order.
TABLES = ("company_settings", "profiles", "branches", "user_branches", "courses", "trainers", "batches", "students",
          "enrollments", "fee_schedule", "payments", "student_transfers", "refunds", "enquiries", "enquiry_notes")


@router.get("/backup")
def backup(user: User = Depends(require("owner"))):
    with pool.connection() as conn:
        data = {t: conn.execute(f"select * from {t} order by 1").fetchall() for t in TABLES}  # fixed table names only
    body = {"app": "SEEYAM fee manager", "made_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "made_by": user.name,
            "counts": {t: len(rows) for t, rows in data.items()}, "tables": data}
    name = f"seeyam-backup-{date.today().isoformat()}.json"
    return JSONResponse(jsonable_encoder(body), headers={"Content-Disposition": f'attachment; filename="{name}"'})
