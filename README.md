# Institute fee manager API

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
| GET | /students | all (all-students report, filters, totals) |
| GET | /students/{id}/report | all (student-wise report) |
| GET | /reports/students.csv | all |
| POST | /students/{id}/deactivate, /reactivate | owner, manager |
| GET | /dashboard | owner, manager |

## Live demo on Vercel (no backend yet)

`vercel.json` and `.vercelignore` publish only `fee-manager.html` as a static site, so Vercel gives a free `*.vercel.app` link to share.
The demo saves data in each visitor's own browser (localStorage), so every visitor sees the same sample students and their changes stay on their device.

1. vercel.com > Add New > Project > import `instant-rep/institute-flow`.
2. Framework preset: Other. Leave build settings empty. Click Deploy.
3. Share the `https://<project-name>.vercel.app` link. Every push to `main` redeploys it.

Once the screen is connected to the API, remove the backend lines from `.vercelignore` and add the `env.example` values in Vercel > Settings > Environment Variables.
