drop function if exists public.create_work_order_with_customer(
  uuid, uuid[], text, text, date, text, text, time, time, text, boolean, uuid, text, text
);

create function public.create_work_order_with_customer(
  p_company_id uuid,
  p_assignee_ids uuid[],
  p_title text,
  p_address text,
  p_due_date date,
  p_description text,
  p_contact_phone text,
  p_starts_at time,
  p_ends_at time,
  p_work_type text,
  p_time_to_arrange boolean default false,
  p_customer_id uuid default null,
  p_customer_name text default null,
  p_customer_email text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid := p_customer_id;
  v_customer_salesperson_id uuid;
  v_customer_name text := nullif(trim(p_customer_name), '');
  v_contact_details text;
  v_work_order_id uuid;
  v_can_view_all_customers boolean;
begin
  v_can_view_all_customers := (select public.can_view_all_customers(p_company_id))
    or exists (
      select 1
      from public.memberships membership
      where membership.company_id = p_company_id
        and membership.user_id = (select auth.uid())
        and membership.active
        and membership.role = 'MANAGER'
    );

  if v_customer_id is not null or v_customer_name is not null then
    if not v_can_view_all_customers
      and not (select public.is_company_salesperson(p_company_id, (select auth.uid()))) then
      raise exception 'Zákazku ku konkrétnemu zákazníkovi môže priradiť iba vedenie alebo obchodník.';
    end if;
  end if;

  if p_customer_email is not null
    and (char_length(trim(p_customer_email)) > 254
      or trim(p_customer_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise exception 'Skontrolujte e-mail zákazníka.';
  end if;

  if v_customer_id is not null then
    select customer.salesperson_id, customer.full_name
      into v_customer_salesperson_id, v_customer_name
      from public.customers customer
      where customer.id = v_customer_id
        and customer.company_id = p_company_id;
    if not found then
      raise exception 'Vybraný zákazník nepatrí do tejto firmy alebo už neexistuje.';
    end if;
    if not v_can_view_all_customers
      and (
        v_customer_salesperson_id <> (select auth.uid())
        or not (select public.is_company_salesperson(p_company_id, (select auth.uid())))
      ) then
      raise exception 'K vybranému zákazníkovi nemáte prístup.';
    end if;
  elsif v_customer_name is not null then
    if char_length(v_customer_name) not between 2 and 160 then
      raise exception 'Meno zákazníka musí mať 2 až 160 znakov.';
    end if;

    perform pg_advisory_xact_lock(
      hashtextextended(p_company_id::text || ':' || lower(v_customer_name), 0)
    );
    select customer.id, customer.salesperson_id, customer.full_name
      into v_customer_id, v_customer_salesperson_id, v_customer_name
      from public.customers customer
      where customer.company_id = p_company_id
        and lower(trim(customer.full_name)) = lower(v_customer_name)
      order by customer.created_at
      limit 1;

    if v_customer_id is null then
      select membership.user_id into v_customer_salesperson_id
        from public.memberships membership
        where membership.company_id = p_company_id
          and membership.active
          and membership.is_salesperson
        order by (membership.user_id = (select auth.uid())) desc, membership.created_at
        limit 1;
      v_customer_salesperson_id := coalesce(v_customer_salesperson_id, (select auth.uid()));
      v_contact_details := coalesce(
        nullif(concat_ws(' · ', nullif(trim(p_contact_phone), ''), nullif(trim(p_customer_email), '')), ''),
        'Kontakt doplníme'
      );

      insert into public.customers(
        company_id,
        salesperson_id,
        customer_date,
        full_name,
        location,
        lead_source,
        product,
        contact_details,
        status
      )
      values (
        p_company_id,
        v_customer_salesperson_id,
        current_date,
        v_customer_name,
        p_address,
        'Zákazka',
        'Nezadané',
        v_contact_details,
        'NO_RESPONSE'
      )
      returning id into v_customer_id;
    end if;
  end if;

  v_work_order_id := public.create_work_order_with_type(
    p_company_id => p_company_id,
    p_assignee_ids => p_assignee_ids,
    p_title => p_title,
    p_address => p_address,
    p_due_date => p_due_date,
    p_description => p_description,
    p_contact_phone => p_contact_phone,
    p_starts_at => p_starts_at,
    p_ends_at => p_ends_at,
    p_work_type => p_work_type,
    p_time_to_arrange => p_time_to_arrange,
    p_customer_id => v_customer_id
  );
  return v_work_order_id;
end;
$$;

create or replace function public.search_customers_for_work_order(
  p_company_id uuid,
  p_query text
)
returns table(id uuid, full_name text, location text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := lower(trim(coalesce(p_query, '')));
begin
  if char_length(v_query) not between 2 and 120 then
    raise exception 'Zadajte aspoň 2 znaky na vyhľadanie zákazníka.';
  end if;
  if not (select public.is_company_member(p_company_id))
    or not (
      (select public.can_view_all_customers(p_company_id))
      or exists (
        select 1
        from public.memberships membership
        where membership.company_id = p_company_id
          and membership.user_id = (select auth.uid())
          and membership.active
          and membership.role = 'MANAGER'
      )
      or (select public.is_company_salesperson(p_company_id, (select auth.uid())))
    ) then
    raise exception 'K vyhľadávaniu zákazníkov nemáte prístup.';
  end if;

  return query
    select customer.id, customer.full_name, customer.location
    from public.customers customer
    where customer.company_id = p_company_id
      and position(v_query in lower(customer.full_name)) > 0
      and (
        (select public.can_view_all_customers(p_company_id))
        or exists (
          select 1
          from public.memberships membership
          where membership.company_id = p_company_id
            and membership.user_id = (select auth.uid())
            and membership.active
            and membership.role = 'MANAGER'
        )
        or (
          customer.salesperson_id = (select auth.uid())
          and (select public.is_company_salesperson(p_company_id, (select auth.uid())))
        )
      )
    order by customer.full_name
    limit 8;
end;
$$;

revoke all on function public.create_work_order_with_customer(
  uuid, uuid[], text, text, date, text, text, time, time, text, boolean, uuid, text, text
) from public, anon;
grant execute on function public.create_work_order_with_customer(
  uuid, uuid[], text, text, date, text, text, time, time, text, boolean, uuid, text, text
) to authenticated;
revoke all on function public.search_customers_for_work_order(uuid, text) from public, anon;
grant execute on function public.search_customers_for_work_order(uuid, text) to authenticated;

create or replace function public.get_work_order_customer_contact_details(p_work_order_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_company_id uuid;
  v_customer_id uuid;
  v_contact_details text;
begin
  select work_order.company_id, work_order.customer_id
    into v_company_id, v_customer_id
    from public.work_orders work_order
    where work_order.id = p_work_order_id;
  if not found or not (select public.is_company_member(v_company_id)) then
    raise exception 'Zákazka neexistuje alebo k nej nemáte prístup.';
  end if;
  if not (select public.can_manage_work_orders(v_company_id))
    and not exists (
      select 1
      from public.work_order_assignees assignment
      where assignment.work_order_id = p_work_order_id
        and assignment.company_id = v_company_id
        and assignment.user_id = (select auth.uid())
        and assignment.accepted_at is not null
        and assignment.declined_at is null
    ) then
    raise exception 'Kontaktné údaje môže zobraziť iba vedenie alebo prijatý pracovník zákazky.';
  end if;
  if v_customer_id is null then
    return null;
  end if;

  select customer.contact_details into v_contact_details
    from public.customers customer
    where customer.id = v_customer_id
      and customer.company_id = v_company_id;
  return v_contact_details;
end;
$$;

revoke all on function public.get_work_order_customer_contact_details(uuid) from public, anon;
grant execute on function public.get_work_order_customer_contact_details(uuid) to authenticated;

notify pgrst, 'reload schema';
