# Seeyam fee manager

Student enrollment and fee management for SEEYAM. A static web page (HTML, CSS, JavaScript)
with a FastAPI backend on Supabase PostgreSQL, hosted on Vercel.

## Project layout

```
index.html              page markup; loads the CSS and JavaScript below
assets/css/app.css      all styles
assets/js/              screen code, one file per area, loaded in order by index.html
  config.js logo.js core.js          demo logins, icons, brand, helpers, app state
  branches.js data.js app.js         branches, demo data and fee maths, sign-in and navigation
  dashboard.js students.js enroll.js payments.js settings.js student-detail.js
  reports.js transactions.js branch-reports.js pdf.js receipts.js
  main.js                            starts the app (keep it last)
api/index.py            Vercel entry point; serves the backend under /api
backend/                FastAPI backend
  config.py             environment variables and the database pool
  auth.py               sign-in check, roles, branch scoping
  app.py                builds the app from the route modules
  routes/               one module per area (students, payments, users, reports, ...)
main.py                 local entry point (`uvicorn main:app`)
db/schema.sql           full database for a fresh install
db/migrations/          numbered changes for an existing database
```

The JavaScript files are plain scripts that share one global scope (buttons call functions by
name), so there is no build step. Opening `index.html` directly runs the browser-only demo.

## Set up (once)

1. Create a free project at supabase.com.
2. Supabase > SQL Editor: paste `db/schema.sql` and run it.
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

Run each file in `db/migrations/` once, in order, in Supabase > SQL Editor, **before** merging
the pull request that needs it. Each one is safe to run on live data.

- `001_branches.sql`: branches, branch codes, and which logins work at which branch.
- `002_payment_branch.sql`: branch where each payment was made, and a receipt counter per branch (THR-1001...).
- `003_transfers.sql`: student branch transfers, and the branch each payment counts towards.

## Hosting on Vercel

Vercel serves `index.html` and `assets/` as static files, and `vercel.json` sends `/api` to the FastAPI backend (through `api/index.py`). Old links to `/fee-manager.html` redirect to `/`.

- **Without the Supabase values** the screen runs as a browser-only demo with sample students (demo logins on the login page).
- **With them** the screen signs in through Supabase Auth and reads and saves everything through the API.

### Connect Supabase (once)

1. Do steps 1 to 3 of "Set up" above (create the project, run `db/schema.sql`, add your user and give it the `owner` role).
2. Vercel > your project > Settings > Environment Variables: add `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `DATABASE_URL` (values from `env.example`'s comments). Use the pooler connection string on port 6543.
   To add staff logins from the app's Settings tab, also add `SUPABASE_SERVICE_ROLE_KEY` (Supabase > Project Settings > API Keys, the secret `service_role` key). It stays on the server and is never sent to the browser.
3. Vercel > Deployments > Redeploy. The login page now asks for an email, and the demo hint is gone.

### Email receipts (optional)

After a payment the app offers Download PDF, Print and Email. Email needs a mailbox to send from. With Gmail:

1. Turn on 2-Step Verification for the Gmail account, then create an app password at Google Account > Security > App passwords.
2. Vercel > Settings > Environment Variables: add `SMTP_USER` (the Gmail address) and `SMTP_PASSWORD` (the 16-letter app password). `SMTP_HOST` and `SMTP_PORT` default to `smtp.gmail.com` and `465`.
3. Redeploy. Gmail allows about 500 emails a day.

Each student is shown with their latest enrollment. Courses typed on the Enroll page that don't exist yet are created when an owner or manager enrolls; staff can only pick existing courses.

## Code checks

```
pip install ruff
ruff check backend api main.py
```
