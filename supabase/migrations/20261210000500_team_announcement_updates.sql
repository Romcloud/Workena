grant update (title, body) on table public.team_announcements to authenticated;

create policy "Managers and sales leads update team announcements"
  on public.team_announcements for update to authenticated
  using (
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
  with check (
    (select public.can_manage_company(company_id))
    or exists (
      select 1
      from public.memberships membership
      where membership.company_id = team_announcements.company_id
        and membership.user_id = (select auth.uid())
        and membership.active
        and membership.is_sales_lead
    )
  );

notify pgrst, 'reload schema';
