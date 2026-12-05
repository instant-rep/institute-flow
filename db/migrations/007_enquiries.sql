-- Walk-in and phone enquiries with follow-ups: run this ONCE in Supabase > SQL Editor,
-- BEFORE merging the pull request. (Run 001 to 006 first.) Safe on live data.

begin;

-- Someone who asked about a course but hasn't joined yet.
create table if not exists enquiries (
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
create index if not exists enquiries_branch_idx on enquiries (branch_id);
create index if not exists enquiries_follow_idx on enquiries (next_follow_up) where status in ('New', 'Follow-up');

-- Each call or visit: what was said, and the next follow-up date set then.
create table if not exists enquiry_notes (
  id             bigint generated always as identity primary key,
  enquiry_id     bigint not null references enquiries(id) on delete cascade,
  note           text not null,
  next_follow_up date,
  created_by     uuid references profiles(id),
  created_at     timestamptz not null default now()
);
create index if not exists enquiry_notes_enquiry_idx on enquiry_notes (enquiry_id);

alter table enquiries     enable row level security;
alter table enquiry_notes enable row level security;
revoke all on enquiries, enquiry_notes from anon, authenticated;

commit;

select (select count(*) from enquiries) as enquiries;
