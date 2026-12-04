-- Cancel a wrong payment, discounts and refunds: run this ONCE in Supabase > SQL Editor,
-- BEFORE merging the pull request. (Run 001 to 004 first.) Safe on live data.

begin;

-- A wrong payment is cancelled, never deleted: its receipt stays in the records, marked cancelled,
-- and stops counting towards the fee.
alter table payments add column if not exists cancelled_at  timestamptz;
alter table payments add column if not exists cancelled_by  uuid references profiles(id);
alter table payments add column if not exists cancel_reason text;

-- Discount given on the course fee. total_fee is what the student pays after the discount.
alter table enrollments add column if not exists discount        numeric(12,2) not null default 0 check (discount >= 0);
alter table enrollments add column if not exists discount_reason text;
-- When a student who left is settled (refunded, or their unpaid balance written off).
alter table enrollments add column if not exists settled_on date;

-- Money given back to a student who left.
create table if not exists refunds (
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
create index if not exists refunds_enrollment_idx on refunds (enrollment_id);
alter table refunds enable row level security;
revoke all on refunds from anon, authenticated;

-- Totals leave out cancelled payments, and a settled enrollment owes nothing.
create or replace view vw_term_status with (security_invoker = true) as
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

create or replace view vw_enrollment_summary with (security_invoker = true) as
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

commit;

select (select count(*) from refunds) as refunds, (select count(*) from payments where cancelled_at is not null) as cancelled_payments;
