-- Step 1 of branches: run this ONCE in Supabase > SQL Editor, BEFORE merging the pull request.
-- Safe to run on the live database: it only adds tables and columns, and puts every
-- existing student and every manager/staff login into one default branch (Thoraipakkam).
-- The current app keeps working after it runs, so there is no downtime.

begin;

create table if not exists branches (
  id         bigint generated always as identity primary key,
  name       text not null unique,
  code       text not null unique check (code ~ '^[A-Z]{2,5}$'),  -- used in receipt numbers later, e.g. THR-1001
  address    text,
  phone      text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- Which branches a manager or staff login works at. Rows are never deleted once in use:
-- when someone stops managing a branch, to_date is filled in, so reports can credit
-- each manager only for the time they ran it. Owners need no rows; they see everything.
create table if not exists user_branches (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references profiles(id) on delete cascade,
  branch_id bigint not null references branches(id),
  from_date date not null default current_date,
  to_date   date,
  check (to_date is null or to_date >= from_date)
);
create index if not exists user_branches_user_idx on user_branches (user_id);
create index if not exists user_branches_branch_idx on user_branches (branch_id);
-- One open assignment per person per branch.
create unique index if not exists user_branches_open_idx on user_branches (user_id, branch_id) where to_date is null;

insert into branches (name, code, address, phone)
values ('Thoraipakkam', 'THR',
        'First floor, Neela Arcade, No. 7, 200 Feet Radial Rd, Thoraipakkam, Chennai, Tamil Nadu 600097', null)
on conflict (name) do nothing;

alter table students add column if not exists branch_id bigint references branches(id);
update students set branch_id = (select id from branches where code = 'THR') where branch_id is null;
alter table students alter column branch_id set not null;
-- Until the new app is live, students added by the current app go to the default branch.
do $$ begin
  execute format('alter table students alter column branch_id set default %s',
                 (select id from branches where code = 'THR'));
end $$;
create index if not exists students_branch_idx on students (branch_id);

-- Existing managers and staff work at the default branch, from the first student's joining date.
insert into user_branches (user_id, branch_id, from_date)
select p.id, b.id, least(current_date, coalesce((select min(joined_on) from students), current_date))
from profiles p cross join branches b
where b.code = 'THR' and p.role in ('manager', 'staff')
  and not exists (select 1 from user_branches ub where ub.user_id = p.id and ub.to_date is null);

-- Add branch_id to the summary view (new column goes last, so the view can be replaced in place).
create or replace view vw_enrollment_summary with (security_invoker = true) as
select e.id as enrollment_id,
       s.id as student_id,
       s.name, s.phone,
       s.status as student_status,
       c.name as course,
       e.status as enrollment_status,
       e.total_fee,
       coalesce(sum(p.amount), 0) as paid,
       e.total_fee - coalesce(sum(p.amount), 0) as balance,
       (select min(v.due_date) from vw_term_status v
         where v.enrollment_id = e.id
           and v.status in ('Overdue', 'Partial', 'Due', 'Upcoming')) as next_due,
       s.branch_id
from enrollments e
join students s on s.id = e.student_id
join courses c  on c.id = e.course_id
left join payments p on p.enrollment_id = e.id
group by e.id, s.id, c.id;

-- Same lock-down as the other tables: only the app's backend can read or write.
alter table branches      enable row level security;
alter table user_branches enable row level security;
revoke all on branches, user_branches from anon, authenticated;

commit;

-- Check: every student has a branch, and managers/staff are linked.
select b.code, b.name,
       (select count(*) from students s where s.branch_id = b.id) as students,
       (select count(*) from user_branches ub where ub.branch_id = b.id and ub.to_date is null) as logins
from branches b order by b.id;
