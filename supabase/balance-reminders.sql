-- Additive migration for automated booking balance reminders.
-- Run this file when upgrading an existing project; do not rerun schema.sql.

alter table public.businesses
  add column if not exists bachs_sandbox_account_id text,
  add column if not exists bachs_live_account_id text,
  add column if not exists paystack_subaccount_code text;

alter table public.appointments
  add column if not exists balance_reminder_claimed_at timestamptz,
  add column if not exists balance_reminder_sent_at timestamptz,
  add column if not exists payment_reference text,
  add column if not exists balance_payment_reference text,
  add column if not exists bachs_charge_id text,
  add column if not exists balance_bachs_charge_id text;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'paystack_reference'
  ) then
    execute 'update public.appointments
      set payment_reference = paystack_reference
      where payment_reference is null and paystack_reference is not null';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'appointments'
      and column_name = 'balance_paystack_reference'
  ) then
    execute 'update public.appointments
      set balance_payment_reference = balance_paystack_reference
      where balance_payment_reference is null and balance_paystack_reference is not null';
  end if;
end;
$$;

create or replace function public.prevent_owner_payment_record_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      if new.payment_status <> 'unpaid'
        or coalesce(new.deposit_paid_kobo, 0) <> 0
        or new.payment_method is not null
        or new.payment_reference is not null
        or new.bachs_charge_id is not null
        or coalesce(new.balance_paid_kobo, 0) <> 0
        or new.balance_payment_status <> 'unpaid'
        or new.balance_payment_method is not null
        or new.balance_payment_reference is not null
        or new.balance_bachs_charge_id is not null
        or new.balance_payment_url is not null
        or new.balance_paid_at is not null
        or new.balance_reminder_claimed_at is not null
        or new.balance_reminder_sent_at is not null then
        raise exception 'Payment records must be updated through verified payment actions';
      end if;
    elsif new.payment_status is distinct from old.payment_status
      or new.deposit_paid_kobo is distinct from old.deposit_paid_kobo
      or new.payment_method is distinct from old.payment_method
      or new.payment_reference is distinct from old.payment_reference
      or new.bachs_charge_id is distinct from old.bachs_charge_id
      or new.balance_paid_kobo is distinct from old.balance_paid_kobo
      or new.balance_payment_status is distinct from old.balance_payment_status
      or new.balance_payment_method is distinct from old.balance_payment_method
      or new.balance_payment_reference is distinct from old.balance_payment_reference
      or new.balance_bachs_charge_id is distinct from old.balance_bachs_charge_id
      or new.balance_payment_url is distinct from old.balance_payment_url
      or new.balance_paid_at is distinct from old.balance_paid_at
      or new.balance_reminder_claimed_at is distinct from old.balance_reminder_claimed_at
      or new.balance_reminder_sent_at is distinct from old.balance_reminder_sent_at then
      raise exception 'Payment records must be updated through verified payment actions';
    end if;
  end if;

  return new;
end;
$$;

drop function if exists public.claim_due_booking_balance_reminders(integer);
drop function if exists public.claim_due_booking_balance_reminders(integer, text);

create or replace function public.claim_due_booking_balance_reminders(
  p_limit integer default 50
)
returns table (
  booking_id text,
  client_email text,
  client_name text,
  business_name text,
  slug text,
  appointment_date date,
  appointment_time text,
  balance_due_kobo bigint,
  reference text,
  payment_url text,
  paystack_subaccount_code text,
  platform_fee_percent numeric,
  fee_bearer text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return query
  with candidates as (
    select a.id
    from public.appointments a
    join public.businesses b on b.business_id = a.business_id
    cross join lateral (
      select case
        when a.appointment_time ~ '^(0[1-9]|1[0-2]):[0-5][0-9] (AM|PM)$'
          then (
            (a.appointment_date + to_timestamp(a.appointment_time, 'HH12:MI AM')::time)
            at time zone 'Africa/Lagos'
          )
        else null
      end as starts_at
    ) appointment
    where a.payment_status = 'paid'
      and a.balance_payment_status in ('unpaid', 'pending')
      and a.balance_reminder_sent_at is null
      and (
        a.balance_reminder_claimed_at is null
        or a.balance_reminder_claimed_at < now() - interval '20 minutes'
      )
      and a.client_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
      and a.appointment_time ~ '^(0[1-9]|1[0-2]):[0-5][0-9] (AM|PM)$'
      and a.status not in ('Archived', 'Rejected')
      and a.appointment_date between
        (now() at time zone 'Africa/Lagos')::date
        and (now() at time zone 'Africa/Lagos')::date + 1
      and appointment.starts_at > now()
      and appointment.starts_at <= now() + interval '24 hours'
      and (a.amount::bigint * 100 - a.deposit_paid_kobo - a.balance_paid_kobo)
        between 1 and 2147483647
      and nullif(trim(coalesce(b.paystack_subaccount_code, '')), '') is not null
      and b.platform_fee_percent between 0 and 100
      and b.fee_bearer in ('account', 'subaccount')
    order by appointment.starts_at
    limit greatest(1, least(coalesce(p_limit, 50), 100))
    for update of a skip locked
  ),
  claimed as (
    update public.appointments a
    set balance_payment_status = 'pending',
        balance_payment_reference = case
          when a.balance_payment_status = 'pending'
            and a.balance_payment_reference is not null
            then a.balance_payment_reference
          else 'booka_balance_' || gen_random_uuid()::text
        end,
        balance_payment_url = case
          when a.balance_payment_status = 'pending'
            and a.balance_payment_reference is not null
            then a.balance_payment_url
          else null
        end,
        balance_reminder_claimed_at = now()
    from candidates c
    where a.id = c.id
    returning a.*
  )
  select
    claimed.id,
    claimed.client_email,
    claimed.client_name,
    b.business_name,
    b.slug,
    claimed.appointment_date,
    claimed.appointment_time,
    claimed.amount::bigint * 100 - claimed.deposit_paid_kobo - claimed.balance_paid_kobo,
    claimed.balance_payment_reference,
    claimed.balance_payment_url,
    b.paystack_subaccount_code,
    b.platform_fee_percent,
    b.fee_bearer
  from claimed
  join public.businesses b on b.business_id = claimed.business_id;
end;
$$;

create or replace function public.complete_booking_balance_reminder(
  p_booking_id text,
  p_reference text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  update public.appointments
  set balance_reminder_sent_at = now(),
      balance_reminder_claimed_at = null
  where id = p_booking_id
    and balance_payment_reference = p_reference
    and balance_payment_status = 'pending'
    and balance_reminder_claimed_at is not null
    and balance_reminder_sent_at is null;

  get diagnostics updated_count = row_count;
  return updated_count = 1;
end;
$$;

create or replace function public.release_booking_balance_reminder_claim(
  p_booking_id text,
  p_reference text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  update public.appointments
  set balance_reminder_claimed_at = null,
      balance_payment_status = case
        when balance_payment_url is null then 'unpaid'
        else 'pending'
      end,
      balance_payment_reference = case
        when balance_payment_url is null then null
        else balance_payment_reference
      end
  where id = p_booking_id
    and balance_payment_reference = p_reference
    and balance_payment_status = 'pending'
    and balance_reminder_sent_at is null;

  get diagnostics updated_count = row_count;
  return updated_count = 1;
end;
$$;

revoke all on function public.claim_due_booking_balance_reminders(integer)
  from public, anon, authenticated;
grant execute on function public.claim_due_booking_balance_reminders(integer)
  to service_role;
revoke all on function public.complete_booking_balance_reminder(text, text)
  from public, anon, authenticated;
grant execute on function public.complete_booking_balance_reminder(text, text)
  to service_role;
revoke all on function public.release_booking_balance_reminder_claim(text, text)
  from public, anon, authenticated;
grant execute on function public.release_booking_balance_reminder_claim(text, text)
  to service_role;
