"""Vercel entry point. Serves the FastAPI backend under /api.

/api/config tells the screen whether a real database is set up. Until the three
Supabase values are added in Vercel > Settings > Environment Variables, it answers
{"live": false} and the screen keeps running as a browser-only demo.
"""
import os
import sys
import traceback

from fastapi import FastAPI

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

REQUIRED = ("SUPABASE_URL", "SUPABASE_ANON_KEY", "DATABASE_URL")
LIVE = all(os.getenv(k) for k in REQUIRED)

app = FastAPI(docs_url=None, redoc_url=None)


@app.get("/api/config")
def config():
    if not LIVE:
        return {"live": False}
    # The anon key is a public key by design; the data itself is locked behind login.
    return {
        "live": True,
        "supabase_url": os.environ["SUPABASE_URL"].rstrip("/"),
        "anon_key": os.environ["SUPABASE_ANON_KEY"],
        "email": bool(os.getenv("SMTP_USER") and os.getenv("SMTP_PASSWORD")),
        **({"server_error": SERVER_ERROR} if SERVER_ERROR else {}),
    }


# If the server code can't load, say why here instead of failing every request with a bare
# "Internal Server Error". Only the error type, file and line are shown, never settings.
SERVER_ERROR = None
SAFE = (ImportError, SyntaxError, NameError, TypeError, AttributeError)
if LIVE:
    try:
        from main import app as backend

        app.mount("/api", backend)
    except Exception as e:  # noqa: BLE001
        where = traceback.extract_tb(e.__traceback__)[-1]
        SERVER_ERROR = (f"{type(e).__name__}{': ' + str(e)[:200] if isinstance(e, SAFE) else ''}"
                        f" ({os.path.relpath(where.filename, ROOT)}, line {where.lineno})")
