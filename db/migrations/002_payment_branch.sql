-- Step 2 of branches: run this ONCE in Supabase > SQL Editor, BEFORE merging the pull request.
-- (Run 001_branches.sql first if you haven't.) Safe on live data; the current app keeps working.

begin;

-- Each branch numbers its own receipts: THR-1001, THR-1002, VEL-1001 ...
alter table branches add column if not exists next_receipt int not null default 1001;

-- Where the money was paid. Revenue still counts to the student's branch;
-- this records which branch's counter took it.
alter table payments add column if not exists paid_at_branch_id bigint references branches(id);
update payments p set paid_at_branch_id = s.branch_id
from enrollments e join students s on s.id = e.student_id
where e.id = p.enrollment_id and p.paid_at_branch_id is null;
create index if not exists payments_paid_at_idx on payments (paid_at_branch_id);

commit;

-- Check: payments per branch where they were paid.
select b.code, b.next_receipt, count(p.id) as payments
from branches b left join payments p on p.paid_at_branch_id = b.id
group by b.id order by b.id;
