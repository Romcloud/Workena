create table public.team_announcements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete restrict,
  title text not null check (char_length(trim(title)) between 1 and 160),
  body text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create index team_announcements_company_created_idx
  on public.team_announcements(company_id, created_at desc);

alter table public.team_announcements enable row level security;
revoke all on public.team_announcements from public, anon, authenticated;
grant select, insert on public.team_announcements to authenticated;

create policy "Company members read team announcements"
  on public.team_announcements for select to authenticated
  using ((select public.is_company_member(company_id)));

create policy "Managers and sales leads create team announcements"
  on public.team_announcements for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (
      (select public.can_manage_company(company_id))
      or exists (
        select 1
        from public.memberships membership
        where membership.company_id = team_announcements.company_id
          and membership.user_id = (select auth.uid())
          and membership.active
          and membership.is_sales_lead
      )
    )
  );

create table public.company_measurement_types (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  fields jsonb not null default '[]'::jsonb check (
    jsonb_typeof(fields) = 'array'
    and jsonb_array_length(fields) <= 30
    and pg_column_size(fields) <= 32768
  ),
  include_email boolean not null default true,
  include_phone boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, company_id)
);

create unique index company_measurement_types_company_name_idx
  on public.company_measurement_types(company_id, lower(trim(name)));

create index company_measurement_types_company_created_idx
  on public.company_measurement_types(company_id, created_at);

alter table public.company_measurement_types enable row level security;
revoke all on public.company_measurement_types from public, anon, authenticated;
grant select, insert, update, delete on public.company_measurement_types to authenticated;

create policy "Company members read measurement types"
  on public.company_measurement_types for select to authenticated
  using ((select public.is_company_member(company_id)));

create policy "Company owners manage measurement types"
  on public.company_measurement_types for all to authenticated
  using ((select public.is_company_owner(company_id)))
  with check ((select public.is_company_owner(company_id)));

create or replace function public.validate_company_measurement_type()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_field jsonb;
  v_option jsonb;
  v_seen_ids text[] := array[]::text[];
  v_seen_options text[];
begin
  if jsonb_typeof(new.fields) is distinct from 'array'
    or jsonb_array_length(new.fields) > 30
    or pg_column_size(new.fields) > 32768 then
    raise exception 'Každý typ môže obsahovať najviac 30 parametrov.';
  end if;

  for v_field in select value from jsonb_array_elements(new.fields)
  loop
    if jsonb_typeof(v_field) <> 'object'
      or coalesce(v_field ->> 'id', '') !~ '^[A-Za-z0-9_-]{1,64}$'
      or nullif(trim(v_field ->> 'label'), '') is null
      or char_length(v_field ->> 'label') > 80
      or coalesce(v_field ->> 'type', '') not in ('text', 'number', 'select', 'boolean')
      or coalesce(v_field ->> 'scope', '') not in ('measurement', 'window')
      or jsonb_typeof(v_field -> 'required') is distinct from 'boolean'
      or jsonb_typeof(v_field -> 'active') is distinct from 'boolean' then
      raise exception 'Skontrolujte názov, typ a umiestnenie každého parametra.';
    end if;
    if v_field ->> 'id' = any(v_seen_ids) then
      raise exception 'Identifikátory parametrov sa v type nesmú opakovať.';
    end if;
    v_seen_ids := array_append(v_seen_ids, v_field ->> 'id');

    if v_field ->> 'type' = 'select' then
      if jsonb_typeof(v_field -> 'options') is distinct from 'array'
        or jsonb_array_length(v_field -> 'options') = 0
        or jsonb_array_length(v_field -> 'options') > 50 then
        raise exception 'Každý výberový parameter musí mať 1 až 50 možností.';
      end if;
      v_seen_options := array[]::text[];
      for v_option in select value from jsonb_array_elements(v_field -> 'options')
      loop
        if jsonb_typeof(v_option) <> 'object'
          or nullif(trim(v_option ->> 'value'), '') is null
          or char_length(v_option ->> 'value') > 100
          or nullif(trim(v_option ->> 'label'), '') is null
          or char_length(v_option ->> 'label') > 100
          or v_option ->> 'value' = any(v_seen_options) then
          raise exception 'Skontrolujte hodnoty a popisy možností výberového parametra.';
        end if;
        v_seen_options := array_append(v_seen_options, v_option ->> 'value');
      end loop;
    end if;
  end loop;
  return new;
end;
$$;

create trigger company_measurement_types_validate
  before insert or update on public.company_measurement_types
  for each row execute function public.validate_company_measurement_type();

revoke all on function public.validate_company_measurement_type() from public, anon, authenticated;

insert into public.company_measurement_types(company_id, name, fields)
select company.id, 'Základné zameranie', coalesce(settings.fields, '[]'::jsonb)
from public.companies company
left join public.company_measurement_fields settings on settings.company_id = company.id
on conflict do nothing;

create or replace function public.create_default_company_measurement_type()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.company_measurement_types(company_id, name, fields)
  values (
    new.id,
    'Základné zameranie',
    coalesce((
      select settings.fields
      from public.company_measurement_fields settings
      where settings.company_id = new.id
    ), '[]'::jsonb)
  )
  on conflict do nothing;
  return new;
end;
$$;

create trigger companies_create_default_measurement_type
  after insert on public.companies
  for each row execute function public.create_default_company_measurement_type();

revoke all on function public.create_default_company_measurement_type() from public, anon, authenticated;

create or replace function public.save_measurement_custom_fields(
  p_measurement_id uuid,
  p_custom_fields jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_record public.work_order_measurements%rowtype;
  v_fields jsonb;
  v_type_id_text text;
  v_field jsonb;
  v_value jsonb;
  v_window_values jsonb;
  v_index integer;
  v_status text;
begin
  select * into v_record from public.work_order_measurements
    where id = p_measurement_id for update;
  if v_record.id is null or not (select public.is_company_member(v_record.company_id)) then
    raise exception 'Zameranie neexistuje alebo k nemu nemáte prístup.';
  end if;
  if v_record.work_order_id is not null then
    select status into v_status
      from public.work_orders
      where id = v_record.work_order_id and company_id = v_record.company_id;
    if v_status = 'DONE' then
      raise exception 'Zameranie dokončenej zákazky už nemožno upraviť.';
    end if;
    if not (select public.can_manage_company(v_record.company_id))
      and not exists (
        select 1 from public.work_order_assignees assignment
        where assignment.work_order_id = v_record.work_order_id
          and assignment.company_id = v_record.company_id
          and assignment.user_id = (select auth.uid())
          and assignment.accepted_at is not null and assignment.declined_at is null
      ) then
      raise exception 'Zameranie môže upraviť iba vedenie alebo prijatý pracovník zákazky.';
    end if;
  elsif not exists (
    select 1 from public.customers customer
    where customer.id = v_record.customer_id and customer.company_id = v_record.company_id
      and (
        (select public.can_view_all_customers(customer.company_id))
        or (customer.salesperson_id = (select auth.uid())
          and (select public.is_company_salesperson(customer.company_id, (select auth.uid()))))
      )
  ) then
    raise exception 'K zákazníkovi tohto zamerania nemáte prístup.';
  end if;

  if jsonb_typeof(p_custom_fields) is distinct from 'object'
    or jsonb_typeof(p_custom_fields -> 'configured') is distinct from 'boolean'
    or jsonb_typeof(p_custom_fields -> 'values') is distinct from 'object'
    or jsonb_typeof(p_custom_fields -> 'windows') is distinct from 'array'
    or jsonb_array_length(p_custom_fields -> 'windows') <> jsonb_array_length(v_record.windows)
    or pg_column_size(p_custom_fields) > 65536 then
    raise exception 'Skontrolujte vlastné parametre zamerania.';
  end if;

  v_type_id_text := nullif(p_custom_fields ->> 'type_id', '');
  if v_type_id_text is not null then
    if v_type_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Vyberte platný typ zamerania.';
    end if;
    select measurement_type.fields into v_fields
      from public.company_measurement_types measurement_type
      where measurement_type.id = v_type_id_text::uuid
        and measurement_type.company_id = v_record.company_id;
    if not found then
      raise exception 'Vybraný typ zamerania už nie je dostupný.';
    end if;
  else
    select fields into v_fields
      from public.company_measurement_fields
      where company_id = v_record.company_id;
  end if;
  v_fields := coalesce(v_fields, '[]'::jsonb);

  if p_custom_fields -> 'configured' = 'false'::jsonb
    and exists (
      select 1 from jsonb_array_elements(v_fields) field
      where coalesce((field ->> 'active')::boolean, true)
    ) then
    raise exception 'Pre tento typ zamerania sú nakonfigurované vlastné parametre.';
  end if;

  if p_custom_fields -> 'configured' = 'true'::jsonb then
    for v_field in select value from jsonb_array_elements(v_fields)
    loop
      if coalesce((v_field ->> 'active')::boolean, true) is false then
        continue;
      end if;
      if v_field ->> 'scope' = 'measurement' then
        v_value := p_custom_fields -> 'values' -> (v_field ->> 'id');
        if coalesce((v_field ->> 'required')::boolean, false)
          and (v_value is null or v_value = 'null'::jsonb or v_value = '""'::jsonb) then
          raise exception 'Vyplňte povinný parameter „%“.', v_field ->> 'label';
        end if;
        if v_value is not null and v_value <> 'null'::jsonb then
          if v_field ->> 'type' = 'boolean' and jsonb_typeof(v_value) <> 'boolean'
            or v_field ->> 'type' in ('text', 'number', 'select') and jsonb_typeof(v_value) <> 'string'
            or v_field ->> 'type' = 'number' and coalesce(v_value #>> '{}', '') !~ '^-?[0-9]+([.,][0-9]+)?$'
            or v_field ->> 'type' = 'text' and char_length(v_value #>> '{}') > 1000
            or v_field ->> 'type' = 'select' and not exists (
              select 1 from jsonb_array_elements(coalesce(v_field -> 'options', '[]'::jsonb)) as option_row(value)
              where option_row.value ->> 'value' = v_value #>> '{}'
            ) then
            raise exception 'Neplatná hodnota parametra „%“.', v_field ->> 'label';
          end if;
        end if;
      elsif v_field ->> 'scope' = 'window' then
        for v_index in 0..jsonb_array_length(p_custom_fields -> 'windows') - 1
        loop
          v_window_values := p_custom_fields -> 'windows' -> v_index;
          v_value := v_window_values -> (v_field ->> 'id');
          if coalesce((v_field ->> 'required')::boolean, false)
            and (v_value is null or v_value = 'null'::jsonb or v_value = '""'::jsonb) then
            raise exception 'Vyplňte povinný parameter „%“ pri každom okne/miestnosti.', v_field ->> 'label';
          end if;
          if v_value is not null and v_value <> 'null'::jsonb then
            if v_field ->> 'type' = 'boolean' and jsonb_typeof(v_value) <> 'boolean'
              or v_field ->> 'type' in ('text', 'number', 'select') and jsonb_typeof(v_value) <> 'string'
              or v_field ->> 'type' = 'number' and coalesce(v_value #>> '{}', '') !~ '^-?[0-9]+([.,][0-9]+)?$'
              or v_field ->> 'type' = 'text' and char_length(v_value #>> '{}') > 1000
              or v_field ->> 'type' = 'select' and not exists (
                select 1 from jsonb_array_elements(coalesce(v_field -> 'options', '[]'::jsonb)) as option_row(value)
                where option_row.value ->> 'value' = v_value #>> '{}'
              ) then
              raise exception 'Neplatná hodnota parametra „%“ pri okne/miestnosti.', v_field ->> 'label';
            end if;
          end if;
        end loop;
      end if;
    end loop;
  end if;

  update public.work_order_measurements
    set custom_fields = p_custom_fields
    where id = p_measurement_id;
end;
$$;

revoke all on function public.save_measurement_custom_fields(uuid, jsonb) from public, anon;
grant execute on function public.save_measurement_custom_fields(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
