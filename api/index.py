"""Vercel entry point. Serves the FastAPI backend under /api.

/api/config tells the screen whether a real database is set up. Until the three
Supabase values are added in Vercel > Settings > Environment Variables, it answers
{"live": false} and the screen keeps running as a browser-only demo.
"""
import os
import sys
from urllib.parse import urlsplit

from fastapi import FastAPI

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

REQUIRED = ("SUPABASE_URL", "SUPABASE_ANON_KEY", "DATABASE_URL")
LIVE = all(os.getenv(k) for k in REQUIRED)

app = FastAPI(docs_url=None, redoc_url=None)


def base_url(raw: str) -> str:
    """Keep only https://<project>.supabase.co, even if a path like /rest/v1/ was pasted."""
    u = urlsplit(raw.strip())
    return f"{u.scheme or 'https'}://{u.netloc or u.path.split('/')[0]}"


@app.get("/api/config")
def config():
    if not LIVE:
        return {"live": False}
    # The anon key is a public key by design; the data itself is locked behind login.
    return {
        "live": True,
        "supabase_url": base_url(os.environ["SUPABASE_URL"]),
        "anon_key": os.environ["SUPABASE_ANON_KEY"],
    }


if LIVE:
    from main import app as backend

    app.mount("/api", backend)
