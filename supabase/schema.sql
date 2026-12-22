-- =========================================================================
-- PLATFORM ADMINS & PAYSTACK SUBACCOUNTS (MISSION CONTROL)
-- =========================================================================

create table if not exists public.platform_admins (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  role text not null default 'superadmin',
  requires_2fa boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.platform_admins
  add column if not exists last_seen_at timestamptz,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists is_active boolean not null default true;

update public.platform_admins pa
set email = u.email
from auth.users u
where pa.id = u.id
  and u.email is not null
  and pa.email is distinct from u.email;

create or replace function public.admin_has_access(p_allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_admins pa
    where pa.id = auth.uid()
      and pa.is_active
      and pa.role = any(p_allowed_roles)
      and (not pa.requires_2fa or coalesce(auth.jwt()->>'aal', 'aal1') = 'aal2')
  )
$$;
revoke all on function public.admin_has_access(text[]) from public, anon;
grant execute on function public.admin_has_access(text[]) to authenticated;

alter table public.platform_admins enable row level security;

drop policy if exists "Admins can view their own record" on public.platform_admins;
create policy "Admins can view their own record"
  on public.platform_admins for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Admins can insert their own record" on public.platform_admins;

-- Add payment fee configuration to businesses
alter table public.businesses
  add column if not exists fee_share_percent numeric not null default 85.0,
  add column if not exists platform_fee_percent numeric not null default 15.0,
  add column if not exists fee_bearer text not null default 'subaccount',
  add column if not exists pricing_plan text not null default 'payg'
    check (pricing_plan in ('payg', 'monthly_subscription')),
  add column if not exists subscription_status text not null default 'inactive'
    check (subscription_status in ('inactive', 'pending', 'active', 'past_due', 'cancelled')),
  add column if not exists subscription_current_period_end timestamptz,
  add column if not exists subscription_reference text,
  add column if not exists subscription_started_at timestamptz;

alter table public.businesses
  drop constraint if exists businesses_pricing_plan_check;

alter table public.businesses
  alter column pricing_plan drop default;

update public.businesses
set pricing_plan = 'monthly_subscription'
where lower(btrim(pricing_plan)) in ('subscription', 'monthly subscription')
  and pricing_plan is distinct from 'monthly_subscription';

alter table public.businesses
  add constraint businesses_pricing_plan_check
  check (pricing_plan in ('payg', 'monthly_subscription'));

create unique index if not exists businesses_subscription_reference_uidx
  on public.businesses (subscription_reference)
  where subscription_reference is not null;

update public.businesses
set fee_share_percent = 85.0,
    platform_fee_percent = 15.0,
    updated_at = now()
where fee_share_percent = 97.0
  and platform_fee_percent = 3.0;

update public.businesses
set fee_bearer = 'subaccount'
where fee_bearer is distinct from 'subaccount';

alter table public.businesses
  drop constraint if exists businesses_fee_bearer_check;
alter table public.businesses
  add constraint businesses_fee_bearer_check check (fee_bearer = 'subaccount');

create table if not exists public.businesses (

  business_id text primary key,
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  slug text not null unique,
  business_name text not null,
  owner_name text not null,
  email text not null,
  phone text not null default '',
  location text not null default '',
  logo_url text,
  timezone text not null default 'West Africa Time (GMT+1)',
  currency text not null default 'NGN (₦) — Nigerian Naira',
  auto_confirm boolean not null default true,
  email_alerts boolean not null default true,
  sms_alerts boolean not null default true,
  cancellation_window text not null default '24 hours before appointment',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.businesses
  add column if not exists bachs_sandbox_account_id text,
  add column if not exists bachs_live_account_id text;

alter table public.businesses
  add column if not exists paystack_subaccount_code text,
  add column if not exists settlement_bank text,
  add column if not exists bank_code text,
  add column if not exists account_number text,
  add column if not exists account_name text;
create unique index if not exists businesses_paystack_subaccount_uidx
  on public.businesses (paystack_subaccount_code)
  where paystack_subaccount_code is not null;

create unique index if not exists businesses_bachs_sandbox_account_uidx
  on public.businesses (bachs_sandbox_account_id)
  where bachs_sandbox_account_id is not null;
create unique index if not exists businesses_bachs_live_account_uidx
  on public.businesses (bachs_live_account_id)
  where bachs_live_account_id is not null;

update auth.users
set raw_user_meta_data = raw_user_meta_data - 'logo_url'
where raw_user_meta_data->>'logo_url' like 'data:image/%';

create table if not exists public.signup_confirmation_links (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  sent_at timestamptz not null
);

alter table public.signup_confirmation_links enable row level security;
revoke all on public.signup_confirmation_links from public, anon, authenticated;
grant select on public.signup_confirmation_links to service_role;

create table if not exists public.services (
  id text not null,
  business_id text not null references public.businesses(business_id) on delete cascade,
  name text not null,
  detail text not null default '',
  category text not null check (category in ('barbing', 'spa', 'hair', 'general')),
  duration_minutes integer not null check (duration_minutes > 0),
  price integer not null check (price >= 0),
  color text not null default 'bg-[#f0ded4]',
  icon_color text not null default 'text-[#9e503b]',
  created_at timestamptz not null default now(),
  primary key (business_id, id)
);

alter table public.services
  add column if not exists is_active boolean not null default false;

alter table public.services
  alter column is_active set default false;

drop trigger if exists enforce_service_category_allowlist on public.services;

alter table public.services
  drop constraint if exists services_are_categories_only;

update public.services
set price = 0;

alter table public.services
  add constraint services_are_categories_only check (price = 0);

create table if not exists public.service_addons (
  id text not null,
  business_id text not null,
  service_id text not null,
  name text not null,
  price integer not null check (price >= 0),
  duration_minutes integer not null default 0 check (duration_minutes >= 0),
  available_time_slots text[] not null default array[
    '09:00', '10:15', '11:30', '13:00', '14:30', '15:45', '17:00', '18:15', '19:30'
  ]::text[],
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (business_id, service_id, id),
  foreign key (business_id, service_id)
    references public.services (business_id, id) on delete cascade
);

alter table public.service_addons
  add column if not exists available_time_slots text[] not null default array[
    '09:00', '10:15', '11:30', '13:00', '14:30', '15:45', '17:00', '18:15', '19:30'
  ]::text[];

create table if not exists public.appointments (
  id text primary key,
  business_id text not null references public.businesses(business_id) on delete cascade,
  client_name text not null,
  client_email text not null default '',
  client_phone text not null,
  client_notes text not null default '',
  service_id text not null,
  service_name text not null,
  appointment_time text not null,
  appointment_date date not null,
  amount integer not null check (amount >= 0),
  selected_addons jsonb not null default '[]'::jsonb,
  status text not null check (status in ('Half Paid', 'Fully Paid', 'Paid', 'Confirmed', 'Pending', 'Archived', 'Rejected', 'Cancelled')),
  created_at timestamptz not null default now()
);

alter table public.appointments
  drop constraint if exists appointments_status_check;
alter table public.appointments
  add constraint appointments_status_check
  check (status in ('Half Paid', 'Fully Paid', 'Paid', 'Confirmed', 'Pending', 'Archived', 'Rejected', 'Cancelled'));

create table if not exists public.clients (
  id text primary key,
  business_id text not null references public.businesses(business_id) on delete cascade,
  name text not null,
  email text not null default '',
  phone text not null,
  total_bookings integer not null default 0,
  total_spent integer not null default 0,
  last_visit date,
  status text not null default 'New' check (status in ('VIP', 'Regular', 'New')),
  unique (business_id, phone)
);

create table if not exists public.notifications (
  id text primary key,
  business_id text not null references public.businesses(business_id) on delete cascade,
  title text not null,
  message text not null,
  created_at timestamptz not null default now(),
  type text not null check (type in ('booking', 'payment', 'alert')),
  read boolean not null default false
);

create index if not exists appointments_business_date_idx
  on public.appointments (business_id, appointment_date desc);
create index if not exists notifications_business_created_idx
  on public.notifications (business_id, created_at desc);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.businesses, public.services,
  public.service_addons, public.appointments, public.clients, public.notifications to authenticated;

alter table public.businesses enable row level security;
alter table public.services enable row level security;
alter table public.service_addons enable row level security;
alter table public.appointments enable row level security;
alter table public.clients enable row level security;
alter table public.notifications enable row level security;

drop policy if exists "Owners manage their business" on public.businesses;
create policy "Owners manage their business" on public.businesses
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "Owners manage their services" on public.services;
create policy "Owners manage their services" on public.services
  for all to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.business_id = services.business_id and b.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.businesses b
    where b.business_id = services.business_id and b.owner_id = (select auth.uid())
  ));

drop policy if exists "Owners manage their service add-ons" on public.service_addons;
create policy "Owners manage their service add-ons" on public.service_addons
  for all to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.business_id = service_addons.business_id and b.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.businesses b
    where b.business_id = service_addons.business_id and b.owner_id = (select auth.uid())
  ));

drop policy if exists "Owners manage their appointments" on public.appointments;
create policy "Owners manage their appointments" on public.appointments
  for all to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.business_id = appointments.business_id and b.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.businesses b
    where b.business_id = appointments.business_id and b.owner_id = (select auth.uid())
  ));

drop policy if exists "Owners manage their clients" on public.clients;
create policy "Owners manage their clients" on public.clients
  for all to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.business_id = clients.business_id and b.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.businesses b
    where b.business_id = clients.business_id and b.owner_id = (select auth.uid())
  ));

drop policy if exists "Owners manage their notifications" on public.notifications;
create policy "Owners manage their notifications" on public.notifications
  for all to authenticated
  using (exists (
    select 1 from public.businesses b
    where b.business_id = notifications.business_id and b.owner_id = (select auth.uid())
  ))
  with check (exists (
    select 1 from public.businesses b
    where b.business_id = notifications.business_id and b.owner_id = (select auth.uid())
  ));

create or replace function public.create_business_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  metadata jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  business_key text;
begin
  business_key := coalesce(nullif(metadata->>'business_id', ''), 'bk-' || substr(new.id::text, 1, 8));
  if coalesce(metadata->>'pricing_plan', '') not in ('payg', 'monthly_subscription') then
    raise exception 'Choose a valid pricing plan before creating a business account';
  end if;

  insert into public.businesses (
    business_id, owner_id, slug, business_name, owner_name, email, phone, location, logo_url, pricing_plan
  ) values (
    business_key,
    new.id,
    coalesce(nullif(metadata->>'business_slug', ''), 'studio-' || substr(new.id::text, 1, 8)),
    coalesce(nullif(metadata->>'business_name', ''), 'My Studio'),
    coalesce(nullif(metadata->>'owner_name', ''), 'Studio Owner'),
    coalesce(new.email, ''),
    coalesce(metadata->>'phone', ''),
    coalesce(metadata->>'address', ''),
    metadata->>'logo_url',
    metadata->>'pricing_plan'
  );

  insert into public.services (
    id, business_id, name, detail, category, duration_minutes, price, color, icon_color, is_active
  )
  select
    'srv-' || selected.ordinality::text,
    business_key,
    selected.name,
    selected.name || ' tailored for you',
    case selected.name
      when 'Barbing' then 'barbing'
      when 'Spa' then 'spa'
      when 'Hair dressing' then 'hair'
    end,
    case selected.name
      when 'Barbing' then 45
      when 'Spa' then 60
      when 'Hair dressing' then 90
    end,
    0,
    case selected.name
      when 'Barbing' then 'bg-[#eee7ff]'
      when 'Spa' then 'bg-[#ffe7df]'
      when 'Hair dressing' then 'bg-[#e7f2ea]'
    end,
    case selected.name
      when 'Barbing' then 'text-[#7253cb]'
      when 'Spa' then 'text-[#d46b4f]'
      when 'Hair dressing' then 'text-[#528361]'
    end,
    false
  from jsonb_array_elements_text(
    coalesce(nullif(metadata->'selected_services', 'null'::jsonb), '[]'::jsonb)
  ) with ordinality as selected(name, ordinality)
  where selected.name in ('Barbing', 'Spa', 'Hair dressing');

  return new;
end;
$$;

create or replace function public.prevent_owner_billing_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.role() = 'authenticated' and auth.uid() = old.owner_id and (
    new.pricing_plan is distinct from old.pricing_plan
    or new.subscription_status is distinct from old.subscription_status
    or new.subscription_current_period_end is distinct from old.subscription_current_period_end
    or new.subscription_reference is distinct from old.subscription_reference
    or new.subscription_started_at is distinct from old.subscription_started_at
  ) then
    raise exception 'Billing plan and subscription status can only be changed through Booka billing';
  end if;

  return new;
end;
$$;

drop trigger if exists prevent_owner_billing_changes on public.businesses;
create trigger prevent_owner_billing_changes
  before update of pricing_plan, subscription_status, subscription_current_period_end,
    subscription_reference, subscription_started_at
  on public.businesses
  for each row execute function public.prevent_owner_billing_changes();

create or replace function public.ensure_business_services(p_selected_services jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  business_key text;
  selected_service text;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to configure services' using errcode = '42501';
  end if;
  if jsonb_typeof(p_selected_services) is distinct from 'array' then
    raise exception 'Selected business services must be an array';
  end if;

  select b.business_id into business_key
  from public.businesses b
  where b.owner_id = auth.uid()
  for update;
  if not found then
    raise exception 'Business profile not found';
  end if;

  for selected_service in select jsonb_array_elements_text(p_selected_services)
  loop
    if selected_service not in ('Barbing', 'Spa', 'Hair dressing') then
      raise exception 'Unsupported business service: %', selected_service;
    end if;
  end loop;

  insert into public.services (
    id, business_id, name, detail, category, duration_minutes, price, color, icon_color, is_active
  )
  select
    'catalog-' || catalog.category,
    business_key,
    catalog.name,
    catalog.detail,
    catalog.category,
    catalog.duration_minutes,
    catalog.price,
    catalog.color,
    catalog.icon_color,
    false
  from (values
    ('Barbing', 'Sharp fades & clean cuts', 'barbing', 45, 0, 'bg-[#eee7ff]', 'text-[#7253cb]'),
    ('Spa', 'Slow down & feel good', 'spa', 60, 0, 'bg-[#ffe7df]', 'text-[#d46b4f]'),
    ('Hair dressing', 'Your look, your way', 'hair', 90, 0, 'bg-[#e7f2ea]', 'text-[#528361]')
  ) as catalog(name, detail, category, duration_minutes, price, color, icon_color)
  where catalog.name in (
    select jsonb_array_elements_text(p_selected_services)
  )
  on conflict (business_id, id) do nothing;
end;
$$;

revoke all on function public.ensure_business_services(jsonb) from public, anon;
grant execute on function public.ensure_business_services(jsonb) to authenticated;

alter table public.appointments
  add column if not exists payment_reference text,
  add column if not exists bachs_charge_id text,
  add column if not exists deposit_paid_kobo integer not null default 0,
  add column if not exists payment_method text,
  add column if not exists balance_paid_kobo integer not null default 0
    check (balance_paid_kobo >= 0),
  add column if not exists balance_payment_status text not null default 'unpaid'
    check (balance_payment_status in ('unpaid', 'pending', 'paid')),
  add column if not exists balance_payment_method text,
  add column if not exists balance_payment_reference text,
  add column if not exists balance_bachs_charge_id text,
  add column if not exists balance_payment_url text,
  add column if not exists balance_paid_at timestamptz,
  add column if not exists balance_reminder_claimed_at timestamptz,
  add column if not exists balance_reminder_sent_at timestamptz,
  add column if not exists selected_addons jsonb not null default '[]'::jsonb,
  add column if not exists confirmation_email_sent_at timestamptz,
  add column if not exists payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'paid'));

create table if not exists public.email_outbox (
  id bigint generated always as identity primary key,
  dedupe_key text not null unique,
  email_type text not null,
  recipient_email text not null,
  subject text not null,
  text_body text not null,
  html_body text not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'sent', 'failed')),
  attempt_count integer not null default 0,
  last_attempt_at timestamptz,
  sent_at timestamptz,
  error_message text,
  created_at timestamptz not null default now()
);

create index if not exists email_outbox_retry_idx
  on public.email_outbox (status, created_at);

alter table public.email_outbox enable row level security;
revoke all on public.email_outbox from public, anon, authenticated;
grant all on public.email_outbox to service_role;

create unique index if not exists appointments_payment_reference_uidx
  on public.appointments (payment_reference)
  where payment_reference is not null;

create unique index if not exists appointments_balance_payment_reference_uidx
  on public.appointments (balance_payment_reference)
  where balance_payment_reference is not null;

create unique index if not exists appointments_bachs_charge_id_uidx
  on public.appointments (bachs_charge_id)
  where bachs_charge_id is not null;
create unique index if not exists appointments_balance_bachs_charge_id_uidx
  on public.appointments (balance_bachs_charge_id)
  where balance_bachs_charge_id is not null;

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

drop trigger if exists appointments_protect_payment_records on public.appointments;
create trigger appointments_protect_payment_records
  before insert or update on public.appointments
  for each row execute function public.prevent_owner_payment_record_changes();

drop function if exists public.create_paid_public_booking(
  text, text, text, text, text, text, date, text, text, integer
);
drop function if exists public.create_paid_public_booking(
  text, text, text, text, text, text, date, text, text, integer, text[]
);
drop function if exists public.create_paid_public_booking(
  text, text, text, text, text, date, text, text, integer, jsonb
);
drop function if exists public.create_paid_public_booking(
  text, text, text, text, text, date, text, text, integer, numeric, jsonb
);
drop function if exists public.create_paid_public_booking(
  text, text, text, text, text, date, text, text, integer, numeric, jsonb, text
);

create or replace function public.create_paid_public_booking(
  p_slug text,
  p_client_name text,
  p_client_phone text,
  p_client_email text,
  p_client_notes text,
  p_appointment_date date,
  p_appointment_time text,
  p_payment_reference text,
  p_deposit_paid_kobo integer,
  p_deposit_percent numeric,
  p_bookable_items jsonb,
  p_payment_method text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  business_row public.businesses%rowtype;
  appointment_row public.appointments%rowtype;
  client_id text;
  item_count bigint := 0;
  item_snapshot jsonb := '[]'::jsonb;
  primary_category_id text;
  primary_item_name text;
  total_price integer;
  deposit_percent numeric;
  appointment_slot text;
  appointment_hour integer;
begin
  if length(trim(coalesce(p_client_name, ''))) < 2
    or length(trim(coalesce(p_client_name, ''))) > 120
    or length(trim(coalesce(p_client_phone, ''))) < 5
    or length(trim(coalesce(p_client_phone, ''))) > 40
    or length(trim(coalesce(p_client_email, ''))) > 254
    or length(trim(coalesce(p_client_notes, ''))) > 1000
    or p_appointment_date is null
    or p_appointment_date < current_date
    or p_appointment_date > current_date + 90
    or trim(coalesce(p_payment_reference, '')) = ''
    or length(p_payment_reference) > 100
    or p_deposit_paid_kobo is null
    or p_deposit_paid_kobo <= 0
    or p_deposit_percent is null
    or p_deposit_percent < 1
    or p_deposit_percent > 100
    or p_payment_method is null
    or p_payment_method !~ '^[a-zA-Z0-9_-]{1,40}$'
    or trim(coalesce(p_appointment_time, '')) !~ '^(0[1-9]|1[0-2]):[0-5][0-9] (AM|PM)$' then
    raise exception 'Please provide valid paid booking details';
  end if;

  appointment_hour := (substring(trim(p_appointment_time), 1, 2)::integer % 12)
    + case when right(trim(p_appointment_time), 2) = 'PM' then 12 else 0 end;
  appointment_slot := lpad(appointment_hour::text, 2, '0')
    || ':' || substring(trim(p_appointment_time), 4, 2);

  if coalesce(jsonb_typeof(p_bookable_items), 'null') <> 'array' then
    raise exception 'Please select bookable items';
  end if;
  if jsonb_array_length(p_bookable_items) < 1 then
    raise exception 'Please select at least one bookable item';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_bookable_items) as selection(item)
    where coalesce(jsonb_typeof(selection.item), 'null') <> 'object'
      or coalesce(length(selection.item->>'service_id'), 0) not between 1 and 120
      or coalesce(length(selection.item->>'addon_id'), 0) not between 1 and 120
  ) then
    raise exception 'Please select valid bookable items';
  end if;
  if jsonb_array_length(p_bookable_items) <> (
    select count(distinct (selection.item->>'service_id', selection.item->>'addon_id'))
    from jsonb_array_elements(p_bookable_items) as selection(item)
  ) then
    raise exception 'Please select each bookable item only once';
  end if;

  select * into appointment_row
  from public.appointments a
  where a.payment_reference = p_payment_reference;
  if found then
    return jsonb_build_object(
      'id', appointment_row.id,
      'created', false,
      'status', appointment_row.status,
      'client_name', appointment_row.client_name,
      'client_phone', appointment_row.client_phone,
      'client_email', appointment_row.client_email,
      'service_name', appointment_row.service_name,
      'appointment_date', appointment_row.appointment_date,
      'appointment_time', appointment_row.appointment_time,
      'amount', appointment_row.amount,
      'deposit_paid_kobo', appointment_row.deposit_paid_kobo,
      'payment_method', appointment_row.payment_method,
      'payment_status', appointment_row.payment_status,
      'balance_paid_kobo', appointment_row.balance_paid_kobo,
      'balance_payment_status', appointment_row.balance_payment_status,
      'balance_payment_method', appointment_row.balance_payment_method,
      'selected_addons', appointment_row.selected_addons
    );
  end if;

  select * into business_row
  from public.businesses b
  where b.slug = p_slug
    and b.lifecycle_status = 'active';
  if not found then
    raise exception 'Business not found';
  end if;
  if business_row.currency not like 'NGN%' then
    raise exception 'This business is not configured for NGN payments';
  end if;

  deposit_percent := p_deposit_percent;

  select
    coalesce(sum(a.price), 0),
    count(*),
    coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id,
      'name', a.name,
      'price', a.price,
      'duration_minutes', a.duration_minutes,
      'category_name', s.name
    ) order by selection.ordinality) filter (where selection.ordinality > 1), '[]'::jsonb),
    (array_agg(s.id order by selection.ordinality))[1],
    (array_agg(a.name order by selection.ordinality))[1]
  into total_price, item_count, item_snapshot, primary_category_id, primary_item_name
  from jsonb_array_elements(p_bookable_items) with ordinality as selection(item, ordinality)
  join public.services s
    on s.business_id = business_row.business_id
    and s.id = selection.item->>'service_id'
    and s.is_active
  join public.service_addons a
    on a.business_id = s.business_id
    and a.service_id = s.id
    and a.id = selection.item->>'addon_id'
    and a.is_active
    and a.price > 0;

  if item_count <> jsonb_array_length(p_bookable_items) then
    raise exception 'One or more selected items are unavailable';
  end if;

  if not exists (
    select 1
    from jsonb_array_elements(p_bookable_items) as selection(item)
    join public.service_addons a
      on a.business_id = business_row.business_id
      and a.service_id = selection.item->>'service_id'
      and a.id = selection.item->>'addon_id'
    where appointment_slot = any(a.available_time_slots)
  ) then
    raise exception 'The selected items are not available at this time';
  end if;

  if p_deposit_paid_kobo <> round(total_price::numeric * p_deposit_percent) then
    raise exception 'The payment amount does not match the selected items';
  end if;

  insert into public.appointments (
    id, business_id, client_name, client_email, client_phone, client_notes,
    service_id, service_name, appointment_time, appointment_date, amount, selected_addons, status,
    payment_reference, deposit_paid_kobo, payment_status, payment_method
  ) values (
    'BK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    business_row.business_id,
    trim(p_client_name),
    trim(coalesce(p_client_email, '')),
    trim(p_client_phone),
    trim(coalesce(p_client_notes, '')),
    primary_category_id,
    primary_item_name,
    trim(p_appointment_time),
    p_appointment_date,
    total_price,
    item_snapshot,
    case when business_row.auto_confirm then 'Confirmed' else 'Pending' end,
    p_payment_reference,
    p_deposit_paid_kobo,
    'paid',
    p_payment_method
  )
  on conflict (payment_reference) where payment_reference is not null do nothing
  returning * into appointment_row;

  if not found then
    select * into appointment_row
    from public.appointments a
    where a.payment_reference = p_payment_reference;
    return jsonb_build_object(
      'id', appointment_row.id,
      'created', false,
      'status', appointment_row.status,
      'client_name', appointment_row.client_name,
      'client_phone', appointment_row.client_phone,
      'client_email', appointment_row.client_email,
      'service_name', appointment_row.service_name,
      'appointment_date', appointment_row.appointment_date,
      'appointment_time', appointment_row.appointment_time,
      'amount', appointment_row.amount,
      'deposit_paid_kobo', appointment_row.deposit_paid_kobo,
      'payment_method', appointment_row.payment_method,
      'payment_status', appointment_row.payment_status,
      'balance_paid_kobo', appointment_row.balance_paid_kobo,
      'balance_payment_status', appointment_row.balance_payment_status,
      'balance_payment_method', appointment_row.balance_payment_method,
      'selected_addons', appointment_row.selected_addons
    );
  end if;

  client_id := 'cli-' || replace(gen_random_uuid()::text, '-', '');
  insert into public.clients (
    id, business_id, name, email, phone, total_bookings, total_spent, last_visit, status
  ) values (
    client_id, business_row.business_id, trim(p_client_name),
    trim(coalesce(p_client_email, '')), trim(p_client_phone),
    1, total_price, p_appointment_date, 'New'
  )
  on conflict (business_id, phone) do update set
    name = excluded.name,
    email = case when excluded.email <> '' then excluded.email else clients.email end,
    total_bookings = clients.total_bookings + 1,
    total_spent = clients.total_spent + total_price,
    last_visit = greatest(clients.last_visit, excluded.last_visit),
    status = case when clients.total_bookings + 1 >= 5 then 'VIP' else 'Regular' end;

  insert into public.notifications (id, business_id, title, message, type)
  values (
    'notif-' || replace(gen_random_uuid()::text, '-', ''),
    business_row.business_id,
    'New Booking — Deposit Paid',
    trim(p_client_name) || ' booked ' || item_count || ' item(s) and paid the ' ||
      p_deposit_percent || '% deposit.',
    'payment'
  );

  return jsonb_build_object(
    'id', appointment_row.id,
    'created', true,
    'status', appointment_row.status,
    'client_name', appointment_row.client_name,
    'client_phone', appointment_row.client_phone,
    'client_email', appointment_row.client_email,
    'service_name', appointment_row.service_name,
    'appointment_date', appointment_row.appointment_date,
    'appointment_time', appointment_row.appointment_time,
    'amount', appointment_row.amount,
    'deposit_paid_kobo', appointment_row.deposit_paid_kobo,
    'payment_method', appointment_row.payment_method,
    'payment_status', appointment_row.payment_status,
    'balance_paid_kobo', appointment_row.balance_paid_kobo,
    'balance_payment_status', appointment_row.balance_payment_status,
    'balance_payment_method', appointment_row.balance_payment_method,
    'selected_addons', appointment_row.selected_addons
  );
end;
$$;

drop function if exists public.owner_prepare_booking_balance_payment(text, text);
drop function if exists public.owner_prepare_booking_balance_payment(text, text, text);

create or replace function public.owner_prepare_booking_balance_payment(
  p_booking_id text,
  p_new_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  appointment_row public.appointments%rowtype;
  business_row public.businesses%rowtype;
  balance_due_kobo bigint;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to request a balance payment' using errcode = '42501';
  end if;
  if trim(coalesce(p_booking_id, '')) = ''
    or p_new_reference is null
    or p_new_reference !~ '^booka_balance_[0-9a-f-]{36}$' then
    raise exception 'Invalid balance payment request';
  end if;

  select a.* into appointment_row
  from public.appointments a
  join public.businesses b on b.business_id = a.business_id
  where a.id = p_booking_id
    and b.owner_id = auth.uid()
  for update of a;
  if not found then
    raise exception 'Booking not found or you do not have access to it' using errcode = '42501';
  end if;
  if appointment_row.payment_status <> 'paid' then
    raise exception 'The booking deposit must be paid before requesting the balance';
  end if;
  if appointment_row.balance_payment_status = 'paid' then
    raise exception 'The booking balance has already been paid';
  end if;

  balance_due_kobo := appointment_row.amount::bigint * 100
    - appointment_row.deposit_paid_kobo
    - appointment_row.balance_paid_kobo;
  if balance_due_kobo <= 0 then
    raise exception 'There is no remaining balance to collect';
  end if;
  if balance_due_kobo > 2147483647 then
    raise exception 'This balance exceeds the supported Paystack payment amount';
  end if;

  select b.* into business_row
  from public.businesses b
  where b.business_id = appointment_row.business_id;
  if nullif(trim(coalesce(business_row.paystack_subaccount_code, '')), '') is null then
    raise exception 'This studio must configure its Paystack settlement account before collecting online payments';
  end if;
  if business_row.platform_fee_percent is null
    or business_row.platform_fee_percent < 0
    or business_row.platform_fee_percent > 100
    or business_row.fee_bearer <> 'subaccount' then
    raise exception 'This studio has invalid Paystack fee settings';
  end if;

  if appointment_row.balance_payment_status = 'pending'
    and appointment_row.balance_payment_reference is not null then
    return jsonb_build_object(
      'reference', appointment_row.balance_payment_reference,
      'balance_due_kobo', balance_due_kobo,
      'client_email', appointment_row.client_email,
      'slug', business_row.slug,
      'paystack_subaccount_code', business_row.paystack_subaccount_code,
      'platform_fee_percent', business_row.platform_fee_percent,
      'fee_bearer', business_row.fee_bearer,
      'payment_url', appointment_row.balance_payment_url
    );
  end if;

  update public.appointments
  set balance_payment_reference = p_new_reference,
      balance_payment_status = 'pending',
      balance_payment_url = null
  where id = appointment_row.id
  returning * into appointment_row;

  return jsonb_build_object(
    'reference', appointment_row.balance_payment_reference,
    'balance_due_kobo', balance_due_kobo,
    'client_email', appointment_row.client_email,
    'slug', business_row.slug,
    'paystack_subaccount_code', business_row.paystack_subaccount_code,
    'platform_fee_percent', business_row.platform_fee_percent,
    'fee_bearer', business_row.fee_bearer,
    'payment_url', appointment_row.balance_payment_url
  );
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
      and b.fee_bearer = 'subaccount'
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

create or replace function public.record_paid_booking_balance_payment(
  p_reference text,
  p_amount_kobo integer,
  p_payment_method text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  appointment_row public.appointments%rowtype;
  balance_due_kobo bigint;
begin
  if p_reference is null
    or p_amount_kobo is null
    or p_amount_kobo <= 0
    or p_payment_method is null
    or p_payment_method !~ '^[a-zA-Z0-9_-]{1,40}$' then
    raise exception 'Invalid verified balance payment';
  end if;

  select * into appointment_row
  from public.appointments a
  where a.balance_payment_reference = p_reference
  for update;
  if not found then
    return false;
  end if;

  if appointment_row.balance_payment_status = 'paid' then
    return appointment_row.balance_paid_kobo = p_amount_kobo;
  end if;

  balance_due_kobo := appointment_row.amount::bigint * 100
    - appointment_row.deposit_paid_kobo
    - appointment_row.balance_paid_kobo;
  if appointment_row.payment_status <> 'paid'
    or appointment_row.balance_payment_status <> 'pending'
    or balance_due_kobo <> p_amount_kobo then
    raise exception 'Verified balance payment did not match the outstanding booking balance';
  end if;

  update public.appointments
  set balance_paid_kobo = p_amount_kobo,
      balance_payment_status = 'paid',
      balance_payment_method = lower(p_payment_method),
      balance_paid_at = now()
  where id = appointment_row.id;

  return true;
end;
$$;

create or replace function public.owner_record_booking_balance_payment(
  p_booking_id text,
  p_payment_method text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  appointment_row public.appointments%rowtype;
  balance_due_kobo bigint;
begin
  if auth.uid() is null then
    raise exception 'You must be signed in to record a balance payment' using errcode = '42501';
  end if;
  if p_payment_method is null
    or p_payment_method not in ('cash', 'bank_transfer', 'card_terminal') then
    raise exception 'Choose cash, bank transfer, or card terminal';
  end if;

  select a.* into appointment_row
  from public.appointments a
  join public.businesses b on b.business_id = a.business_id
  where a.id = p_booking_id
    and b.owner_id = auth.uid()
  for update of a;
  if not found then
    raise exception 'Booking not found or you do not have access to it' using errcode = '42501';
  end if;
  if appointment_row.payment_status <> 'paid' then
    raise exception 'The booking deposit must be paid before recording the balance';
  end if;
  if appointment_row.balance_payment_status = 'pending' then
    raise exception 'An online balance payment is already in progress. Use its payment link before recording an offline payment';
  end if;
  if appointment_row.balance_payment_status = 'paid' then
    raise exception 'The booking balance has already been paid';
  end if;

  balance_due_kobo := appointment_row.amount::bigint * 100
    - appointment_row.deposit_paid_kobo
    - appointment_row.balance_paid_kobo;
  if balance_due_kobo <= 0 then
    raise exception 'There is no remaining balance to record';
  end if;
  if balance_due_kobo > 2147483647 then
    raise exception 'This balance exceeds the supported payment record amount';
  end if;

  update public.appointments
  set balance_paid_kobo = balance_due_kobo::integer,
      balance_payment_status = 'paid',
      balance_payment_method = p_payment_method,
      balance_paid_at = now()
  where id = appointment_row.id
  returning * into appointment_row;

  return jsonb_build_object(
    'booking_id', appointment_row.id,
    'balance_paid_kobo', appointment_row.balance_paid_kobo,
    'balance_payment_status', appointment_row.balance_payment_status,
    'balance_payment_method', appointment_row.balance_payment_method,
    'balance_paid_at', appointment_row.balance_paid_at
  );
end;
$$;



create or replace function public.validate_selected_business_services()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_services jsonb := new.raw_user_meta_data->'selected_services';
  selected_service text;
begin
  if selected_services is null or jsonb_typeof(selected_services) = 'null' then
    return new;
  end if;

  if jsonb_typeof(selected_services) <> 'array' then
    raise exception 'Selected business services must be an array.';
  end if;

  for selected_service in
    select jsonb_array_elements_text(selected_services)
  loop
    if selected_service not in ('Barbing', 'Spa', 'Hair dressing') then
      raise exception 'Unsupported business service: %', selected_service;
    end if;
  end loop;

  return new;
end;
$$;

create or replace function public.enforce_service_category_allowlist()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if exists (
      select 1
      from public.services existing
      where existing.id = new.id
        and existing.business_id = new.business_id
        and existing.category is not distinct from new.category
        and existing.name is not distinct from new.name
    ) then
      return new;
    end if;
  end if;

  if (
    (lower(trim(new.category)) = 'barbing' and lower(trim(new.name)) = 'barbing')
    or (lower(trim(new.category)) = 'spa' and lower(trim(new.name)) = 'spa')
    or (lower(trim(new.category)) = 'hair' and lower(trim(new.name)) = 'hair dressing')
    or (lower(trim(new.category)) = 'general' and length(trim(new.name)) > 0)
  ) then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.category is not distinct from new.category
      and old.name is not distinct from new.name then
      return new;
    end if;
  end if;

  raise exception 'Only the supported core categories or named custom services can be added.';
end;
$$;

drop trigger if exists validate_selected_business_services on auth.users;
create trigger validate_selected_business_services
  before insert on auth.users
  for each row execute function public.validate_selected_business_services();

drop trigger if exists create_business_after_signup on auth.users;
create trigger create_business_after_signup
  after insert on auth.users
  for each row execute function public.create_business_for_new_user();

create or replace function public.track_signup_confirmation_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is not null then
    delete from public.signup_confirmation_links
    where auth_user_id = new.id;
  elsif new.email is not null and new.confirmation_sent_at is not null then
    insert into public.signup_confirmation_links (auth_user_id, email, sent_at)
    values (new.id, lower(new.email), new.confirmation_sent_at)
    on conflict (auth_user_id) do update set
      email = excluded.email,
      sent_at = excluded.sent_at;
  end if;

  return new;
end;
$$;

drop trigger if exists track_signup_confirmation_link on auth.users;
create trigger track_signup_confirmation_link
  after insert or update of confirmation_sent_at, email_confirmed_at on auth.users
  for each row execute function public.track_signup_confirmation_link();

insert into public.signup_confirmation_links (auth_user_id, email, sent_at)
select id, lower(email), confirmation_sent_at
from auth.users
where email is not null
  and email_confirmed_at is null
  and confirmation_sent_at is not null
on conflict (auth_user_id) do update set
  email = excluded.email,
  sent_at = excluded.sent_at;

insert into public.businesses (
  business_id, owner_id, slug, business_name, owner_name, email, phone, location, logo_url, pricing_plan
)
select
  coalesce(nullif(u.raw_user_meta_data->>'business_id', ''), 'bk-' || substr(u.id::text, 1, 8)),
  u.id,
  coalesce(nullif(u.raw_user_meta_data->>'business_slug', ''), 'studio-' || substr(u.id::text, 1, 8)),
  coalesce(nullif(u.raw_user_meta_data->>'business_name', ''), 'My Studio'),
  coalesce(nullif(u.raw_user_meta_data->>'owner_name', ''), 'Studio Owner'),
  coalesce(u.email, ''),
  coalesce(u.raw_user_meta_data->>'phone', ''),
  coalesce(u.raw_user_meta_data->>'address', ''),
  u.raw_user_meta_data->>'logo_url',
  u.raw_user_meta_data->>'pricing_plan'
from auth.users u
where not exists (
  select 1
  from public.platform_admins pa
  where pa.id = u.id
)
and u.raw_user_meta_data->>'pricing_plan' in ('payg', 'monthly_subscription')
on conflict (owner_id) do nothing;

insert into public.services (
  id, business_id, name, detail, category, duration_minutes, price, color, icon_color, is_active
)
select
  'srv-' || selected.ordinality::text,
  b.business_id,
  selected.name,
  selected.name || ' tailored for you',
  case selected.name when 'Barbing' then 'barbing' when 'Spa' then 'spa' when 'Hair dressing' then 'hair' end,
  case selected.name when 'Barbing' then 45 when 'Spa' then 60 when 'Hair dressing' then 90 end,
  0,
  case selected.name when 'Barbing' then 'bg-[#eee7ff]' when 'Spa' then 'bg-[#ffe7df]' when 'Hair dressing' then 'bg-[#e7f2ea]' end,
  case selected.name when 'Barbing' then 'text-[#7253cb]' when 'Spa' then 'text-[#d46b4f]' when 'Hair dressing' then 'text-[#528361]' end,
  false
from auth.users u
join public.businesses b on b.owner_id = u.id
cross join lateral jsonb_array_elements_text(
  coalesce(nullif(u.raw_user_meta_data->'selected_services', 'null'::jsonb), '[]'::jsonb)
)
  with ordinality as selected(name, ordinality)
where selected.name in ('Barbing', 'Spa', 'Hair dressing')
on conflict (business_id, id) do nothing;

drop trigger if exists enforce_service_category_allowlist on public.services;
create trigger enforce_service_category_allowlist
  before insert or update on public.services
  for each row execute function public.enforce_service_category_allowlist();

create or replace function public.get_public_business_by_slug(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'business_id', b.business_id,
    'slug', b.slug,
    'business_name', b.business_name,
    'owner_name', b.owner_name,
    'phone', b.phone,
    'location', b.location,
    'logo_url', b.logo_url,
    'timezone', b.timezone,
    'currency', b.currency,
    'auto_confirm', b.auto_confirm,
    'lifecycle_status', b.lifecycle_status,
    'verification_status', b.verification_status,
    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'detail', s.detail,
        'category', s.category,
        'duration_minutes', s.duration_minutes,
        'price', s.price,
        'color', s.color,
        'icon_color', s.icon_color,
        'is_active', s.is_active,
        'addons', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', a.id,
            'name', a.name,
            'price', a.price,
            'duration_minutes', a.duration_minutes,
            'available_time_slots', a.available_time_slots,
            'is_active', a.is_active
          ) order by a.created_at)
          from public.service_addons a
          where a.business_id = s.business_id
            and a.service_id = s.id
            and a.is_active
            and a.price > 0
        ), '[]'::jsonb)
      ) order by s.created_at)
      from public.services s
      where s.business_id = b.business_id
        and s.is_active
        and s.category <> 'general'
    ), '[]'::jsonb)
  )
  from public.businesses b
  where b.slug = p_slug
    and b.lifecycle_status = 'active'
    and (
      b.pricing_plan = 'payg'
      or (
        b.pricing_plan = 'monthly_subscription'
        and b.subscription_status = 'active'
        and b.subscription_current_period_end > now()
      )
    );
$$;

create or replace function public.create_public_booking(
  p_slug text,
  p_service_id text,
  p_client_name text,
  p_client_phone text,
  p_client_email text,
  p_client_notes text,
  p_appointment_date date,
  p_appointment_time text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  business_row public.businesses%rowtype;
  service_row public.services%rowtype;
  appointment_id text;
  client_id text;
begin
  if length(trim(coalesce(p_client_name, ''))) < 2
    or length(trim(coalesce(p_client_name, ''))) > 120
    or length(trim(coalesce(p_client_phone, ''))) < 5
    or length(trim(coalesce(p_client_phone, ''))) > 40
    or length(trim(coalesce(p_client_email, ''))) > 254
    or length(trim(coalesce(p_client_notes, ''))) > 1000
    or p_appointment_date is null
    or p_appointment_date < current_date
    or p_appointment_date > current_date + 90
    or length(trim(coalesce(p_appointment_time, ''))) = 0 then
    raise exception 'Please provide valid booking details';
  end if;
  if trim(p_appointment_time) not in (
    '09:00 AM', '10:15 AM', '11:30 AM', '01:00 PM',
    '02:30 PM', '03:45 PM', '05:00 PM', '06:15 PM', '07:30 PM'
  ) then
    raise exception 'Please select an available time';
  end if;

  select * into business_row
  from public.businesses b
  where b.slug = p_slug
    and b.lifecycle_status = 'active';
  if not found then
    raise exception 'Business not found';
  end if;
  if business_row.pricing_plan = 'monthly_subscription'
    and (
      business_row.subscription_status <> 'active'
      or business_row.subscription_current_period_end is null
      or business_row.subscription_current_period_end <= now()
    ) then
    raise exception 'This business must activate its monthly subscription before accepting bookings';
  end if;

  select * into service_row
  from public.services s
  where s.id = p_service_id and s.business_id = business_row.business_id
    and s.is_active and s.price > 0;
  if not found then
    raise exception 'Service not found';
  end if;

  appointment_id := 'BK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  client_id := 'cli-' || replace(gen_random_uuid()::text, '-', '');

  insert into public.appointments (
    id, business_id, client_name, client_email, client_phone, client_notes,
    service_id, service_name, appointment_time, appointment_date, amount, status,
    payment_reference, deposit_paid_kobo, payment_status
  ) values (
    appointment_id,
    business_row.business_id,
    trim(p_client_name),
    trim(coalesce(p_client_email, '')),
    trim(p_client_phone),
    trim(coalesce(p_client_notes, '')),
    service_row.id,
    service_row.name,
    trim(p_appointment_time),
    p_appointment_date,
    service_row.price,
    case when business_row.auto_confirm then 'Confirmed' else 'Pending' end,
    null,
    0,
    'unpaid'
  );

  insert into public.clients (
    id, business_id, name, email, phone, total_bookings, total_spent, last_visit, status
  ) values (
    client_id, business_row.business_id, trim(p_client_name),
    trim(coalesce(p_client_email, '')), trim(p_client_phone),
    1, 0, p_appointment_date, 'New'
  )
  on conflict (business_id, phone) do update set
    name = excluded.name,
    email = case when excluded.email <> '' then excluded.email else clients.email end,
    total_bookings = clients.total_bookings + 1,
    last_visit = greatest(clients.last_visit, excluded.last_visit),
    status = case when clients.total_bookings + 1 >= 5 then 'VIP' else 'Regular' end;

  insert into public.notifications (id, business_id, title, message, type)
  values (
    'notif-' || replace(gen_random_uuid()::text, '-', ''),
    business_row.business_id,
    'New Online Booking!',
    trim(p_client_name) || ' booked ' || service_row.name || ' for ' ||
      trim(p_appointment_time) || ' at ' || business_row.business_name || '.',
    'booking'
  );

  return jsonb_build_object(
    'id', appointment_id,
    'status', case when business_row.auto_confirm then 'Confirmed' else 'Pending' end,
    'client_name', trim(p_client_name),
    'client_phone', trim(p_client_phone),
    'client_email', trim(coalesce(p_client_email, '')),
    'service_name', service_row.name,
    'appointment_date', p_appointment_date,
    'appointment_time', trim(p_appointment_time),
    'amount', service_row.price,
    'deposit_paid_kobo', 0,
    'payment_status', 'unpaid'
  );
end;
$$;

revoke all on function public.get_public_business_by_slug(text) from public;
grant execute on function public.get_public_business_by_slug(text) to anon, authenticated;
revoke all on function public.create_public_booking(text, text, text, text, text, text, date, text) from public;
grant execute on function public.create_public_booking(text, text, text, text, text, text, date, text) to anon, authenticated;

revoke all on function public.create_public_booking(text, text, text, text, text, text, date, text)
  from public, anon, authenticated;
revoke all on function public.create_paid_public_booking(
  text, text, text, text, text, date, text, text, integer, numeric, jsonb, text
) from public, anon, authenticated;
grant execute on function public.create_paid_public_booking(
  text, text, text, text, text, date, text, text, integer, numeric, jsonb, text
) to service_role;
revoke all on function public.owner_prepare_booking_balance_payment(text, text)
  from public, anon;
grant execute on function public.owner_prepare_booking_balance_payment(text, text)
  to authenticated;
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
revoke all on function public.owner_record_booking_balance_payment(text, text)
  from public, anon;
grant execute on function public.owner_record_booking_balance_payment(text, text)
  to authenticated;
revoke all on function public.record_paid_booking_balance_payment(text, integer, text)
  from public, anon, authenticated;
grant execute on function public.record_paid_booking_balance_payment(text, integer, text)
  to service_role;

create or replace function public.notify_owner_booking_balance_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.balance_payment_status = 'paid'
    and old.balance_payment_status is distinct from 'paid' then
    insert into public.notifications (id, business_id, title, message, type)
    values (
      'notif-' || replace(gen_random_uuid()::text, '-', ''),
      new.business_id,
      'Booking Balance Paid',
      trim(new.client_name) || ' paid a booking balance of ₦' ||
        to_char(coalesce(new.balance_paid_kobo, 0)::numeric / 100, 'FM999,999,999,990.00') ||
        case
          when nullif(new.balance_payment_method, '') is not null
            then ' via ' || initcap(replace(new.balance_payment_method, '_', ' '))
          else ''
        end || '.',
      'payment'
    );
  end if;

  return new;
end;
$$;

drop trigger if exists appointments_owner_balance_payment_notification on public.appointments;
create trigger appointments_owner_balance_payment_notification
  after update of balance_payment_status on public.appointments
  for each row execute function public.notify_owner_booking_balance_payment();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'businesses') then
      alter publication supabase_realtime add table public.businesses;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'appointments') then
      alter publication supabase_realtime add table public.appointments;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'services') then
      alter publication supabase_realtime add table public.services;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'service_addons') then
      alter publication supabase_realtime add table public.service_addons;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'clients') then
      alter publication supabase_realtime add table public.clients;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
      alter publication supabase_realtime add table public.notifications;
    end if;
  end if;
end;
$$;

create table if not exists public.admin_notifications (
  id bigint generated always as identity primary key,
  event_type text not null check (event_type in ('business_signup', 'booking_payment', 'support_ticket')),
  title text not null,
  message text not null,
  business_id text references public.businesses(business_id) on delete cascade,
  related_id text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

alter table public.admin_notifications
  drop constraint if exists admin_notifications_event_type_check;
alter table public.admin_notifications
  add constraint admin_notifications_event_type_check
  check (event_type in ('business_signup', 'booking_payment', 'support_ticket'));

create table if not exists public.platform_settings (
  singleton boolean primary key default true check (singleton),
  default_platform_fee_percent numeric not null default 15
    check (default_platform_fee_percent >= 0 and default_platform_fee_percent <= 100),
  subscription_monthly_fee_kobo integer not null default 1000000
    check (subscription_monthly_fee_kobo > 0),
  subscription_transaction_fee_percent numeric not null default 10
    check (subscription_transaction_fee_percent >= 0 and subscription_transaction_fee_percent <= 100),
  booking_deposit_percent numeric not null default 30
    check (booking_deposit_percent >= 1 and booking_deposit_percent <= 100),
  maintenance_mode boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.platform_settings
  add column if not exists subscription_monthly_fee_kobo integer not null default 1000000
    check (subscription_monthly_fee_kobo > 0),
  add column if not exists subscription_transaction_fee_percent numeric not null default 10
    check (subscription_transaction_fee_percent >= 0 and subscription_transaction_fee_percent <= 100);

insert into public.platform_settings (singleton)
values (true)
on conflict (singleton) do nothing;

update public.platform_settings
set default_platform_fee_percent = 15,
    subscription_monthly_fee_kobo = 1000000,
    subscription_transaction_fee_percent = 10,
    updated_at = now()
where singleton = true
  and default_platform_fee_percent = 3;

create or replace function public.get_owner_pricing_settings()
returns table (
  subscription_monthly_fee_kobo integer,
  subscription_transaction_fee_percent numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.subscription_monthly_fee_kobo, s.subscription_transaction_fee_percent
  from public.platform_settings s
  where s.singleton = true
    and auth.uid() is not null;
$$;

revoke all on function public.get_owner_pricing_settings() from public, anon;
grant execute on function public.get_owner_pricing_settings() to authenticated;

alter table public.platform_settings enable row level security;
grant select on public.platform_settings to service_role;

create table if not exists public.platform_audit_logs (
  id bigint generated always as identity primary key,
  event_type text not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text not null,
  entity_type text not null,
  entity_id text not null,
  summary text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists platform_audit_logs_created_at_idx
  on public.platform_audit_logs (created_at desc);
create index if not exists platform_audit_logs_event_type_idx
  on public.platform_audit_logs (event_type, created_at desc);

alter table public.platform_audit_logs enable row level security;
grant select on public.platform_audit_logs to authenticated;

drop policy if exists "Superadmins can read platform audit logs" on public.platform_audit_logs;
create policy "Superadmins can read platform audit logs"
  on public.platform_audit_logs for select
  to authenticated
  using (exists (
    select 1 from public.platform_admins pa
    where pa.id = (select auth.uid()) and pa.is_active
      and pa.role in ('superadmin', 'auditor')
      and (not pa.requires_2fa or (select auth.jwt()->>'aal') = 'aal2')
  ));

create or replace function public.apply_platform_default_fee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  default_platform_fee numeric;
begin
  if new.fee_share_percent = 85 and new.platform_fee_percent = 15 then
    select s.default_platform_fee_percent into default_platform_fee
    from public.platform_settings s
    where s.singleton = true;

    if found then
      new.platform_fee_percent := default_platform_fee;
      new.fee_share_percent := 100 - default_platform_fee;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists businesses_apply_platform_default_fee on public.businesses;
create trigger businesses_apply_platform_default_fee
  before insert on public.businesses
  for each row execute function public.apply_platform_default_fee();

create or replace function public.log_admin_notification_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.platform_audit_logs (
    event_type, actor_id, actor_email, entity_type, entity_id, summary, details
  ) values (
    new.event_type,
    null,
    'System',
    case when new.event_type = 'business_signup' then 'business' else 'booking' end,
    new.related_id,
    new.title || ': ' || new.message,
    jsonb_build_object('business_id', new.business_id, 'notification_id', new.id)
  );
  return new;
end;
$$;

drop trigger if exists admin_notifications_audit_log on public.admin_notifications;
create trigger admin_notifications_audit_log
  after insert on public.admin_notifications
  for each row execute function public.log_admin_notification_audit();

drop function if exists public.admin_get_platform_settings();

create or replace function public.admin_get_platform_settings()
returns table (
  default_platform_fee_percent numeric,
  subscription_monthly_fee_kobo integer,
  subscription_transaction_fee_percent numeric,
  booking_deposit_percent numeric,
  maintenance_mode boolean,
  updated_at timestamptz,
  updated_by_email text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations', 'support', 'auditor']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
  select s.default_platform_fee_percent, s.subscription_monthly_fee_kobo,
    s.subscription_transaction_fee_percent, s.booking_deposit_percent, s.maintenance_mode,
    s.updated_at, u.email::text
  from public.platform_settings s
  left join auth.users u on u.id = s.updated_by
  where s.singleton = true;
end;
$$;

drop function if exists public.admin_update_platform_settings(numeric, numeric, boolean);
drop function if exists public.admin_update_platform_settings(numeric, integer, numeric, numeric, boolean);

create or replace function public.admin_update_platform_settings(
  p_default_platform_fee_percent numeric,
  p_subscription_monthly_fee_kobo integer,
  p_subscription_transaction_fee_percent numeric,
  p_booking_deposit_percent numeric,
  p_maintenance_mode boolean
)
returns table (
  default_platform_fee_percent numeric,
  subscription_monthly_fee_kobo integer,
  subscription_transaction_fee_percent numeric,
  booking_deposit_percent numeric,
  maintenance_mode boolean,
  updated_at timestamptz,
  updated_by_email text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_settings public.platform_settings%rowtype;
  updated_settings public.platform_settings%rowtype;
  current_actor_email text;
begin
  if not public.admin_has_access(array['superadmin']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_default_platform_fee_percent is null
    or p_default_platform_fee_percent < 0
    or p_default_platform_fee_percent > 100
    or p_subscription_monthly_fee_kobo is null
    or p_subscription_monthly_fee_kobo <= 0
    or p_subscription_transaction_fee_percent is null
    or p_subscription_transaction_fee_percent < 0
    or p_subscription_transaction_fee_percent > 100
    or p_booking_deposit_percent is null
    or p_booking_deposit_percent < 1
    or p_booking_deposit_percent > 100
    or p_maintenance_mode is null then
    raise exception 'Invalid platform settings';
  end if;

  select s.* into current_settings
  from public.platform_settings s
  where s.singleton = true
  for update;
  if not found then
    raise exception 'Platform settings are not initialized';
  end if;

  select u.email::text into current_actor_email
  from auth.users u
  where u.id = auth.uid();

  if current_settings.default_platform_fee_percent is distinct from p_default_platform_fee_percent
    or current_settings.subscription_monthly_fee_kobo is distinct from p_subscription_monthly_fee_kobo
    or current_settings.subscription_transaction_fee_percent is distinct from p_subscription_transaction_fee_percent
    or current_settings.booking_deposit_percent is distinct from p_booking_deposit_percent
    or current_settings.maintenance_mode is distinct from p_maintenance_mode then
    update public.platform_settings s
    set default_platform_fee_percent = p_default_platform_fee_percent,
        subscription_monthly_fee_kobo = p_subscription_monthly_fee_kobo,
        subscription_transaction_fee_percent = p_subscription_transaction_fee_percent,
        booking_deposit_percent = p_booking_deposit_percent,
        maintenance_mode = p_maintenance_mode,
        updated_at = now(),
        updated_by = auth.uid()
    where s.singleton = true
    returning s.* into updated_settings;

    insert into public.platform_audit_logs (
      event_type, actor_id, actor_email, entity_type, entity_id, summary, details
    ) values (
      'platform_settings_updated',
      auth.uid(),
      coalesce(current_actor_email, 'Unknown admin'),
      'platform_settings',
      'global',
      'Updated platform-wide settings.',
      jsonb_build_object(
        'before', jsonb_build_object(
          'default_platform_fee_percent', current_settings.default_platform_fee_percent,
          'subscription_monthly_fee_kobo', current_settings.subscription_monthly_fee_kobo,
          'subscription_transaction_fee_percent', current_settings.subscription_transaction_fee_percent,
          'booking_deposit_percent', current_settings.booking_deposit_percent,
          'maintenance_mode', current_settings.maintenance_mode
        ),
        'after', jsonb_build_object(
          'default_platform_fee_percent', updated_settings.default_platform_fee_percent,
          'subscription_monthly_fee_kobo', updated_settings.subscription_monthly_fee_kobo,
          'subscription_transaction_fee_percent', updated_settings.subscription_transaction_fee_percent,
          'booking_deposit_percent', updated_settings.booking_deposit_percent,
          'maintenance_mode', updated_settings.maintenance_mode
        )
      )
    );
  else
    updated_settings := current_settings;
  end if;

  return query
  select updated_settings.default_platform_fee_percent,
    updated_settings.subscription_monthly_fee_kobo,
    updated_settings.subscription_transaction_fee_percent,
    updated_settings.booking_deposit_percent,
    updated_settings.maintenance_mode,
    updated_settings.updated_at,
    current_actor_email;
end;
$$;

create or replace function public.admin_list_audit_logs(
  p_limit integer default 50,
  p_offset integer default 0,
  p_event_type text default null,
  p_search text default null
)
returns table (
  log_id bigint,
  event_type text,
  actor_email text,
  entity_type text,
  entity_id text,
  summary text,
  details jsonb,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'auditor']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 100
    or p_offset is null or p_offset < 0 then
    raise exception 'Invalid audit log page';
  end if;

  return query
  select l.id, l.event_type, l.actor_email, l.entity_type, l.entity_id,
    l.summary, l.details, l.created_at, count(*) over()::bigint
  from public.platform_audit_logs l
  where (p_event_type is null or p_event_type = 'all' or l.event_type = p_event_type)
    and (
      nullif(btrim(p_search), '') is null
      or l.summary ilike '%' || btrim(p_search) || '%'
      or l.actor_email ilike '%' || btrim(p_search) || '%'
      or l.entity_id ilike '%' || btrim(p_search) || '%'
      or l.details::text ilike '%' || btrim(p_search) || '%'
    )
  order by l.created_at desc
  limit p_limit
  offset p_offset;
end;
$$;

drop function if exists public.admin_daily_activity();

create or replace function public.admin_daily_activity(p_since date default null)
returns table (
  activity_date date,
  paid_bookings bigint,
  paid_deposits_kobo bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations', 'support', 'auditor']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
  select days.activity_date::date,
    count(a.id) filter (where a.payment_status = 'paid')::bigint,
    coalesce(sum(a.deposit_paid_kobo) filter (where a.payment_status = 'paid'), 0)::bigint
  from generate_series(
    coalesce(
      p_since,
      (select min(a.created_at::date) from public.appointments a where a.created_at::date <= current_date),
      current_date
    ),
    current_date,
    interval '1 day'
  ) as days(activity_date)
  left join public.appointments a on a.created_at::date = days.activity_date::date
  group by days.activity_date
  order by days.activity_date;
end;
$$;

revoke all on function public.admin_get_platform_settings() from public, anon;
grant execute on function public.admin_get_platform_settings() to authenticated;
revoke all on function public.admin_update_platform_settings(numeric, integer, numeric, numeric, boolean) from public, anon;
grant execute on function public.admin_update_platform_settings(numeric, integer, numeric, numeric, boolean) to authenticated;
revoke all on function public.admin_list_audit_logs(integer, integer, text, text) from public, anon;
grant execute on function public.admin_list_audit_logs(integer, integer, text, text) to authenticated;
revoke all on function public.admin_daily_activity(date) from public, anon;
grant execute on function public.admin_daily_activity(date) to authenticated;
revoke all on function public.admin_update_studio_fees(text, numeric, numeric, text) from public, anon;
grant execute on function public.admin_update_studio_fees(text, numeric, numeric, text) to authenticated;

drop function if exists public.admin_list_studios();

create or replace function public.admin_list_studios()
returns table (
  business_id text,
  slug text,
  business_name text,
  owner_name text,
  email text,
  phone text,
  location text,
  fee_share_percent numeric,
  platform_fee_percent numeric,
  fee_bearer text,
  pricing_plan text,
  subscription_status text,
  subscription_current_period_end timestamptz,
  appointment_count bigint,
  gross_volume numeric
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations', 'support']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
  select
    b.business_id,
    b.slug,
    b.business_name,
    b.owner_name,
    b.email,
    b.phone,
    b.location,
    b.fee_share_percent,
    b.platform_fee_percent,
    b.fee_bearer,
    b.pricing_plan,
    b.subscription_status,
    b.subscription_current_period_end,
    coalesce(ap.appointment_count, 0)::bigint,
    coalesce(ap.gross_volume, 0)::numeric
  from public.businesses b
  left join (
    select
      a.business_id,
      count(*)::bigint as appointment_count,
      coalesce(sum(a.amount) filter (where a.payment_status = 'paid'), 0)::numeric as gross_volume
    from public.appointments a
    group by a.business_id
  ) ap on ap.business_id = b.business_id
  order by b.created_at desc;
end;
$$;

create or replace function public.admin_update_studio_fees(
  p_business_id text,
  p_fee_share_percent numeric,
  p_platform_fee_percent numeric,
  p_fee_bearer text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_settings public.businesses%rowtype;
  current_actor_email text;
begin
  if not public.admin_has_access(array['superadmin', 'finance']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_fee_share_percent is null or p_platform_fee_percent is null or p_fee_bearer is null
    or p_fee_share_percent < 0 or p_fee_share_percent > 100
    or p_platform_fee_percent < 0 or p_platform_fee_percent > 100
    or p_fee_share_percent + p_platform_fee_percent <> 100
    or p_fee_bearer <> 'subaccount' then
    raise exception 'Invalid fee configuration';
  end if;

  select b.* into previous_settings
  from public.businesses b
  where b.business_id = p_business_id
  for update;
  if not found then
    raise exception 'Studio not found';
  end if;
  if previous_settings.fee_share_percent is not distinct from p_fee_share_percent
    and previous_settings.platform_fee_percent is not distinct from p_platform_fee_percent
    and previous_settings.fee_bearer = 'subaccount' then
    return;
  end if;

  select u.email::text into current_actor_email
  from auth.users u
  where u.id = auth.uid();

  update public.businesses
  set
    fee_share_percent = p_fee_share_percent,
    platform_fee_percent = p_platform_fee_percent,
    fee_bearer = 'subaccount',
    updated_at = now()
  where business_id = p_business_id;

  insert into public.platform_audit_logs (
    event_type, actor_id, actor_email, entity_type, entity_id, summary, details
  ) values (
    'studio_fee_configuration_updated',
    auth.uid(),
    coalesce(current_actor_email, 'Unknown admin'),
    'business',
    p_business_id,
    'Updated payout fee configuration for ' || previous_settings.business_name || '.',
    jsonb_build_object(
      'before', jsonb_build_object(
        'fee_share_percent', previous_settings.fee_share_percent,
        'platform_fee_percent', previous_settings.platform_fee_percent,
        'fee_bearer', previous_settings.fee_bearer
      ),
      'after', jsonb_build_object(
        'fee_share_percent', p_fee_share_percent,
        'platform_fee_percent', p_platform_fee_percent,
        'fee_bearer', 'subaccount'
      )
    )
  );
end;
$$;

create or replace function public.admin_update_studio_paystack_settlement(
  p_business_id text,
  p_paystack_subaccount_code text,
  p_settlement_bank text,
  p_account_number text,
  p_account_name text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_settings public.businesses%rowtype;
  current_actor_email text;
  normalized_subaccount_code text := nullif(trim(p_paystack_subaccount_code), '');
  normalized_settlement_bank text := nullif(trim(p_settlement_bank), '');
  normalized_account_number text := nullif(trim(p_account_number), '');
  normalized_account_name text := nullif(trim(p_account_name), '');
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if normalized_subaccount_code is null
    or normalized_subaccount_code !~ '^[A-Za-z0-9_]{3,80}$'
    or normalized_settlement_bank is null
    or char_length(normalized_settlement_bank) > 120
    or normalized_account_number is null
    or normalized_account_number !~ '^[0-9]{10}$'
    or normalized_account_name is null
    or char_length(normalized_account_name) > 120 then
    raise exception 'Enter a valid Paystack subaccount code and settlement account details';
  end if;

  select b.* into previous_settings
  from public.businesses b
  where b.business_id = p_business_id
  for update;
  if not found then
    raise exception 'Studio not found';
  end if;

  select u.email::text into current_actor_email
  from auth.users u
  where u.id = auth.uid();

  update public.businesses
  set
    paystack_subaccount_code = normalized_subaccount_code,
    settlement_bank = normalized_settlement_bank,
    account_number = normalized_account_number,
    account_name = normalized_account_name,
    updated_at = now()
  where business_id = p_business_id;

  insert into public.platform_audit_logs (
    event_type, actor_id, actor_email, entity_type, entity_id, summary, details
  ) values (
    'studio_paystack_settlement_updated',
    auth.uid(),
    coalesce(current_actor_email, 'Unknown admin'),
    'business',
    p_business_id,
    'Updated Paystack settlement details for ' || previous_settings.business_name || '.',
    jsonb_build_object(
      'before', jsonb_build_object(
        'paystack_subaccount_code', previous_settings.paystack_subaccount_code,
        'settlement_bank', previous_settings.settlement_bank,
        'account_number', previous_settings.account_number,
        'account_name', previous_settings.account_name
      ),
      'after', jsonb_build_object(
        'paystack_subaccount_code', normalized_subaccount_code,
        'settlement_bank', normalized_settlement_bank,
        'account_number', normalized_account_number,
        'account_name', normalized_account_name
      )
    )
  );
end;
$$;

revoke all on function public.admin_list_studios() from public, anon;
grant execute on function public.admin_list_studios() to authenticated;
revoke all on function public.admin_update_studio_fees(text, numeric, numeric, text) from public, anon;
grant execute on function public.admin_update_studio_fees(text, numeric, numeric, text) to authenticated;
revoke all on function public.admin_update_studio_paystack_settlement(text, text, text, text, text) from public, anon;
grant execute on function public.admin_update_studio_paystack_settlement(text, text, text, text, text) to authenticated;

create index if not exists admin_notifications_created_at_idx
  on public.admin_notifications (created_at desc);

alter table public.admin_notifications enable row level security;
grant select, update on public.admin_notifications to authenticated;

drop policy if exists "Superadmins can read admin notifications" on public.admin_notifications;
drop policy if exists "Platform admins can read admin notifications" on public.admin_notifications;
create policy "Platform admins can read admin notifications"
  on public.admin_notifications for select
  to authenticated
  using (exists (
    select 1
    from public.platform_admins pa
    where pa.id = (select auth.uid()) and pa.is_active
      and pa.role in ('superadmin', 'finance', 'operations', 'support', 'auditor')
      and (not pa.requires_2fa or (select auth.jwt()->>'aal') = 'aal2')
  ));

drop policy if exists "Superadmins can mark admin notifications read" on public.admin_notifications;
drop policy if exists "Platform admins can mark admin notifications read" on public.admin_notifications;
create policy "Platform admins can mark admin notifications read"
  on public.admin_notifications for update
  to authenticated
  using (exists (
    select 1
    from public.platform_admins pa
    where pa.id = (select auth.uid()) and pa.is_active
      and pa.role in ('superadmin', 'finance', 'operations', 'support', 'auditor')
      and (not pa.requires_2fa or (select auth.jwt()->>'aal') = 'aal2')
  ))
  with check (exists (
    select 1
    from public.platform_admins pa
    where pa.id = (select auth.uid()) and pa.is_active
      and pa.role in ('superadmin', 'finance', 'operations', 'support', 'auditor')
      and (not pa.requires_2fa or (select auth.jwt()->>'aal') = 'aal2')
  ));

create or replace function public.log_admin_business_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.admin_notifications (
    event_type, title, message, business_id, related_id
  ) values (
    'business_signup',
    'New business owner signup',
    new.business_name || ' joined Booka.',
    new.business_id,
    new.business_id
  );
  return new;
end;
$$;

drop trigger if exists businesses_admin_signup_notification on public.businesses;

create or replace function public.log_admin_booking_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  business_name_value text;
begin
  if new.payment_status = 'paid'
    and (tg_op = 'INSERT' or old.payment_status is distinct from 'paid') then
    select b.business_name into business_name_value
    from public.businesses b
    where b.business_id = new.business_id;

    insert into public.admin_notifications (
      event_type, title, message, business_id, related_id
    ) values (
      'booking_payment',
      'Booking payment received',
      'A booking deposit of ₦' ||
        to_char(coalesce(new.deposit_paid_kobo, 0)::numeric / 100, 'FM999,999,999,990.00') ||
        ' was paid at ' || coalesce(business_name_value, 'a Booka business') || '.',
      new.business_id,
      coalesce(new.payment_reference, new.id)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists appointments_admin_payment_notification on public.appointments;
create trigger appointments_admin_payment_notification
  after insert or update of payment_status on public.appointments
  for each row execute function public.log_admin_booking_payment();

create or replace function public.admin_overview_stats(p_since date default null)
returns table (
  registered_businesses bigint,
  pending_payout_setup bigint,
  booking_count bigint,
  paid_booking_count bigint,
  paid_deposits_kobo bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations', 'support', 'auditor']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
  select
    (select count(*) from public.businesses)::bigint,
    (select count(*) from public.businesses b
      where nullif(b.paystack_subaccount_code, '') is null)::bigint,
    count(a.id)::bigint,
    count(a.id) filter (where a.payment_status = 'paid')::bigint,
    coalesce(sum(a.deposit_paid_kobo) filter (where a.payment_status = 'paid'), 0)::bigint
  from public.appointments a
  where (p_since is null or a.created_at::date >= p_since);
end;
$$;

drop function if exists public.admin_list_bookings(integer);

create or replace function public.admin_list_bookings(p_limit integer default 100)
returns table (
  booking_id text,
  payment_reference text,
  business_name text,
  client_name text,
  amount integer,
  deposit_paid_kobo integer,
  payment_status text,
  booking_status text,
  appointment_date date,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations', 'support']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'Invalid booking limit';
  end if;

  return query
  select
    a.id,
    a.payment_reference,
    b.business_name,
    a.client_name,
    a.amount,
    a.deposit_paid_kobo,
    a.payment_status,
    a.status,
    a.appointment_date,
    a.created_at
  from public.appointments a
  join public.businesses b on b.business_id = a.business_id
  order by a.created_at desc
  limit p_limit;
end;
$$;

revoke all on function public.admin_overview_stats(date) from public, anon;
grant execute on function public.admin_overview_stats(date) to authenticated;
revoke all on function public.admin_list_bookings(integer) from public, anon;
grant execute on function public.admin_list_bookings(integer) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'admin_notifications'
    ) then
    alter publication supabase_realtime add table public.admin_notifications;
  end if;
end;
$$;

-- =========================================================================
-- PHASE 1: BACKOFFICE OPERATIONS
-- =========================================================================

alter table public.platform_admins
  add column if not exists last_seen_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.platform_admins
  drop constraint if exists platform_admins_role_check;
alter table public.platform_admins
  add constraint platform_admins_role_check
  check (role in ('superadmin', 'finance', 'operations', 'support', 'auditor'));

alter table public.businesses
  add column if not exists lifecycle_status text not null default 'active'
    check (lifecycle_status in ('active', 'suspended')),
  add column if not exists suspension_reason text,
  add column if not exists suspended_at timestamptz,
  add column if not exists suspended_by uuid references auth.users(id) on delete set null,
  add column if not exists verification_status text not null default 'pending'
    check (verification_status in ('pending', 'under_review', 'verified', 'rejected')),
  add column if not exists verification_note text,
  add column if not exists verified_at timestamptz,
  add column if not exists verified_by uuid references auth.users(id) on delete set null;

alter table public.appointments
  add column if not exists payment_outcome text not null default 'normal'
    check (payment_outcome in ('normal', 'refund_pending', 'refunded', 'disputed', 'chargeback')),
  add column if not exists payment_outcome_note text,
  add column if not exists payment_outcome_updated_at timestamptz,
  add column if not exists payment_outcome_updated_by uuid references auth.users(id) on delete set null;

create table if not exists public.platform_payout_records (
  id bigint generated always as identity primary key,
  business_id text not null references public.businesses(business_id) on delete cascade,
  bachs_payout_id text,
  bachs_reference text,
  paystack_transfer_code text,
  paystack_reference text,
  amount_kobo integer not null check (amount_kobo >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'successful', 'failed', 'reversed')),
  failure_reason text,
  initiated_at timestamptz not null default now(),
  completed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.platform_payout_records
  add column if not exists bachs_payout_id text,
  add column if not exists bachs_reference text,
  add column if not exists paystack_transfer_code text,
  add column if not exists paystack_reference text;

create index if not exists platform_payout_records_business_idx
  on public.platform_payout_records (business_id, initiated_at desc);
create index if not exists platform_payout_records_status_idx
  on public.platform_payout_records (status, initiated_at desc);
create unique index if not exists platform_payout_records_bachs_payout_uidx
  on public.platform_payout_records (bachs_payout_id)
  where bachs_payout_id is not null;
create unique index if not exists platform_payout_records_paystack_transfer_uidx
  on public.platform_payout_records (paystack_transfer_code)
  where paystack_transfer_code is not null;
alter table public.platform_payout_records enable row level security;

drop function if exists public.admin_list_studios();

create or replace function public.admin_list_studios()
returns table (
  business_id text,
  slug text,
  business_name text,
  owner_name text,
  email text,
  phone text,
  location text,
  paystack_subaccount_code text,
  settlement_bank text,
  account_number text,
  account_name text,
  fee_share_percent numeric,
  platform_fee_percent numeric,
  fee_bearer text,
  pricing_plan text,
  subscription_status text,
  subscription_current_period_end timestamptz,
  lifecycle_status text,
  suspension_reason text,
  suspended_at timestamptz,
  verification_status text,
  verification_note text,
  verified_at timestamptz,
  appointment_count bigint,
  gross_volume numeric
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'operations', 'finance', 'support']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
  select b.business_id, b.slug, b.business_name, b.owner_name, b.email, b.phone,
    b.location, b.paystack_subaccount_code, b.settlement_bank, b.account_number, b.account_name,
    b.fee_share_percent, b.platform_fee_percent, b.fee_bearer,
    b.pricing_plan, b.subscription_status, b.subscription_current_period_end,
    b.lifecycle_status, b.suspension_reason, b.suspended_at, b.verification_status,
    b.verification_note, b.verified_at,
    coalesce(ap.appointment_count, 0)::bigint,
    coalesce(ap.gross_volume, 0)::numeric
  from public.businesses b
  left join (
    select a.business_id, count(*)::bigint appointment_count,
      coalesce(sum(a.amount) filter (where a.payment_status = 'paid'), 0)::numeric gross_volume
    from public.appointments a group by a.business_id
  ) ap on ap.business_id = b.business_id
  order by b.created_at desc;
end;
$$;

create or replace function public.admin_set_studio_lifecycle(
  p_business_id text,
  p_lifecycle_status text,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.businesses%rowtype;
  actor_email text;
begin
  if not public.admin_has_access(array['superadmin', 'operations']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_lifecycle_status not in ('active', 'suspended') then
    raise exception 'Invalid lifecycle status';
  end if;
  select b.* into before_row from public.businesses b where b.business_id = p_business_id for update;
  if not found then raise exception 'Studio not found'; end if;
  if p_lifecycle_status = 'suspended' and nullif(btrim(coalesce(p_reason,'')), '') is null then
    raise exception 'A suspension reason is required';
  end if;

  select u.email::text into actor_email from auth.users u where u.id = auth.uid();
  update public.businesses set
    lifecycle_status = p_lifecycle_status,
    suspension_reason = case when p_lifecycle_status = 'suspended' then btrim(p_reason) else null end,
    suspended_at = case when p_lifecycle_status = 'suspended' then now() else null end,
    suspended_by = case when p_lifecycle_status = 'suspended' then auth.uid() else null end,
    updated_at = now()
  where business_id = p_business_id;

  insert into public.platform_audit_logs(event_type, actor_id, actor_email, entity_type, entity_id, summary, details)
  values (
    'studio_lifecycle_updated', auth.uid(), coalesce(actor_email, 'Unknown admin'), 'business', p_business_id,
    initcap(p_lifecycle_status) || ' studio ' || before_row.business_name || '.',
    jsonb_build_object('before', before_row.lifecycle_status, 'after', p_lifecycle_status, 'reason', p_reason)
  );
end;
$$;

create or replace function public.admin_set_studio_verification(
  p_business_id text,
  p_verification_status text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare before_row public.businesses%rowtype; actor_email text;
begin
  if not public.admin_has_access(array['superadmin', 'operations', 'support']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_verification_status not in ('pending', 'under_review', 'verified', 'rejected') then
    raise exception 'Invalid verification status';
  end if;
  select b.* into before_row from public.businesses b where b.business_id = p_business_id for update;
  if not found then raise exception 'Studio not found'; end if;
  select u.email::text into actor_email from auth.users u where u.id = auth.uid();
  update public.businesses set
    verification_status = p_verification_status,
    verification_note = nullif(btrim(coalesce(p_note,'')), ''),
    verified_at = case when p_verification_status = 'verified' then now() else null end,
    verified_by = case when p_verification_status = 'verified' then auth.uid() else null end,
    updated_at = now()
  where business_id = p_business_id;
  insert into public.platform_audit_logs(event_type, actor_id, actor_email, entity_type, entity_id, summary, details)
  values (
    'studio_verification_updated', auth.uid(), coalesce(actor_email, 'Unknown admin'), 'business', p_business_id,
    'Changed verification status for ' || before_row.business_name || ' to ' || p_verification_status || '.',
    jsonb_build_object('before', before_row.verification_status, 'after', p_verification_status, 'note', p_note)
  );
end;
$$;

drop function if exists public.admin_search_bookings(text, text, text, integer, integer);

create or replace function public.admin_search_bookings(
  p_search text default null,
  p_payment_status text default 'all',
  p_outcome text default 'all',
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  booking_id text, payment_reference text, business_id text, business_name text,
  client_name text, client_email text, client_phone text, amount integer,
  deposit_paid_kobo integer, payment_status text, payment_method text, payment_outcome text,
  payment_outcome_note text, booking_status text, appointment_date date,
  created_at timestamptz, total_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations', 'support']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 then
    raise exception 'Invalid booking page';
  end if;
  return query
  select a.id, a.payment_reference, b.business_id, b.business_name, a.client_name,
    a.client_email, a.client_phone, a.amount, a.deposit_paid_kobo, a.payment_status,
    a.payment_method, a.payment_outcome, a.payment_outcome_note, a.status, a.appointment_date, a.created_at,
    count(*) over()::bigint
  from public.appointments a join public.businesses b on b.business_id = a.business_id
  where (p_payment_status = 'all' or a.payment_status = p_payment_status)
    and (p_outcome = 'all' or a.payment_outcome = p_outcome)
    and (nullif(btrim(p_search), '') is null or
      a.id ilike '%' || btrim(p_search) || '%' or
      coalesce(a.payment_reference,'') ilike '%' || btrim(p_search) || '%' or
      b.business_name ilike '%' || btrim(p_search) || '%' or
      a.client_name ilike '%' || btrim(p_search) || '%' or
      coalesce(a.client_email,'') ilike '%' || btrim(p_search) || '%' or
      a.client_phone ilike '%' || btrim(p_search) || '%')
  order by a.created_at desc limit p_limit offset p_offset;
end;
$$;

create or replace function public.admin_update_payment_outcome(
  p_booking_id text,
  p_outcome text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare before_row public.appointments%rowtype; actor_email text;
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_outcome not in ('normal', 'refund_pending', 'refunded', 'disputed', 'chargeback') then
    raise exception 'Invalid payment outcome';
  end if;
  select a.* into before_row from public.appointments a where a.id = p_booking_id for update;
  if not found then raise exception 'Booking not found'; end if;
  select u.email::text into actor_email from auth.users u where u.id = auth.uid();
  update public.appointments set payment_outcome = p_outcome,
    payment_outcome_note = nullif(btrim(coalesce(p_note,'')), ''),
    payment_outcome_updated_at = now(), payment_outcome_updated_by = auth.uid()
  where id = p_booking_id;
  insert into public.platform_audit_logs(event_type, actor_id, actor_email, entity_type, entity_id, summary, details)
  values (
    'payment_outcome_updated', auth.uid(), coalesce(actor_email, 'Unknown admin'), 'booking', p_booking_id,
    'Changed payment outcome to ' || p_outcome || '.',
    jsonb_build_object('before', before_row.payment_outcome, 'after', p_outcome, 'note', p_note)
  );
end;
$$;

create or replace function public.admin_list_platform_admins()
returns table (
  admin_id uuid, email text, role text, requires_2fa boolean,
  last_seen_at timestamptz, created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return query select pa.id, pa.email, pa.role, pa.requires_2fa, pa.last_seen_at, pa.created_at
    from public.platform_admins pa order by pa.created_at desc;
end;
$$;

create or replace function public.admin_set_platform_admin_role(
  p_admin_id uuid,
  p_role text,
  p_requires_2fa boolean default true
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare before_row public.platform_admins%rowtype; actor_email text;
begin
  if not public.admin_has_access(array['superadmin']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_admin_id = auth.uid() then raise exception 'You cannot change your own admin role'; end if;
  if p_role not in ('superadmin', 'finance', 'operations', 'support', 'auditor') then
    raise exception 'Invalid admin role';
  end if;
  select pa.* into before_row from public.platform_admins pa where pa.id = p_admin_id for update;
  if not found then raise exception 'Admin not found'; end if;
  select u.email::text into actor_email from auth.users u where u.id = auth.uid();
  update public.platform_admins set role = p_role, requires_2fa = p_requires_2fa, updated_at = now()
  where id = p_admin_id;
  insert into public.platform_audit_logs(event_type, actor_id, actor_email, entity_type, entity_id, summary, details)
  values (
    'platform_admin_role_updated', auth.uid(), coalesce(actor_email, 'Unknown admin'), 'platform_admin', p_admin_id::text,
    'Changed admin role to ' || p_role || '.', jsonb_build_object('before', before_row.role, 'after', p_role)
  );
end;
$$;

drop function if exists public.admin_list_payouts(text);

create or replace function public.admin_list_payouts(p_status text default 'all')
returns table (
  payout_id bigint, business_id text, business_name text,
  paystack_transfer_code text, paystack_reference text,
  amount_kobo integer, status text, failure_reason text, initiated_at timestamptz,
  completed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return query
  select p.id, p.business_id, b.business_name,
    p.paystack_transfer_code, p.paystack_reference, p.amount_kobo, p.status, p.failure_reason,
    p.initiated_at, p.completed_at
  from public.platform_payout_records p join public.businesses b on b.business_id = p.business_id
  where p_status = 'all' or p.status = p_status
  order by p.initiated_at desc;
end;
$$;

revoke all on function public.admin_list_studios() from public, anon;
grant execute on function public.admin_list_studios() to authenticated;
revoke all on function public.admin_set_studio_lifecycle(text, text, text) from public, anon;
grant execute on function public.admin_set_studio_lifecycle(text, text, text) to authenticated;
revoke all on function public.admin_set_studio_verification(text, text, text) from public, anon;
grant execute on function public.admin_set_studio_verification(text, text, text) to authenticated;
revoke all on function public.admin_search_bookings(text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_search_bookings(text, text, text, integer, integer) to authenticated;
revoke all on function public.admin_update_payment_outcome(text, text, text) from public, anon;
grant execute on function public.admin_update_payment_outcome(text, text, text) to authenticated;
revoke all on function public.admin_list_platform_admins() from public, anon;
grant execute on function public.admin_list_platform_admins() to authenticated;
revoke all on function public.admin_set_platform_admin_role(uuid, text, boolean) from public, anon;
grant execute on function public.admin_set_platform_admin_role(uuid, text, boolean) to authenticated;
revoke all on function public.admin_list_payouts(text) from public, anon;
grant execute on function public.admin_list_payouts(text) to authenticated;

create or replace function public.admin_update_payout(
  p_payout_id bigint,
  p_status text,
  p_failure_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare before_row public.platform_payout_records%rowtype; actor_email text;
begin
  if not public.admin_has_access(array['superadmin', 'finance']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_status not in ('pending', 'processing', 'successful', 'failed', 'reversed') then
    raise exception 'Invalid payout status';
  end if;
  select p.* into before_row from public.platform_payout_records p where p.id = p_payout_id for update;
  if not found then raise exception 'Payout record not found'; end if;
  select u.email::text into actor_email from auth.users u where u.id = auth.uid();
  update public.platform_payout_records set
    status = p_status,
    failure_reason = nullif(btrim(coalesce(p_failure_reason,'')), ''),
    completed_at = case when p_status in ('successful','failed','reversed') then now() else null end,
    updated_by = auth.uid(),
    updated_at = now()
  where id = p_payout_id;
  insert into public.platform_audit_logs(event_type, actor_id, actor_email, entity_type, entity_id, summary, details)
  values (
    'payout_status_updated', auth.uid(), coalesce(actor_email, 'Unknown admin'), 'payout', p_payout_id::text,
    'Changed payout status to ' || p_status || '.', 
    jsonb_build_object('before', before_row.status, 'after', p_status, 'failure_reason', p_failure_reason)
  );
end;
$$;

revoke all on function public.admin_update_payout(bigint, text, text) from public, anon;
grant execute on function public.admin_update_payout(bigint, text, text) to authenticated;

create table if not exists public.platform_refund_records (
  id bigint generated always as identity primary key,
  booking_id text not null,
  payment_reference text not null,
  bachs_refund_id text,
  bachs_reference text,
  paystack_refund_reference text,
  amount_kobo integer not null check (amount_kobo >= 0),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'successful', 'failed', 'reversed')),
  failure_reason text,
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.platform_refund_records
  add column if not exists payment_reference text,
  add column if not exists bachs_refund_id text,
  add column if not exists bachs_reference text,
  add column if not exists paystack_refund_reference text;

create unique index if not exists platform_refund_records_bachs_refund_uidx
  on public.platform_refund_records (bachs_refund_id)
  where bachs_refund_id is not null;
create unique index if not exists platform_refund_records_bachs_reference_uidx
  on public.platform_refund_records (bachs_reference)
  where bachs_reference is not null;
create unique index if not exists platform_refund_records_paystack_refund_uidx
  on public.platform_refund_records (paystack_refund_reference)
  where paystack_refund_reference is not null;
create index if not exists platform_refund_records_booking_idx
  on public.platform_refund_records (booking_id, requested_at desc);
alter table public.platform_refund_records enable row level security;

create table if not exists public.platform_webhook_events (
  event_id text primary key,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz not null default now()
);

alter table public.platform_webhook_events enable row level security;
revoke all on public.platform_webhook_events from public, anon, authenticated;
grant all on public.platform_webhook_events to service_role;

drop function if exists public.admin_get_refund_booking(text);

create or replace function public.admin_get_refund_booking(p_booking_id text)
returns table (
  booking_id text,
  business_id text,
  business_name text,
  payment_reference text,
  amount_kobo integer,
  payment_status text,
  payment_outcome text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  return query
  select a.id, b.business_id, b.business_name, a.payment_reference,
    a.deposit_paid_kobo, a.payment_status, a.payment_outcome
  from public.appointments a
  join public.businesses b on b.business_id = a.business_id
  where a.id = p_booking_id
    and a.payment_status = 'paid'
    and nullif(a.payment_reference, '') is not null;
end;
$$;

revoke all on function public.admin_get_refund_booking(text) from public, anon;
grant execute on function public.admin_get_refund_booking(text) to authenticated;

drop function if exists public.admin_prepare_refund(text, integer);
drop function if exists public.admin_prepare_refund(text, integer, text);

create or replace function public.admin_prepare_refund(
  p_booking_id text,
  p_amount_kobo integer default null
)
returns table (
  refund_id bigint,
  payment_reference text,
  amount_kobo integer,
  paystack_reference text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  booking_row public.appointments%rowtype;
  already_reserved bigint;
  requested_amount integer;
  created_refund_id bigint;
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'operations']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_amount_kobo is not null and p_amount_kobo <= 0 then
    raise exception 'Refund amount must be a positive whole number in kobo';
  end if;

  select a.* into booking_row
  from public.appointments a
  where a.id = p_booking_id and a.payment_status = 'paid'
    and nullif(a.payment_reference, '') is not null
  for update;
  if not found then raise exception 'Paid booking not found'; end if;
  select coalesce(sum(r.amount_kobo), 0)::bigint into already_reserved
  from public.platform_refund_records r
  where r.booking_id = p_booking_id
    and r.status in ('pending', 'processing', 'successful');

  requested_amount := coalesce(p_amount_kobo, booking_row.deposit_paid_kobo - already_reserved::integer);
  if requested_amount <= 0
    or requested_amount::bigint + already_reserved > booking_row.deposit_paid_kobo then
    raise exception 'Refund amount exceeds the remaining refundable deposit';
  end if;

  insert into public.platform_refund_records (
    booking_id, payment_reference, amount_kobo, status, requested_by
  ) values (
    p_booking_id, booking_row.payment_reference, requested_amount, 'pending', auth.uid()
  ) returning id into created_refund_id;

  return query select created_refund_id, booking_row.payment_reference, requested_amount,
    booking_row.payment_reference;
end;
$$;
revoke all on function public.admin_prepare_refund(text, integer) from public, anon;
grant execute on function public.admin_prepare_refund(text, integer) to authenticated;

-- =========================================================================
-- OPERATIONAL GROWTH: SUPPORT, CUSTOMER CARE, REPORTS AND ADMIN LIFECYCLE
-- =========================================================================

alter table public.platform_admins
  add column if not exists is_active boolean not null default true;

alter table public.platform_webhook_events
  add column if not exists processing_status text not null default 'processed'
    check (processing_status in ('processing', 'processed', 'failed')),
  add column if not exists error_message text,
  add column if not exists attempt_count integer not null default 1,
  add column if not exists last_attempt_at timestamptz not null default now();

create index if not exists platform_webhook_events_status_idx
  on public.platform_webhook_events (processing_status, last_attempt_at desc);

create table if not exists public.platform_support_tickets (
  id bigint generated always as identity primary key,
  subject text not null,
  description text not null,
  category text not null default 'general'
    check (category in ('general', 'booking', 'payment', 'payout', 'verification', 'account')),
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'open'
    check (status in ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
  business_id text references public.businesses(business_id) on delete cascade,
  customer_name text,
  customer_email text,
  customer_phone text,
  assigned_admin_id uuid references public.platform_admins(id) on delete set null,
  resolution text,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists platform_support_tickets_status_idx
  on public.platform_support_tickets (status, priority, created_at desc);
create index if not exists platform_support_tickets_business_idx
  on public.platform_support_tickets (business_id, created_at desc);
alter table public.admin_notifications
  drop constraint if exists admin_notifications_business_id_fkey;
alter table public.admin_notifications
  add constraint admin_notifications_business_id_fkey
  foreign key (business_id) references public.businesses(business_id) on delete cascade;
alter table public.platform_support_tickets
  drop constraint if exists platform_support_tickets_business_id_fkey;
alter table public.platform_support_tickets
  add constraint platform_support_tickets_business_id_fkey
  foreign key (business_id) references public.businesses(business_id) on delete cascade;

-- Remove support records left behind by deleted demo business owners.
with orphaned_tickets as (
  select t.id
  from public.platform_support_tickets t
  left join public.businesses b on b.business_id = t.business_id
  where (t.business_id is not null and b.business_id is null)
     or (t.business_id is null and t.created_by is null)
)
delete from public.admin_notifications n
using orphaned_tickets o
where n.event_type = 'support_ticket'
  and n.related_id = o.id::text;

delete from public.platform_support_tickets t
where (t.business_id is not null
       and not exists (
         select 1
         from public.businesses b
         where b.business_id = t.business_id
       ))
   or (t.business_id is null and t.created_by is null);

delete from public.admin_notifications n
where n.event_type = 'support_ticket'
  and (
    (n.business_id is not null
     and not exists (
       select 1
       from public.businesses b
       where b.business_id = n.business_id
     ))
    or (
      n.business_id is null
      and not exists (
        select 1
        from public.platform_support_tickets t
        where t.id::text = n.related_id
      )
    )
  );

alter table public.platform_support_tickets enable row level security;
revoke all on public.platform_support_tickets from public, anon, authenticated;

create table if not exists public.platform_customer_restrictions (
  id bigint generated always as identity primary key,
  business_id text not null references public.businesses(business_id) on delete cascade,
  client_phone text,
  client_email text,
  reason text not null,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (nullif(btrim(coalesce(client_phone, '')), '') is not null
    or nullif(btrim(coalesce(client_email, '')), '') is not null)
);

create unique index if not exists platform_customer_restrictions_phone_uidx
  on public.platform_customer_restrictions (business_id, client_phone)
  where client_phone is not null;
create unique index if not exists platform_customer_restrictions_email_uidx
  on public.platform_customer_restrictions (business_id, lower(client_email))
  where client_email is not null;
alter table public.platform_customer_restrictions enable row level security;
revoke all on public.platform_customer_restrictions from public, anon, authenticated;

create or replace function public.prevent_restricted_customer_booking()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.platform_customer_restrictions r
    where r.business_id = new.business_id
      and r.is_active
      and (
        (r.client_phone is not null and r.client_phone = new.client_phone)
        or (r.client_email is not null and lower(r.client_email) = lower(new.client_email))
      )
  ) then
    raise exception 'This customer is unable to book with this studio. Please contact support.';
  end if;
  return new;
end;
$$;

drop trigger if exists appointments_prevent_restricted_customer on public.appointments;
create trigger appointments_prevent_restricted_customer
  before insert on public.appointments
  for each row execute function public.prevent_restricted_customer_booking();

create table if not exists public.platform_financial_reports (
  id bigint generated always as identity primary key,
  period_start date not null,
  period_end date not null,
  booking_count bigint not null default 0,
  paid_booking_count bigint not null default 0,
  gross_booking_value integer not null default 0,
  deposits_collected_kobo bigint not null default 0,
  refunds_kobo bigint not null default 0,
  successful_payouts_kobo bigint not null default 0,
  failed_payout_count bigint not null default 0,
  generated_by uuid references auth.users(id) on delete set null,
  generated_at timestamptz not null default now(),
  unique (period_start, period_end),
  check (period_end >= period_start)
);
alter table public.platform_financial_reports enable row level security;
revoke all on public.platform_financial_reports from public, anon, authenticated;

create or replace function public.admin_create_support_ticket(
  p_subject text,
  p_description text,
  p_category text default 'general',
  p_priority text default 'normal',
  p_business_id text default null,
  p_customer_name text default null,
  p_customer_email text default null,
  p_customer_phone text default null,
  p_assigned_admin_id uuid default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare ticket_id bigint;
begin
  if not public.admin_has_access(array['superadmin', 'operations', 'support']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_subject, ''))) not between 3 and 160
    or length(btrim(coalesce(p_description, ''))) not between 3 and 5000
    or p_category is null or p_category not in ('general', 'booking', 'payment', 'payout', 'verification', 'account')
    or p_priority is null or p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'Invalid support ticket details';
  end if;
  if p_business_id is not null and not exists (
    select 1 from public.businesses b where b.business_id = p_business_id
  ) then raise exception 'Studio not found'; end if;
  if p_assigned_admin_id is not null and not exists (
    select 1 from public.platform_admins pa where pa.id = p_assigned_admin_id and pa.is_active
  ) then raise exception 'Assigned admin is unavailable'; end if;

  insert into public.platform_support_tickets (
    subject, description, category, priority, business_id,
    customer_name, customer_email, customer_phone, assigned_admin_id, created_by
  ) values (
    btrim(p_subject), btrim(p_description), p_category, p_priority, p_business_id,
    nullif(btrim(coalesce(p_customer_name, '')), ''),
    nullif(btrim(coalesce(p_customer_email, '')), ''),
    nullif(btrim(coalesce(p_customer_phone, '')), ''),
    p_assigned_admin_id, auth.uid()
  ) returning id into ticket_id;

  if p_business_id is not null then
    insert into public.notifications (id, business_id, title, message, type)
    values (
      'ticket-' || ticket_id::text || '-' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint::text,
      p_business_id,
      'Support ticket #' || ticket_id::text,
      btrim(p_subject) || ' (' || p_priority || ' priority)',
      'alert'
    );
  end if;

  return ticket_id;
end;
$$;

create or replace function public.admin_list_support_tickets(
  p_status text default 'all',
  p_search text default null
)
returns table (
  ticket_id bigint, subject text, description text, category text, priority text,
  status text, business_id text, business_name text, customer_name text,
  customer_email text, customer_phone text, assigned_admin_id uuid,
  assigned_admin_email text, resolution text, created_at timestamptz,
  updated_at timestamptz, total_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'operations', 'support', 'auditor']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('all', 'open', 'in_progress', 'waiting', 'resolved', 'closed') then
    raise exception 'Invalid ticket status';
  end if;
  return query
  select t.id, t.subject, t.description, t.category, t.priority, t.status, t.business_id,
    b.business_name, t.customer_name, t.customer_email, t.customer_phone,
    t.assigned_admin_id, pa.email, t.resolution, t.created_at, t.updated_at,
    count(*) over()::bigint
  from public.platform_support_tickets t
  left join public.businesses b on b.business_id = t.business_id
  left join public.platform_admins pa on pa.id = t.assigned_admin_id
  where (p_status = 'all' or t.status = p_status)
    and (nullif(btrim(p_search), '') is null
      or t.subject ilike '%' || btrim(p_search) || '%'
      or coalesce(t.customer_email, '') ilike '%' || btrim(p_search) || '%'
      or coalesce(t.customer_phone, '') ilike '%' || btrim(p_search) || '%'
      or coalesce(b.business_name, '') ilike '%' || btrim(p_search) || '%')
  order by case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end,
    t.updated_at desc
  limit 500;
end;
$$;

create or replace function public.admin_update_support_ticket(
  p_ticket_id bigint,
  p_status text,
  p_priority text,
  p_assigned_admin_id uuid,
  p_resolution text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.platform_support_tickets%rowtype;
  actor_email text;
begin
  if not public.admin_has_access(array['superadmin', 'operations', 'support']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('open', 'in_progress', 'waiting', 'resolved', 'closed')
    or p_priority is null or p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'Invalid ticket update';
  end if;
  if p_assigned_admin_id is not null and not exists (
    select 1 from public.platform_admins pa where pa.id = p_assigned_admin_id and pa.is_active
  ) then raise exception 'Assigned admin is unavailable'; end if;
  select t.* into before_row from public.platform_support_tickets t where t.id = p_ticket_id for update;
  if not found then raise exception 'Ticket not found'; end if;
  select u.email::text into actor_email from auth.users u where u.id = auth.uid();
  update public.platform_support_tickets set
    status = p_status, priority = p_priority, assigned_admin_id = p_assigned_admin_id,
    resolution = nullif(btrim(coalesce(p_resolution, '')), ''),
    updated_by = auth.uid(), updated_at = now(),
    resolved_at = case when p_status in ('resolved', 'closed') then coalesce(resolved_at, now()) else null end
  where id = p_ticket_id;

  if before_row.business_id is not null and (
    before_row.status is distinct from p_status
    or before_row.resolution is distinct from nullif(btrim(coalesce(p_resolution, '')), '')
  ) then
    insert into public.notifications (id, business_id, title, message, type)
    values (
      'ticket-upd-' || p_ticket_id::text || '-' || floor(extract(epoch from clock_timestamp()) * 1000)::bigint::text,
      before_row.business_id,
      case
        when p_status in ('resolved', 'closed') then 'Support ticket #' || p_ticket_id::text || ' ' || p_status
        else 'Support ticket #' || p_ticket_id::text || ' updated'
      end,
      before_row.subject || ' — Status: ' || replace(p_status, '_', ' ') ||
      case
        when nullif(btrim(coalesce(p_resolution, '')), '') is not null
          then '. ' || left(btrim(p_resolution), 160)
        else ''
      end,
      'alert'
    );
  end if;

  insert into public.platform_audit_logs(event_type, actor_id, actor_email, entity_type, entity_id, summary, details)
  values ('support_ticket_updated', auth.uid(), coalesce(actor_email, 'Unknown admin'), 'support_ticket',
    p_ticket_id::text, 'Updated support ticket: ' || before_row.subject || '.',
    jsonb_build_object('before_status', before_row.status, 'after_status', p_status,
      'before_priority', before_row.priority, 'after_priority', p_priority));
end;
$$;

create or replace function public.admin_search_customers(p_search text default null)
returns table (
  client_id text, business_id text, business_name text, customer_name text,
  email text, phone text, total_bookings integer, total_spent integer,
  last_visit date, is_restricted boolean, restriction_reason text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'operations', 'support', 'auditor']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return query
  select c.id, c.business_id, b.business_name, c.name, c.email, c.phone,
    c.total_bookings, c.total_spent, c.last_visit,
    exists (
      select 1 from public.platform_customer_restrictions r
      where r.business_id = c.business_id and r.is_active and (
        (r.client_phone is not null and r.client_phone = c.phone)
        or (r.client_email is not null and lower(r.client_email) = lower(c.email))
      )
    ),
    (select r.reason from public.platform_customer_restrictions r
      where r.business_id = c.business_id and r.is_active and (
        (r.client_phone is not null and r.client_phone = c.phone)
        or (r.client_email is not null and lower(r.client_email) = lower(c.email))
      ) order by r.created_at desc limit 1)
  from public.clients c join public.businesses b on b.business_id = c.business_id
  where nullif(btrim(p_search), '') is null
    or c.name ilike '%' || btrim(p_search) || '%'
    or c.email ilike '%' || btrim(p_search) || '%'
    or c.phone ilike '%' || btrim(p_search) || '%'
    or b.business_name ilike '%' || btrim(p_search) || '%'
  order by c.last_visit desc nulls last, c.name
  limit 500;
end;
$$;

create or replace function public.admin_set_customer_restriction(
  p_client_id text,
  p_business_id text,
  p_is_restricted boolean,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  client_row public.clients%rowtype;
  actor_email text;
begin
  if not public.admin_has_access(array['superadmin', 'operations', 'support']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_is_restricted is null then raise exception 'Restriction state is required'; end if;
  select c.* into client_row from public.clients c
  where c.id = p_client_id and c.business_id = p_business_id;
  if not found then raise exception 'Customer not found'; end if;
  if p_is_restricted then
    if nullif(btrim(coalesce(client_row.phone, '')), '') is null
      and nullif(btrim(coalesce(client_row.email, '')), '') is null then
      raise exception 'Customer has no phone number or email address to restrict';
    end if;
    if nullif(btrim(coalesce(p_reason, '')), '') is null then
      raise exception 'A restriction reason is required';
    end if;
  end if;
  select u.email::text into actor_email from auth.users u where u.id = auth.uid();
  if p_is_restricted then
    if nullif(btrim(client_row.phone), '') is not null then
      insert into public.platform_customer_restrictions(business_id, client_phone, reason, created_by)
      values (p_business_id, client_row.phone, btrim(p_reason), auth.uid())
      on conflict (business_id, client_phone) where client_phone is not null
      do update set reason = excluded.reason, is_active = true, created_by = auth.uid(), updated_at = now();
    end if;
    if nullif(btrim(client_row.email), '') is not null then
      insert into public.platform_customer_restrictions(business_id, client_email, reason, created_by)
      values (p_business_id, lower(client_row.email), btrim(p_reason), auth.uid())
      on conflict (business_id, lower(client_email)) where client_email is not null
      do update set reason = excluded.reason, is_active = true, created_by = auth.uid(), updated_at = now();
    end if;
  else
    update public.platform_customer_restrictions set is_active = false, updated_at = now()
    where business_id = p_business_id and (
      (client_phone is not null and client_phone = client_row.phone)
      or (client_email is not null and lower(client_email) = lower(client_row.email))
    );
  end if;
  insert into public.platform_audit_logs(event_type, actor_id, actor_email, entity_type, entity_id, summary, details)
  values ('customer_restriction_updated', auth.uid(), coalesce(actor_email, 'Unknown admin'), 'client',
    p_client_id, case when p_is_restricted then 'Restricted customer booking access.' else 'Restored customer booking access.' end,
    jsonb_build_object('business_id', p_business_id, 'restricted', p_is_restricted, 'reason', p_reason));
end;
$$;

create or replace function public.admin_list_reports(p_limit integer default 100)
returns table (
  report_id bigint, period_start date, period_end date, booking_count bigint,
  paid_booking_count bigint, gross_booking_value integer, deposits_collected_kobo bigint,
  refunds_kobo bigint, successful_payouts_kobo bigint, failed_payout_count bigint,
  generated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'finance', 'auditor']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then raise exception 'Invalid report limit'; end if;
  return query select r.id, r.period_start, r.period_end, r.booking_count, r.paid_booking_count,
    r.gross_booking_value, r.deposits_collected_kobo, r.refunds_kobo,
    r.successful_payouts_kobo, r.failed_payout_count, r.generated_at
  from public.platform_financial_reports r order by r.period_start desc limit p_limit;
end;
$$;

create or replace function public.admin_generate_financial_report(p_start date, p_end date)
returns table (
  report_id bigint, period_start date, period_end date, booking_count bigint,
  paid_booking_count bigint, gross_booking_value integer, deposits_collected_kobo bigint,
  refunds_kobo bigint, successful_payouts_kobo bigint, failed_payout_count bigint,
  generated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  report_row public.platform_financial_reports%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role'
    and not public.admin_has_access(array['superadmin', 'finance']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 366 then
    raise exception 'Report period must be valid and no longer than 367 days';
  end if;

  insert into public.platform_financial_reports (
    period_start, period_end, booking_count, paid_booking_count, gross_booking_value,
    deposits_collected_kobo, refunds_kobo, successful_payouts_kobo, failed_payout_count, generated_by
  )
  select p_start, p_end,
    (select count(*) from public.appointments a where a.appointment_date between p_start and p_end),
    (select count(*) from public.appointments a where a.appointment_date between p_start and p_end and a.payment_status = 'paid'),
    coalesce((select sum(a.amount) from public.appointments a where a.appointment_date between p_start and p_end and a.payment_status = 'paid'), 0)::integer,
    coalesce((select sum(a.deposit_paid_kobo) from public.appointments a where a.appointment_date between p_start and p_end and a.payment_status = 'paid'), 0)::bigint,
    coalesce((select sum(r.amount_kobo) from public.platform_refund_records r join public.appointments a on a.id = r.booking_id
      where a.appointment_date between p_start and p_end and r.status = 'successful'), 0)::bigint,
    coalesce((select sum(p.amount_kobo) from public.platform_payout_records p where p.initiated_at::date between p_start and p_end and p.status = 'successful'), 0)::bigint,
    (select count(*) from public.platform_payout_records p where p.initiated_at::date between p_start and p_end and p.status = 'failed'),
    actor_id
  on conflict (period_start, period_end) do update set
    booking_count = excluded.booking_count,
    paid_booking_count = excluded.paid_booking_count,
    gross_booking_value = excluded.gross_booking_value,
    deposits_collected_kobo = excluded.deposits_collected_kobo,
    refunds_kobo = excluded.refunds_kobo,
    successful_payouts_kobo = excluded.successful_payouts_kobo,
    failed_payout_count = excluded.failed_payout_count,
    generated_by = excluded.generated_by,
    generated_at = now()
  returning * into report_row;

  return query select report_row.id, report_row.period_start, report_row.period_end,
    report_row.booking_count, report_row.paid_booking_count, report_row.gross_booking_value,
    report_row.deposits_collected_kobo, report_row.refunds_kobo,
    report_row.successful_payouts_kobo, report_row.failed_payout_count, report_row.generated_at;
end;
$$;

create or replace function public.admin_list_webhook_events(p_limit integer default 100)
returns table (
  event_id text, event_type text, processing_status text, error_message text,
  attempt_count integer, last_attempt_at timestamptz, payload jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin', 'operations', 'finance', 'auditor']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then raise exception 'Invalid webhook event limit'; end if;
  return query select e.event_id, e.event_type, e.processing_status, e.error_message,
    e.attempt_count, e.last_attempt_at, e.payload
  from public.platform_webhook_events e order by e.last_attempt_at desc limit p_limit;
end;
$$;

create or replace function public.admin_set_platform_admin_active(p_admin_id uuid, p_is_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.platform_admins%rowtype;
  actor_email text;
begin
  if not public.admin_has_access(array['superadmin']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if p_admin_id = auth.uid() then raise exception 'You cannot deactivate your own account'; end if;
  select pa.* into before_row from public.platform_admins pa where pa.id = p_admin_id for update;
  if not found then raise exception 'Admin not found'; end if;
  if not p_is_active and before_row.role = 'superadmin' and before_row.is_active
    and (select count(*) from public.platform_admins pa where pa.role = 'superadmin' and pa.is_active) <= 1 then
    raise exception 'At least one active superadmin must remain';
  end if;
  select u.email::text into actor_email from auth.users u where u.id = auth.uid();
  update public.platform_admins set is_active = p_is_active, updated_at = now() where id = p_admin_id;
  insert into public.platform_audit_logs(event_type, actor_id, actor_email, entity_type, entity_id, summary, details)
  values ('platform_admin_access_updated', auth.uid(), coalesce(actor_email, 'Unknown admin'),
    'platform_admin', p_admin_id::text, case when p_is_active then 'Reactivated admin account.' else 'Deactivated admin account.' end,
    jsonb_build_object('email', before_row.email, 'role', before_row.role,
      'before_active', before_row.is_active, 'after_active', p_is_active));
end;
$$;

create or replace function public.admin_get_login_policy()
returns table (role text, requires_2fa boolean, is_active boolean)
language sql
security definer
set search_path = ''
as $$
  select pa.role, pa.requires_2fa, pa.is_active
  from public.platform_admins pa
  where pa.id = auth.uid()
$$;

create or replace function public.admin_mark_last_seen()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.platform_admins set last_seen_at = now()
  where id = auth.uid() and is_active;
  if not found then raise exception 'Active admin account not found' using errcode = '42501'; end if;
end;
$$;

revoke all on function public.admin_create_support_ticket(text, text, text, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.admin_create_support_ticket(text, text, text, text, text, text, text, text, uuid) to authenticated;
revoke all on function public.admin_list_support_tickets(text, text) from public, anon;
grant execute on function public.admin_list_support_tickets(text, text) to authenticated;
revoke all on function public.admin_update_support_ticket(bigint, text, text, uuid, text) from public, anon;
grant execute on function public.admin_update_support_ticket(bigint, text, text, uuid, text) to authenticated;
revoke all on function public.admin_search_customers(text) from public, anon;
grant execute on function public.admin_search_customers(text) to authenticated;
revoke all on function public.admin_set_customer_restriction(text, text, boolean, text) from public, anon;
grant execute on function public.admin_set_customer_restriction(text, text, boolean, text) to authenticated;
revoke all on function public.admin_list_reports(integer) from public, anon;
grant execute on function public.admin_list_reports(integer) to authenticated;
revoke all on function public.admin_generate_financial_report(date, date) from public, anon;
grant execute on function public.admin_generate_financial_report(date, date) to authenticated, service_role;
revoke all on function public.admin_list_webhook_events(integer) from public, anon;
grant execute on function public.admin_list_webhook_events(integer) to authenticated;
revoke all on function public.admin_set_platform_admin_active(uuid, boolean) from public, anon;
grant execute on function public.admin_set_platform_admin_active(uuid, boolean) to authenticated;
revoke all on function public.admin_get_login_policy() from public, anon;
grant execute on function public.admin_get_login_policy() to authenticated;
revoke all on function public.admin_mark_last_seen() from public, anon;
grant execute on function public.admin_mark_last_seen() to authenticated;

create or replace function public.admin_list_platform_admins_v2()
returns table (
  admin_id uuid, email text, role text, requires_2fa boolean,
  last_seen_at timestamptz, created_at timestamptz, is_active boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.admin_has_access(array['superadmin']) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return query select pa.id, pa.email, pa.role, pa.requires_2fa, pa.last_seen_at, pa.created_at, pa.is_active
    from public.platform_admins pa order by pa.created_at desc;
end;
$$;
revoke all on function public.admin_list_platform_admins_v2() from public, anon;
grant execute on function public.admin_list_platform_admins_v2() to authenticated;

-- =========================================================================
-- BUSINESS OWNER SUPPORT TICKETS (SCOPED TO OWNER'S BUSINESS)
-- =========================================================================

create or replace function public.owner_list_support_tickets()
returns table (
  ticket_id bigint,
  subject text,
  description text,
  category text,
  priority text,
  status text,
  resolution text,
  created_at timestamptz,
  updated_at timestamptz,
  resolved_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select b.business_id into v_business_id
  from public.businesses b
  where b.owner_id = auth.uid();

  if v_business_id is null then
    return;
  end if;

  return query
  select t.id, t.subject, t.description, t.category, t.priority, t.status,
    t.resolution, t.created_at, t.updated_at, t.resolved_at
  from public.platform_support_tickets t
  where t.business_id = v_business_id
  order by t.updated_at desc
  limit 200;
end;
$$;

create or replace function public.owner_create_support_ticket(
  p_subject text,
  p_description text,
  p_category text default 'general',
  p_priority text default 'normal'
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business record;
  v_ticket_id bigint;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select b.business_id, b.business_name, b.owner_name, b.email, b.phone
  into v_business
  from public.businesses b
  where b.owner_id = auth.uid();

  if not found then
    raise exception 'Business profile not found' using errcode = '42501';
  end if;

  if length(btrim(coalesce(p_subject, ''))) not between 3 and 160
    or length(btrim(coalesce(p_description, ''))) not between 3 and 5000
    or p_category is null or p_category not in ('general', 'booking', 'payment', 'payout', 'verification', 'account')
    or p_priority is null or p_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'Invalid support ticket details';
  end if;

  insert into public.platform_support_tickets (
    subject, description, category, priority, business_id,
    customer_name, customer_email, customer_phone, created_by
  ) values (
    btrim(p_subject), btrim(p_description), p_category, p_priority, v_business.business_id,
    v_business.owner_name, v_business.email, nullif(btrim(coalesce(v_business.phone, '')), ''), auth.uid()
  ) returning id into v_ticket_id;

  insert into public.admin_notifications (
    event_type, title, message, business_id, related_id
  ) values (
    'support_ticket',
    'Support issue #' || v_ticket_id::text,
    v_business.business_name || ': ' || btrim(p_subject),
    v_business.business_id,
    v_ticket_id::text
  );

  return v_ticket_id;
end;
$$;

revoke all on function public.owner_list_support_tickets() from public, anon;
grant execute on function public.owner_list_support_tickets() to authenticated;
revoke all on function public.owner_create_support_ticket(text, text, text, text) from public, anon;
grant execute on function public.owner_create_support_ticket(text, text, text, text) to authenticated;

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
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'platform_refund_records'
      and column_name = 'paystack_reference'
  ) then
    execute 'update public.platform_refund_records
      set payment_reference = paystack_reference
      where payment_reference is null and paystack_reference is not null';
  end if;

  if exists (
    select 1 from public.platform_refund_records
    where payment_reference is null
  ) then
    raise exception 'Could not migrate all refund payment references; no legacy fields were removed.';
  end if;
end;
$$;

alter table public.platform_refund_records
  alter column payment_reference set not null;

drop index if exists public.appointments_paystack_reference_uidx;
drop index if exists public.appointments_balance_paystack_reference_uidx;
drop index if exists public.platform_payout_records_transfer_code_uidx;
drop index if exists public.platform_refund_records_paystack_ref_idx;
