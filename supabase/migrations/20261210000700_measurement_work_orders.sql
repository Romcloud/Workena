alter table public.work_orders
  add column performed_at timestamptz;

create or replace function public.create_measurement_customer_work_order(
  p_company_id uuid,
  p_salesperson_id uuid,
  p_customer_name text,
  p_location text,
  p_product text,
  p_contact_details text,
  p_control_type text,
  p_color text,
  p_box_type text,
  p_reveal_type text,
  p_side_panels boolean,
  p_controls text,
  p_controls_other text,
  p_windows jsonb,
  p_customer_email text,
  p_customer_phone text,
  p_custom_fields jsonb
)
returns table (
  customer_id uuid,
  measurement_id uuid,
  work_order_id uuid,
  customer_date date,
  customer_created_at timestamptz,
  customer_updated_at timestamptz,
  work_order_due_date date,
  performed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_measurement_id uuid;
  v_work_order_id uuid;
  v_customer_date date;
  v_customer_created_at timestamptz;
  v_customer_updated_at timestamptz;
  v_work_order_due_date date;
  v_performed_at timestamptz;
  v_plan text;
  v_title text;
  v_address text;
  v_description text;
begin
  if p_company_id is null or not (select public.is_company_member(p_company_id)) then
    raise exception 'Nemáte prístup k tejto spoločnosti.';
  end if;

  select company.plan into v_plan
    from public.companies company
    where company.id = p_company_id;
  if not found then
    raise exception 'Spoločnosť sa nenašla.';
  end if;
  if v_plan = 'BASIC' then
    raise exception 'Balík Basic neumožňuje vytvárať zákazky. Prejdite na balík Pro alebo Team.';
  end if;

  v_performed_at := now();
  v_work_order_due_date := (v_performed_at at time zone 'Europe/Bratislava')::date;
  v_title := left('Zameranie - ' || trim(p_customer_name), 140);
  v_address := case
    when char_length(trim(coalesce(p_location, ''))) between 2 and 250 then trim(p_location)
    else 'Neuvedené'
  end;
  v_description := 'Vykonané zameranie typu '
    || coalesce(nullif(trim(p_custom_fields ->> 'type_name'), ''), 'Zameranie')
    || '. Zákazka bola vytvorená spolu s novým zákazníkom.';

  select created.customer_id, created.measurement_id, created.customer_date,
      created.created_at, created.updated_at
    into v_customer_id, v_measurement_id, v_customer_date,
      v_customer_created_at, v_customer_updated_at
    from public.create_measurement_with_new_customer(
      p_company_id,
      p_salesperson_id,
      p_customer_name,
      p_location,
      p_product,
      p_contact_details,
      p_control_type,
      p_color,
      p_box_type,
      p_reveal_type,
      p_side_panels,
      p_controls,
      p_controls_other,
      p_windows,
      p_customer_email,
      p_customer_phone,
      p_custom_fields
    ) as created;

  update public.customers
    set customer_date = v_work_order_due_date
    where id = v_customer_id
      and company_id = p_company_id;
  v_customer_date := v_work_order_due_date;

  insert into public.work_orders (
    company_id,
    assignee_id,
    created_by,
    title,
    customer_id,
    customer_name,
    work_type,
    address,
    contact_phone,
    due_date,
    description,
    status,
    performed_at
  )
  values (
    p_company_id,
    (select auth.uid()),
    (select auth.uid()),
    v_title,
    v_customer_id,
    trim(p_customer_name),
    'MEASUREMENT',
    v_address,
    nullif(trim(p_customer_phone), ''),
    v_work_order_due_date,
    v_description,
    'MEASURED',
    v_performed_at
  )
  returning id into v_work_order_id;

  insert into public.work_order_assignees (
    work_order_id,
    company_id,
    user_id,
    accepted_at
  )
  values (
    v_work_order_id,
    p_company_id,
    (select auth.uid()),
    v_performed_at
  );

  return query
    select v_customer_id, v_measurement_id, v_work_order_id, v_customer_date,
      v_customer_created_at, v_customer_updated_at, v_work_order_due_date, v_performed_at;
end;
$$;

revoke all on function public.create_measurement_customer_work_order(
  uuid, uuid, text, text, text, text, text, text, text, text, boolean, text, text, jsonb, text, text, jsonb
) from public, anon;
grant execute on function public.create_measurement_customer_work_order(
  uuid, uuid, text, text, text, text, text, text, text, text, boolean, text, text, jsonb, text, text, jsonb
) to authenticated;

notify pgrst, 'reload schema';
