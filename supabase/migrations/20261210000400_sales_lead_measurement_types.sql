create policy "Sales leads create measurement types"
  on public.company_measurement_types for insert to authenticated
  with check (
    exists (
      select 1
      from public.memberships membership
      where membership.company_id = company_measurement_types.company_id
        and membership.user_id = (select auth.uid())
        and membership.active
        and membership.is_sales_lead
    )
  );

create policy "Sales leads update measurement types"
  on public.company_measurement_types for update to authenticated
  using (
    exists (
      select 1
      from public.memberships membership
      where membership.company_id = company_measurement_types.company_id
        and membership.user_id = (select auth.uid())
        and membership.active
        and membership.is_sales_lead
    )
  )
  with check (
    exists (
      select 1
      from public.memberships membership
      where membership.company_id = company_measurement_types.company_id
        and membership.user_id = (select auth.uid())
        and membership.active
        and membership.is_sales_lead
    )
  );

notify pgrst, 'reload schema';
