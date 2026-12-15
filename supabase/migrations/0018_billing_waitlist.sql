-- LLM Atlas — waitlist for paid plans before prices are confirmed.
--
-- While `pricesConfirmed` is false in lib/billing/plans.ts, the pricing page
-- offers "Join the waitlist" and promises an email at launch. This table is
-- where that promise is kept: one row per email, holding the plan, interval
-- and currency they last asked about.
--
-- Access: none from clients. RLS is on with no policies, so only the server
-- (service role, POST /api/v1/billing/waitlist) reads or writes it. Email
-- addresses are personal data and never readable through the anon key.
--
-- Reverse with 0018_billing_waitlist_down.sql.

create table if not exists billing_waitlist (
  id                uuid primary key default gen_random_uuid(),
  -- Stored lowercased by the server so one person is one row.
  email             text not null unique check (char_length(email) between 3 and 254),
  plan_id           text not null,
  billing_interval  text not null default 'month' check (billing_interval in ('month', 'year')),
  currency          text not null default 'USD' check (currency in ('INR', 'USD')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- Set when the launch email has gone out, so a resend skips them.
  notified_at       timestamptz
);

alter table billing_waitlist enable row level security;

-- Reuses touch_updated_at() from 0001_init.sql.
drop trigger if exists billing_waitlist_touch on billing_waitlist;
create trigger billing_waitlist_touch before update on billing_waitlist
  for each row execute function touch_updated_at();
