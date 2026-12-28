drop function public.update_work_order_details(uuid, text, text, date, text, text, time, time, boolean);

create function public.update_work_order_details(
  p_work_order_id uuid,
  p_title text,
  p_address text,
  p_due_date date,
  p_description text,
  p_contact_phone text,
  p_starts_at time,
  p_ends_at time,
  p_time_to_arrange boolean default false,
  p_assignee_ids uuid[] default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_company_id uuid;
  v_creator_id uuid;
  v_status text;
  v_plan text;
begin
  select w.company_id, w.created_by, w.status into v_company_id, v_creator_id, v_status
    from public.work_orders w where w.id = p_work_order_id
    for update;
  if v_company_id is null
    or not (select public.is_company_member(v_company_id))
    or (not (select public.can_manage_company(v_company_id))
      and v_creator_id is distinct from (select auth.uid())) then
    raise exception 'Zákazku môže upraviť iba vedúci alebo jej tvorca.';
  end if;
  if p_title is null or char_length(trim(p_title)) not between 2 and 140
    or p_address is null or char_length(trim(p_address)) not between 2 and 250
    or p_due_date is null
    or p_description is null or char_length(trim(p_description)) not between 2 and 4000
    or p_contact_phone is not null and char_length(trim(p_contact_phone)) > 40
    or (p_time_to_arrange and (p_starts_at is not null or p_ends_at is not null))
    or ((p_starts_at is null) <> (p_ends_at is null))
    or p_starts_at is not null and p_ends_at <= p_starts_at then
    raise exception 'Skontrolujte názov, adresu, termín, opis, telefón a čas zákazky.';
  end if;

  if p_assignee_ids is not null then
    if v_status = 'DONE' then
      raise exception 'Pracovníkov dokončenej zákazky už nemožno zmeniť.';
    end if;
    if not (select public.can_manage_work_orders(v_company_id)) then
      raise exception 'Pracovníkov zákazky môže meniť iba vlastník, vedúci alebo vedúci zákaziek.';
    end if;
    select c.plan into v_plan from public.companies c where c.id = v_company_id;
    if v_plan = 'BASIC' then
      raise exception 'Balík Basic neumožňuje prideľovať zákazky. Prejdite na balík Pro alebo Team.';
    end if;
    if cardinality(p_assignee_ids) not between 1 and 50
      or exists (
        select 1
        from unnest(p_assignee_ids) as selected(user_id)
        where selected.user_id is null
          or not (select public.is_company_employee(v_company_id, selected.user_id))
      )
      or cardinality(p_assignee_ids) <> (
        select count(distinct selected.user_id)
        from unnest(p_assignee_ids) as selected(user_id)
      ) then
      raise exception 'Vyberte aspoň jedného aktívneho pracovníka firmy bez duplicít.';
    end if;

    update public.work_order_assignees
      set reassigned_at = coalesce(reassigned_at, now())
      where work_order_id = p_work_order_id
        and not (user_id = any(p_assignee_ids))
        and reassigned_at is null;

    with restored as (
      update public.work_order_assignees
        set accepted_at = null,
            declined_at = null,
            reassigned_at = null
        where work_order_id = p_work_order_id
          and user_id = any(p_assignee_ids)
          and (declined_at is not null or reassigned_at is not null)
        returning work_order_id, company_id, user_id
    )
    insert into public.push_notification_jobs(
      subscription_id, company_id, work_order_id, user_id, kind, event_key
    )
    select subscription.id, restored.company_id, restored.work_order_id,
      restored.user_id, 'ASSIGNMENT', 'assignment-edit-' || gen_random_uuid()::text
    from restored
    join public.push_subscriptions subscription
      on subscription.user_id = restored.user_id
      and subscription.assignment_enabled
    on conflict do nothing;

    insert into public.work_order_assignees(work_order_id, company_id, user_id)
      select p_work_order_id, v_company_id, selected.user_id
      from unnest(p_assignee_ids) as selected(user_id)
      where not exists (
        select 1 from public.work_order_assignees assignment
        where assignment.work_order_id = p_work_order_id
          and assignment.user_id = selected.user_id
      );
  end if;

  update public.work_orders
    set title = trim(p_title),
        address = trim(p_address),
        due_date = p_due_date,
        description = trim(p_description),
        contact_phone = nullif(trim(p_contact_phone), ''),
        starts_at = p_starts_at,
        ends_at = p_ends_at,
        time_to_arrange = coalesce(p_time_to_arrange, false),
        assignee_id = case when p_assignee_ids is null then assignee_id else p_assignee_ids[1] end,
        updated_at = now()
    where id = p_work_order_id;
end;
$$;

revoke all on function public.update_work_order_details(
  uuid, text, text, date, text, text, time, time, boolean, uuid[]
) from public, anon;
grant execute on function public.update_work_order_details(
  uuid, text, text, date, text, text, time, time, boolean, uuid[]
) to authenticated;

notify pgrst, 'reload schema';
