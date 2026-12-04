"""Local entry point: `uvicorn main:app --reload`. The code lives in the backend package."""
from backend.app import app

__all__ = ["app"]
