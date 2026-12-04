-- Step 3 of branches: run this ONCE in Supabase > SQL Editor, BEFORE merging the pull request.
-- (Run 001 and 002 first.) Safe on live data; the current app keeps working.

begin;

-- Every branch move of a student, never edited or deleted.
create table if not exists student_transfers (
  id             bigint generated always as identity primary key,
  student_id     bigint not null references students(id),
  from_branch_id bigint not null references branches(id),
  to_branch_id   bigint not null references branches(id),
  moved_on       date not null,
  reason         text,
  moved_by       uuid references profiles(id),
  created_at     timestamptz not null default now(),
  check (from_branch_id <> to_branch_id)
);
create index if not exists student_transfers_student_idx on student_transfers (student_id);

-- The branch each payment counts towards: the student's branch on the payment date.
-- Payments made before a transfer stay with the old branch.
alter table payments add column if not exists branch_id bigint references branches(id);
update payments p set branch_id = s.branch_id
from enrollments e join students s on s.id = e.student_id
where e.id = p.enrollment_id and p.branch_id is null;
create index if not exists payments_branch_idx on payments (branch_id);

alter table student_transfers enable row level security;
revoke all on student_transfers from anon, authenticated;

commit;

select count(*) as payments_without_branch from payments where branch_id is null;
