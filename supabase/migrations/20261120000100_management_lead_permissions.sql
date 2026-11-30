alter table public.memberships
  add column if not exists is_sales_lead boolean not null default false,
  add column if not exists is_installation_lead boolean not null default false;

create or replace function public.can_manage_work_orders(p_company_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.company_id = p_company_id
      and m.user_id = (select auth.uid())
      and m.active
      and (
        m.role in ('OWNER', 'MANAGER')
        or m.is_sales_lead
        or m.is_installation_lead
      )
  );
$$;

create or replace function public.can_view_company_roster(p_company_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.can_manage_work_orders(p_company_id)
    or public.can_manage_attendance(p_company_id);
$$;

create or replace function public.can_view_all_customers(p_company_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.company_id = p_company_id
      and m.user_id = (select auth.uid())
      and m.active
      and (m.role = 'OWNER' or m.is_sales_lead)
  );
$$;

create or replace function public.can_manage_attendance(p_company_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.company_id = p_company_id
      and m.user_id = (select auth.uid())
      and m.active
      and (m.role in ('OWNER', 'MANAGER', 'ACCOUNTANT') or m.is_installation_lead)
  );
$$;

drop policy if exists "Active members read own membership and managers read company roster" on public.memberships;
create policy "Active members read own membership and managers read company roster"
  on public.memberships for select to authenticated
  using (
    (user_id = (select auth.uid()) and active)
    or (select public.can_view_company_roster(company_id))
  );

drop policy if exists "Salespeople read own customers and owners read company customers" on public.customers;
create policy "Salespeople read own customers and sales leads read company customers"
  on public.customers for select to authenticated
  using (
    (salesperson_id = (select auth.uid())
      and (select public.is_company_salesperson(company_id, (select auth.uid()))))
    or (select public.can_view_all_customers(company_id))
  );

drop policy if exists "Assigned employees managers and salespeople read measurements" on public.work_order_measurements;
create policy "Assigned employees managers sales leads read measurements"
  on public.work_order_measurements for select to authenticated
  using (
    (work_order_id is not null and (select public.can_manage_work_orders(company_id)))
    or (
      work_order_id is not null
      and (select public.is_company_member(company_id))
      and exists (
        select 1
        from public.work_order_assignees assignment
        where assignment.work_order_id = work_order_measurements.work_order_id
          and assignment.company_id = work_order_measurements.company_id
          and assignment.user_id = (select auth.uid())
          and assignment.accepted_at is not null
          and assignment.declined_at is null
      )
    )
    or (
      customer_id is not null
      and exists (
        select 1
        from public.customers customer
        where customer.id = work_order_measurements.customer_id
          and customer.company_id = work_order_measurements.company_id
          and (
            (customer.salesperson_id = (select auth.uid())
              and (select public.is_company_salesperson(customer.company_id, (select auth.uid()))))
            or (select public.can_view_all_customers(customer.company_id))
          )
      )
    )
  );

drop policy if exists "Managers and assigned employees read work orders" on public.work_orders;
create policy "Managers and assigned employees read work orders"
  on public.work_orders for select to authenticated
  using (
    (select public.can_manage_work_orders(company_id))
    or exists (
      select 1
      from public.work_order_assignees a
      where a.work_order_id = work_orders.id
        and a.company_id = work_orders.company_id
        and a.user_id = (select auth.uid())
        and (select public.is_company_member(a.company_id))
    )
  );

drop policy if exists "Managers and assigned employees read assignments" on public.work_order_assignees;
create policy "Managers and assigned employees read assignments"
  on public.work_order_assignees for select to authenticated
  using (
    (select public.can_manage_work_orders(company_id))
    or (user_id = (select auth.uid()) and (select public.is_company_member(company_id)))
  );

drop policy if exists "Managers and assigned employees read work order photos" on public.work_order_photos;
create policy "Managers and assigned employees read work order photos"
  on public.work_order_photos for select to authenticated
  using (
    (select public.can_manage_work_orders(company_id))
    or exists (
      select 1
      from public.work_order_assignees a
      where a.work_order_id = work_order_photos.work_order_id
        and a.company_id = work_order_photos.company_id
        and a.user_id = (select auth.uid())
        and a.accepted_at is not null
        and (select public.is_company_member(a.company_id))
    )
  );

drop policy if exists "Managers and assigned employees view work order photos" on storage.objects;
create policy "Managers and assigned employees view work order photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'work-order-photos'
    and exists (
      select 1
      from public.work_orders w
      where w.company_id::text = (storage.foldername(name))[1]
        and w.id::text = (storage.foldername(name))[2]
        and (
          (select public.can_manage_work_orders(w.company_id))
          or exists (
            select 1
            from public.work_order_assignees a
            where a.work_order_id = w.id
              and a.user_id = (select auth.uid())
              and a.accepted_at is not null
              and (select public.is_company_member(a.company_id))
          )
        )
    )
  );

drop function if exists public.update_member_permissions(uuid, boolean, boolean, boolean, boolean);
create function public.update_member_permissions(
  p_membership_id uuid,
  p_is_employee boolean,
  p_is_salesperson boolean,
  p_is_external boolean,
  p_is_minor boolean,
  p_is_sales_lead boolean,
  p_is_installation_lead boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_company_id uuid;
  v_target_user_id uuid;
  v_target_role text;
  v_is_employee boolean;
begin
  select target.company_id, target.user_id, target.role
    into v_company_id, v_target_user_id, v_target_role
    from public.memberships target
    where target.id = p_membership_id and target.active;

  if v_company_id is null or not (select public.can_manage_company(v_company_id)) then
    raise exception 'Oprávnenia člena môže upraviť iba vlastník alebo vedúci firmy.';
  end if;
  if v_target_role = 'OWNER' and v_target_user_id <> (select auth.uid()) then
    raise exception 'Práva iného vlastníka nemožno upraviť.';
  end if;
  if p_is_external and v_target_role <> 'EMPLOYEE' then
    raise exception 'Príznak externého zamestnanca možno použiť iba pri roli Zamestnanec.';
  end if;
  v_is_employee := v_target_role = 'EMPLOYEE' or coalesce(p_is_employee, false);
  if p_is_minor and (not v_is_employee or coalesce(p_is_external, false)) then
    raise exception 'Mladistvého možno označiť iba pri internom zamestnancovi.';
  end if;

  update public.memberships
  set is_employee = v_is_employee,
      is_salesperson = coalesce(p_is_salesperson, false),
      is_external = coalesce(p_is_external, false),
      is_minor = coalesce(p_is_minor, false),
      is_sales_lead = coalesce(p_is_sales_lead, false),
      is_installation_lead = coalesce(p_is_installation_lead, false)
  where id = p_membership_id;
end;
$$;

create or replace function public.create_work_order_with_details(
  p_company_id uuid,
  p_assignee_ids uuid[],
  p_title text,
  p_address text,
  p_due_date date,
  p_description text,
  p_contact_phone text,
  p_starts_at time,
  p_ends_at time,
  p_time_to_arrange boolean default false
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_work_order_id uuid;
  v_actor_role text;
  v_actor_is_employee boolean;
  v_can_assign boolean;
  v_plan text;
begin
  if p_contact_phone is not null and char_length(trim(p_contact_phone)) > 40
    or (p_time_to_arrange and (p_starts_at is not null or p_ends_at is not null))
    or ((p_starts_at is null) <> (p_ends_at is null))
    or p_starts_at is not null and p_ends_at <= p_starts_at then
    raise exception 'Skontrolujte telefón a časový interval zákazky.';
  end if;
  select m.role, m.is_employee,
    (m.role in ('OWNER', 'MANAGER') or m.is_sales_lead or m.is_installation_lead)
    into v_actor_role, v_actor_is_employee, v_can_assign
    from public.memberships m
    where m.company_id = p_company_id and m.user_id = (select auth.uid()) and m.active;
  if v_actor_role is null then
    raise exception 'Nemáte aktívne členstvo v tejto firme.';
  end if;
  select c.plan into v_plan from public.companies c where c.id = p_company_id;
  if v_plan = 'BASIC' then
    raise exception 'Balík Basic neumožňuje prideľovať zákazky. Prejdite na balík Pro alebo Team.';
  end if;
  if v_actor_role = 'ACCOUNTANT' and not coalesce(v_actor_is_employee, false) then
    raise exception 'Zákazku môže vytvoriť iba zamestnanec, vlastník alebo vedúci firmy.';
  end if;
  if not v_can_assign and (
    p_assignee_ids is null or cardinality(p_assignee_ids) <> 1
    or p_assignee_ids[1] <> (select auth.uid())
  ) then
    raise exception 'Zamestnanec môže vytvoriť zákazku iba sám pre seba.';
  end if;
  if p_assignee_ids is null or cardinality(p_assignee_ids) not between 1 and 50
    or exists (
      select 1 from unnest(p_assignee_ids) as selected(user_id)
      where not (select public.is_company_employee(p_company_id, selected.user_id))
    )
    or cardinality(p_assignee_ids) <> (
      select count(distinct selected.user_id)
      from unnest(p_assignee_ids) as selected(user_id)
    ) then
    raise exception 'Vyberte aktívnych zamestnancov firmy bez duplicít.';
  end if;
  if p_title is null or char_length(trim(p_title)) not between 2 and 140
    or p_address is null or char_length(trim(p_address)) not between 2 and 250
    or p_due_date is null
    or p_description is null or char_length(trim(p_description)) not between 2 and 4000 then
    raise exception 'Skontrolujte názov zákazky, adresu, termín a opis práce.';
  end if;

  insert into public.work_orders(
    company_id, assignee_id, created_by, title, address, due_date, description,
    contact_phone, starts_at, ends_at, time_to_arrange
  )
  values (
    p_company_id, p_assignee_ids[1], (select auth.uid()), trim(p_title), trim(p_address),
    p_due_date, trim(p_description), nullif(trim(p_contact_phone), ''),
    p_starts_at, p_ends_at, coalesce(p_time_to_arrange, false)
  )
  returning id into v_work_order_id;

  insert into public.work_order_assignees(work_order_id, company_id, user_id, accepted_at)
  select v_work_order_id, p_company_id, selected.user_id,
    case when selected.user_id = (select auth.uid()) and not v_can_assign then now() else null end
  from unnest(p_assignee_ids) as selected(user_id);
  return v_work_order_id;
end;
$$;

create or replace function public.reassign_declined_work_order(
  p_work_order_id uuid,
  p_assignee_id uuid
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_company_id uuid;
  v_plan text;
begin
  select w.company_id into v_company_id
  from public.work_orders w
  where w.id = p_work_order_id and w.status <> 'DONE'
  for update;
  if v_company_id is null or not (select public.can_manage_work_orders(v_company_id)) then
    raise exception 'Zákazku môže priradiť iba vlastník, vedúci alebo poverený vedúci.';
  end if;
  select c.plan into v_plan from public.companies c where c.id = v_company_id;
  if v_plan = 'BASIC' then
    raise exception 'Balík Basic neumožňuje prideľovať zákazky. Prejdite na balík Pro alebo Team.';
  end if;
  if not exists (
    select 1 from public.memberships m
    where m.company_id = v_company_id and m.user_id = p_assignee_id
      and m.active and (m.role = 'EMPLOYEE' or m.is_employee)
  ) then
    raise exception 'Vybraný pracovník nie je aktívnym zamestnancom firmy.';
  end if;
  if exists (select 1 from public.work_order_assignees a where a.work_order_id = p_work_order_id and a.user_id = p_assignee_id) then
    raise exception 'Vyberte iného zamestnanca, ktorému táto zákazka ešte nebola pridelená.';
  end if;
  insert into public.work_order_assignees(work_order_id, company_id, user_id)
  values (p_work_order_id, v_company_id, p_assignee_id);
  update public.work_order_assignees
  set reassigned_at = now()
  where work_order_id = p_work_order_id and declined_at is not null and reassigned_at is null;
  update public.work_orders
  set status = case when exists (
    select 1 from public.work_order_assignees a
    where a.work_order_id = p_work_order_id and a.accepted_at is not null and a.declined_at is null
  ) then status else 'ASSIGNED' end, updated_at = now()
  where id = p_work_order_id;
end;
$$;

revoke all on function public.can_manage_work_orders(uuid) from public, anon;
revoke all on function public.can_view_company_roster(uuid) from public, anon;
revoke all on function public.can_view_all_customers(uuid) from public, anon;
grant execute on function public.can_manage_work_orders(uuid) to authenticated;
grant execute on function public.can_view_company_roster(uuid) to authenticated;
grant execute on function public.can_view_all_customers(uuid) to authenticated;
revoke all on function public.update_member_permissions(uuid, boolean, boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.update_member_permissions(uuid, boolean, boolean, boolean, boolean, boolean, boolean) to authenticated;
notify pgrst, 'reload schema';
