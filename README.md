# Seeyam fee manager API

FastAPI backend on Supabase PostgreSQL.

## Set up (once)

1. Create a free project at supabase.com.
2. Supabase > SQL Editor: paste `schema.sql` and run it.
3. Supabase > Authentication > Users > Add user (email and password). Copy the user's UUID, then run in SQL Editor:
   `insert into profiles (id, full_name, role) values ('PASTE-UUID', 'Your name', 'owner');`
   Roles: owner, manager, staff. Add staff the same way.
4. Copy `env.example` to a new file named `.env` and fill in the three Supabase values.

## Run

```
python -m venv venv
venv\Scripts\activate          # Windows   (Mac/Linux: source venv/bin/activate)
pip install -r requirements.txt
uvicorn main:app --reload
```

Open http://127.0.0.1:8000/docs to try every endpoint.

## Get a login token for /docs

```
curl -X POST "SUPABASE_URL/auth/v1/token?grant_type=password" ^
  -H "apikey: SUPABASE_ANON_KEY" -H "Content-Type: application/json" ^
  -d "{\"email\":\"you@example.com\",\"password\":\"your-password\"}"
```

Copy `access_token` from the reply, click Authorize in /docs, and paste it.

## Endpoints

| Method | Path | Who |
| --- | --- | --- |
| GET | /me | any signed-in user |
| GET, POST | /courses | list: all, add: owner, manager |
| POST | /enroll | all (creates student, enrollment, installment schedule) |
| POST | /payments | all (checks balance, gives a receipt number) |
| POST | /receipts/email | all (emails a receipt PDF; needs SMTP settings) |
| GET | /students | all (all-students report, filters, totals) |
| GET | /students/{id}/report | all (student-wise report) |
| GET | /reports/students.csv | all |
| POST | /students/{id}/deactivate, /reactivate | owner, manager |
| GET | /dashboard | owner, manager (`?branch=` for one branch) |
| GET | /reports/branches?date_from=&date_to= | owner, manager (rows for the branch, manager, staff and transfer reports) |
| GET | /branches | all (owner: every branch; others: their own) |
| POST, PUT | /branches, /branches/{id} | owner |
| POST | /students/{id}/transfer | owner, manager (move a student to another branch) |
| GET | /students/lookup?q= | all (find a student of any branch by ID or full phone, to take a payment) |
| PUT | /users/{id}/branches | owner; manager for staff at their branches |

Managers and staff only see students of the branches they are linked to (`user_branches`).
Owners see every branch.

## Database updates

Run each file in `migrations/` once, in order, in Supabase > SQL Editor, **before** merging
the pull request that needs it. Each one is safe to run on live data.

- `001_branches.sql`: branches, branch codes, and which logins work at which branch.
- `002_payment_branch.sql`: branch where each payment was made, and a receipt counter per branch (THR-1001...).
- `003_transfers.sql`: student branch transfers, and the branch each payment counts towards.

## Hosting on Vercel

`vercel.json` serves `fee-manager.html` at `/` and the FastAPI backend at `/api` (through `api/index.py`).

- **Without the Supabase values** the screen runs as a browser-only demo with sample students (demo logins on the login page).
- **With them** the screen signs in through Supabase Auth and reads and saves everything through the API.

### Connect Supabase (once)

1. Do steps 1 to 3 of "Set up" above (create the project, run `schema.sql`, add your user and give it the `owner` role).
2. Vercel > your project > Settings > Environment Variables: add `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `DATABASE_URL` (values from `env.example`'s comments). Use the pooler connection string on port 6543.
   To add staff logins from the app's Settings tab, also add `SUPABASE_SERVICE_ROLE_KEY` (Supabase > Project Settings > API Keys, the secret `service_role` key). It stays on the server and is never sent to the browser.
3. Vercel > Deployments > Redeploy. The login page now asks for an email, and the demo hint is gone.

### Email receipts (optional)

After a payment the app offers Download PDF, Print and Email. Email needs a mailbox to send from. With Gmail:

1. Turn on 2-Step Verification for the Gmail account, then create an app password at Google Account > Security > App passwords.
2. Vercel > Settings > Environment Variables: add `SMTP_USER` (the Gmail address) and `SMTP_PASSWORD` (the 16-letter app password). `SMTP_HOST` and `SMTP_PORT` default to `smtp.gmail.com` and `465`.
3. Redeploy. Gmail allows about 500 emails a day.

Each student is shown with their latest enrollment. Courses typed on the Enroll page that don't exist yet are created when an owner or manager enrolls; staff can only pick existing courses.
