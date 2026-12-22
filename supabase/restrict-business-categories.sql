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
    new.category = 'barbing'
    and lower(regexp_replace(new.name, '[^a-z]', '', 'g')) = 'barbing'
  ) or (
    new.category = 'spa'
    and lower(regexp_replace(new.name, '[^a-z]', '', 'g')) = 'spa'
  ) or (
    new.category = 'hair'
    and lower(regexp_replace(new.name, '[^a-z]', '', 'g')) = 'hairdressing'
  ) or (
    new.category = 'general'
    and length(trim(new.name)) > 0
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

drop trigger if exists enforce_service_category_allowlist on public.services;
create trigger enforce_service_category_allowlist
  before insert or update on public.services
  for each row execute function public.enforce_service_category_allowlist();
