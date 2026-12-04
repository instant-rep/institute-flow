-- Trainers and batches: run this ONCE in Supabase > SQL Editor, BEFORE merging the pull request.
-- (Run 001 to 003 first.) Safe on live data; the current app keeps working.

begin;

-- People who teach. Not logins: just a name and contact details.
create table if not exists trainers (
  id         bigint generated always as identity primary key,
  name       text not null,
  phone      text,
  email      text,
  skills     text,                       -- what they teach, free text
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- A group of students of one course at one branch, with a timing and a trainer.
create table if not exists batches (
  id         bigint generated always as identity primary key,
  name       text not null,
  branch_id  bigint not null references branches(id),
  course_id  bigint not null references courses(id),
  trainer_id bigint references trainers(id),
  timing     text,                       -- e.g. "Mon to Fri, 7 to 9 AM"
  start_date date,
  seats      int check (seats is null or seats > 0),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists batches_branch_name_idx on batches (branch_id, lower(name));
create index if not exists batches_branch_idx on batches (branch_id);

-- The batch a student's course enrollment is in (optional).
alter table enrollments add column if not exists batch_id bigint references batches(id);
create index if not exists enrollments_batch_idx on enrollments (batch_id);

alter table trainers enable row level security;
alter table batches  enable row level security;
revoke all on trainers, batches from anon, authenticated;

commit;

select (select count(*) from trainers) as trainers, (select count(*) from batches) as batches;
