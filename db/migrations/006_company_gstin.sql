-- Company details and GSTIN in Settings: run this ONCE in Supabase > SQL Editor,
-- BEFORE merging the pull request. (Run 001 to 005 first.) Safe on live data.

begin;

-- One row with the company name, address and default GSTIN printed on receipts and reports.
-- The owner changes them in Settings > Company.
create table if not exists company_settings (
  id         int primary key default 1 check (id = 1),
  name       text not null default 'SEEYAM',
  tagline    text not null default 'IT training, certification and placement',
  address    text not null default 'First floor, Neela Arcade, No. 7, 200 Feet Radial Rd, Thoraipakkam, Chennai, Tamil Nadu 600097',
  gstin      text not null default '19AARFT5704B1Z2',
  updated_at timestamptz not null default now(),
  updated_by uuid references profiles(id)
);
insert into company_settings (id) values (1) on conflict (id) do nothing;
alter table company_settings enable row level security;
revoke all on company_settings from anon, authenticated;

-- A branch can have its own GSTIN. Empty means the company GSTIN is used.
alter table branches add column if not exists gstin text;

-- The GSTIN printed on a receipt is saved with it when the payment is recorded,
-- so changing a GSTIN later never changes old receipts.
alter table payments add column if not exists gstin text;
update payments set gstin = (select gstin from company_settings where id = 1) where gstin is null;

commit;
