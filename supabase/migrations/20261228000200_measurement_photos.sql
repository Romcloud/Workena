create table public.work_order_measurement_photos (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  measurement_id uuid not null references public.work_order_measurements(id) on delete cascade,
  storage_path text not null unique check (
    storage_path ~ (
      '^' || company_id::text || '/' || measurement_id::text || '/[^/]+$'
    )
  ),
  file_name text not null check (char_length(file_name) between 1 and 255),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 8388608),
  created_at timestamptz not null default now()
);

create index work_order_measurement_photos_measurement_idx
  on public.work_order_measurement_photos(measurement_id, created_at);

alter table public.work_order_measurement_photos enable row level security;
create policy "Users read photos for visible measurements"
  on public.work_order_measurement_photos for select to authenticated
  using (
    exists (
      select 1 from public.work_order_measurements measurement
      where measurement.id = work_order_measurement_photos.measurement_id
        and measurement.company_id = work_order_measurement_photos.company_id
    )
  );
revoke all on public.work_order_measurement_photos from public, anon, authenticated;
grant select on public.work_order_measurement_photos to authenticated;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'work-order-measurement-photos',
  'work-order-measurement-photos',
  false,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.can_edit_work_order_measurement(p_measurement_id uuid)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_record public.work_order_measurements%rowtype;
begin
  select * into v_record
    from public.work_order_measurements measurement
    where measurement.id = p_measurement_id;
  if v_record.id is null or not (select public.is_company_member(v_record.company_id)) then
    return false;
  end if;

  if v_record.work_order_id is not null then
    return exists (
      select 1 from public.work_orders work_order
      where work_order.id = v_record.work_order_id
        and work_order.company_id = v_record.company_id
        and work_order.status <> 'DONE'
        and (
          (select public.can_manage_company(v_record.company_id))
          or exists (
            select 1 from public.work_order_assignees assignment
            where assignment.work_order_id = v_record.work_order_id
              and assignment.company_id = v_record.company_id
              and assignment.user_id = (select auth.uid())
              and assignment.accepted_at is not null
              and assignment.declined_at is null
          )
        )
    );
  end if;

  return exists (
    select 1 from public.customers customer
    where customer.id = v_record.customer_id
      and customer.company_id = v_record.company_id
      and (
        (select public.is_company_owner(customer.company_id))
        or (
          customer.salesperson_id = (select auth.uid())
          and (select public.is_company_salesperson(customer.company_id, (select auth.uid())))
        )
      )
  );
end;
$$;
revoke all on function public.can_edit_work_order_measurement(uuid) from public, anon;
grant execute on function public.can_edit_work_order_measurement(uuid) to authenticated;

create policy "Users read stored photos for visible measurements"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'work-order-measurement-photos'
    and exists (
      select 1
      from public.work_order_measurement_photos photo
      where photo.storage_path = name
        and photo.company_id::text = (storage.foldername(name))[1]
        and photo.measurement_id::text = (storage.foldername(name))[2]
    )
  );

create policy "Measurement editors upload measurement photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'work-order-measurement-photos'
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+$'
    and exists (
      select 1
      from public.work_order_measurements measurement
      where measurement.id::text = (storage.foldername(storage.objects.name))[2]
        and measurement.company_id::text = (storage.foldername(storage.objects.name))[1]
        and (select public.can_edit_work_order_measurement(measurement.id))
    )
  );

create policy "Measurement editors remove unattached uploads"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'work-order-measurement-photos'
    and not exists (
      select 1
      from public.work_order_measurement_photos photo
      where photo.storage_path = name
    )
    and exists (
      select 1
      from public.work_order_measurements measurement
      where measurement.id::text = (storage.foldername(name))[2]
        and measurement.company_id::text = (storage.foldername(name))[1]
        and (select public.can_edit_work_order_measurement(measurement.id))
    )
  );

create or replace function public.add_work_order_measurement_photo(
  p_measurement_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_size_bytes integer
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_company_id uuid;
  v_photo_id uuid;
  v_photo_count integer;
begin
  if p_file_name is null or char_length(p_file_name) not between 1 and 255
    or p_mime_type is null or p_mime_type not in ('image/jpeg', 'image/png', 'image/webp')
    or p_size_bytes is null or p_size_bytes not between 1 and 8388608 then
    raise exception 'Fotografia má neplatný typ, názov alebo veľkosť.';
  end if;

  select measurement.company_id into v_company_id
    from public.work_order_measurements measurement
    where measurement.id = p_measurement_id
    for update;
  if v_company_id is null
    or not (select public.can_edit_work_order_measurement(p_measurement_id)) then
    raise exception 'K zameraniu nemáte právo pridať fotografiu.';
  end if;
  if p_storage_path !~ (
    '^' || v_company_id::text || '/' || p_measurement_id::text || '/[^/]+$'
  ) then
    raise exception 'Cesta fotografie nezodpovedá zameraniu.';
  end if;

  select count(*)::integer into v_photo_count
    from public.work_order_measurement_photos photo
    where photo.measurement_id = p_measurement_id;
  if v_photo_count >= 10 then
    raise exception 'K jednému zameraniu môžete pridať najviac 10 fotografií.';
  end if;

  insert into public.work_order_measurement_photos(
    company_id, measurement_id, storage_path, file_name, mime_type, size_bytes
  )
  values (
    v_company_id, p_measurement_id, p_storage_path, p_file_name, p_mime_type, p_size_bytes
  )
  returning id into v_photo_id;
  return v_photo_id;
end;
$$;
revoke all on function public.add_work_order_measurement_photo(uuid, text, text, text, integer) from public, anon;
grant execute on function public.add_work_order_measurement_photo(uuid, text, text, text, integer) to authenticated;

notify pgrst, 'reload schema';
