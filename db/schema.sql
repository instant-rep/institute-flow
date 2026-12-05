-- Institute fee manager: run this once in Supabase > SQL Editor.

create sequence if not exists receipt_seq start 1001;

-- Staff accounts. Login itself lives in Supabase Auth; this table holds the role.
create table profiles (
  id        uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role      text not null check (role in ('owner', 'manager', 'staff')),
  active    boolean not null default true
);

-- Branches of the institute. The code is used in receipt numbers (e.g. THR-1001).
-- Company name, address and default GSTIN for receipts and reports (one row; owner edits in Settings).
create table company_settings (
  id         int primary key default 1 check (id = 1),
  name       text not null default 'SEEYAM',
  tagline    text not null default 'IT training, certification and placement',
  address    text not null default 'First floor, Neela Arcade, No. 7, 200 Feet Radial Rd, Thoraipakkam, Chennai, Tamil Nadu 600097',
  gstin      text not null default '19AARFT5704B1Z2',
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles(id)
);
insert into company_settings (id) values (1);

create table branches (
  id         bigint generated always as identity primary key,
  name       text not null unique,
  code       text not null unique check (code ~ '^[A-Z]{2,5}$'),
  address    text,
  phone      text,
  gstin      text,  -- empty: the company GSTIN is used
  active     boolean not null default true,
  next_receipt int not null default 1001,  -- this branch's next receipt number
  created_at timestamptz not null default now()
);

-- Which branches a manager or staff login works at, with dates so reports can credit
-- each manager for the time they ran a branch. Owners need no rows; they see everything.
create table user_branches (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references profiles(id) on delete cascade,
  branch_id bigint not null references branches(id),
  from_date date not null default current_date,
  to_date   date,
  check (to_date is null or to_date >= from_date)
);
create index user_branches_user_idx on user_branches (user_id);
create index user_branches_branch_idx on user_branches (branch_id);
create unique index user_branches_open_idx on user_branches (user_id, branch_id) where to_date is null;

create table courses (
  id          bigint generated always as identity primary key,
  name        text not null unique,
  default_fee numeric(12,2),
  active      boolean not null default true
);

create table students (
  id             bigint generated always as identity primary key,
  name           text not null,
  phone          text,
  email          text,
  guardian_name  text,
  branch_id      bigint not null references branches(id),
  joined_on      date not null default current_date,
  status         text not null default 'Active' check (status in ('Active', 'Left')),
  left_on        date,
  left_reason    text,
  deactivated_by uuid references profiles(id),
  created_by     uuid references profiles(id),
  created_at     timestamptz not null default now()
);

-- People who teach. Not logins: just a name and contact details.
create table trainers (
  id         bigint generated always as identity primary key,
  name       text not null,
  phone      text,
  email      text,
  skills     text,                       -- what they teach, free text
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- A group of students of one course at one branch, with a timing and a trainer.
create table batches (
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
create unique index batches_branch_name_idx on batches (branch_id, lower(name));
create index batches_branch_idx on batches (branch_id);

create table enrollments (
  id           bigint generated always as identity primary key,
  student_id   bigint not null references students(id),
  course_id    bigint not null references courses(id),
  total_fee    numeric(12,2) not null check (total_fee > 0),
  installments int not null check (installments between 1 and 24),
  start_date   date not null,
  status       text not null default 'Active' check (status in ('Active', 'Cancelled')),
  batch_id     bigint references batches(id),  -- the batch they attend (optional)
  discount     numeric(12,2) not null default 0 check (discount >= 0),  -- total_fee is after this
  discount_reason text,
  settled_on   date,                            -- student who left was refunded or written off
  created_at   timestamptz not null default now()
);

-- One row per term. Only a later discount trims unpaid terms; the status is worked out in a view.
create table fee_schedule (
  id            bigint generated always as identity primary key,
  enrollment_id bigint not null references enrollments(id) on delete cascade,
  term_no       int not null,
  due_date      date not null,
  amount        numeric(12,2) not null check (amount > 0),
  unique (enrollment_id, term_no)
);

-- Every payment is a new row. Rows are never updated or overwritten.
create table payments (
  id            bigint generated always as identity primary key,
  enrollment_id bigint not null references enrollments(id),
  amount        numeric(12,2) not null check (amount > 0),
  paid_date     date not null,
  mode          text not null check (mode in ('UPI', 'Cash', 'Card', 'Bank transfer')),
  receipt_no    text not null unique default ('R-' || nextval('receipt_seq')::text),  -- the app sets CODE-1001
  received_by   uuid references profiles(id),
  paid_at_branch_id bigint references branches(id),  -- branch where it was paid
  branch_id     bigint references branches(id),  -- branch it counts towards (student's branch on that date)
  cancelled_at  timestamptz,                     -- a wrong payment is cancelled, never deleted
  cancelled_by  uuid references profiles(id),
  cancel_reason text,
  gstin         text,                            -- GSTIN printed on this receipt, saved when it was issued
  created_at    timestamptz not null default now()
);

create index on enrollments (student_id);
create index enrollments_batch_idx on enrollments (batch_id);
create index on fee_schedule (enrollment_id);
create index on payments (enrollment_id);
create index on payments (paid_date);
create index payments_paid_at_idx on payments (paid_at_branch_id);
create index payments_branch_idx on payments (branch_id);

-- Every branch move of a student, never edited or deleted.
create table student_transfers (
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
create index student_transfers_student_idx on student_transfers (student_id);

-- Money given back to a student who left.
create table refunds (
  id            bigint generated always as identity primary key,
  enrollment_id bigint not null references enrollments(id),
  amount        numeric(12,2) not null check (amount > 0),
  refund_date   date not null,
  mode          text not null check (mode in ('UPI', 'Cash', 'Card', 'Bank transfer')),
  reason        text,
  branch_id     bigint references branches(id),  -- the student's branch on that date
  refunded_by   uuid references profiles(id),
  created_at    timestamptz not null default now()
);
create index refunds_enrollment_idx on refunds (enrollment_id);

-- Someone who asked about a course but hasn't joined yet.
create table enquiries (
  id             bigint generated always as identity primary key,
  name           text not null,
  phone          text not null,
  email          text,
  course_id      bigint references courses(id),          -- empty: not decided yet
  branch_id      bigint not null references branches(id),
  source         text not null default 'Walk-in',         -- Walk-in, Phone call, WhatsApp, ...
  status         text not null default 'New'
                 check (status in ('New', 'Follow-up', 'Joined', 'Not interested')),
  next_follow_up date,                                    -- when to call them next
  student_id     bigint references students(id),          -- set when they enroll
  created_by     uuid references profiles(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index enquiries_branch_idx on enquiries (branch_id);
create index enquiries_follow_idx on enquiries (next_follow_up) where status in ('New', 'Follow-up');

-- Each call or visit: what was said, and the next follow-up date set then.
create table enquiry_notes (
  id             bigint generated always as identity primary key,
  enquiry_id     bigint not null references enquiries(id) on delete cascade,
  note           text not null,
  next_follow_up date,
  created_by     uuid references profiles(id),
  created_at     timestamptz not null default now()
);
create index enquiry_notes_enquiry_idx on enquiry_notes (enquiry_id);
create index on students (status);
create index students_branch_idx on students (branch_id);

-- Term status: Paid, Partial, Due (within 15 days), Overdue, Upcoming, Cancelled.
-- A payment is applied to the earliest unpaid term first.
create view vw_term_status with (security_invoker = true) as
with t as (
  select fs.id, fs.enrollment_id, fs.term_no, fs.due_date, fs.amount,
         sum(fs.amount) over (partition by fs.enrollment_id order by fs.term_no) as cum_due,
         coalesce((select sum(p.amount) from payments p
                   where p.enrollment_id = fs.enrollment_id and p.cancelled_at is null), 0) as paid_total,
         e.status as enrollment_status
  from fee_schedule fs
  join enrollments e on e.id = fs.enrollment_id
)
select id, enrollment_id, term_no, due_date, amount,
       greatest(0, least(amount, cum_due - paid_total)) as remaining,
       case
         when paid_total >= cum_due                 then 'Paid'
         when enrollment_status = 'Cancelled'       then 'Cancelled'
         when due_date < current_date               then 'Overdue'
         when paid_total > cum_due - amount         then 'Partial'
         when due_date <= current_date + 15         then 'Due'
         else 'Upcoming'
       end as status
from t;

-- One row per enrollment: fee, paid, balance, next due date.
create view vw_enrollment_summary with (security_invoker = true) as
select e.id as enrollment_id,
       s.id as student_id,
       s.name, s.phone,
       s.status as student_status,
       c.name as course,
       e.status as enrollment_status,
       e.total_fee,
       coalesce(sum(p.amount), 0) as paid,
       case when e.settled_on is not null then 0 else e.total_fee - coalesce(sum(p.amount), 0) end as balance,
       (select min(v.due_date) from vw_term_status v
         where v.enrollment_id = e.id
           and v.status in ('Overdue', 'Partial', 'Due', 'Upcoming')) as next_due,
       s.branch_id
from enrollments e
join students s on s.id = e.student_id
join courses c  on c.id = e.course_id
left join payments p on p.enrollment_id = e.id and p.cancelled_at is null
group by e.id, s.id, c.id;

-- Security: nobody can read or write through the public Supabase API.
-- Only this app's backend (which connects with the database password) can.
alter table profiles     enable row level security;
alter table courses      enable row level security;
alter table students     enable row level security;
alter table enrollments  enable row level security;
alter table fee_schedule enable row level security;
alter table payments     enable row level security;
alter table branches     enable row level security;
alter table user_branches enable row level security;
alter table student_transfers enable row level security;
alter table trainers     enable row level security;
alter table batches      enable row level security;
alter table refunds      enable row level security;
alter table company_settings enable row level security;
alter table enquiries    enable row level security;
alter table enquiry_notes enable row level security;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

insert into branches (name, code, address) values
  ('Thoraipakkam', 'THR', 'First floor, Neela Arcade, No. 7, 200 Feet Radial Rd, Thoraipakkam, Chennai, Tamil Nadu 600097');

insert into courses (name, default_fee) values
  ('Full Stack Development', 60000),
  ('Data Analytics', 45000),
  ('Digital Marketing', 30000);

-- After this: Supabase > Authentication > Users > Add user (email + password).
-- Then give that user a role (copy the user's UUID):
--   insert into profiles (id, full_name, role)
--   values ('PASTE-USER-UUID', 'Your name', 'owner');
-- Add more branches, and link manager and staff logins to them, from the app's Settings tab.
