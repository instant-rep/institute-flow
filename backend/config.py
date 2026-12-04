"""Settings read from environment variables, and the database connection pool."""
import os

from dotenv import load_dotenv
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

load_dotenv()
SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SUPABASE_ANON_KEY = os.environ["SUPABASE_ANON_KEY"]
# Secret key, only needed for adding staff logins and resetting their passwords.
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
# Optional: a mailbox for sending receipts. For Gmail, SMTP_PASSWORD is a 16-letter app password.
SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "465"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "").replace(" ", "")

# prepare_threshold=None keeps this working with Supabase's pooler connection.
pool = ConnectionPool(
    os.environ["DATABASE_URL"],
    min_size=0,  # serverless friendly: no idle connections kept open
    max_size=5,
    kwargs={"row_factory": dict_row, "prepare_threshold": None},
    open=True,
)
