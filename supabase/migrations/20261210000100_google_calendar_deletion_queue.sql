create table public.google_work_order_event_deletions (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  google_event_id text not null,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id, google_event_id)
);

alter table public.google_work_order_event_deletions enable row level security;
revoke all on public.google_work_order_event_deletions from public, anon, authenticated;
grant all on public.google_work_order_event_deletions to service_role;

create or replace function public.queue_google_calendar_event_deletions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.google_work_order_event_deletions (company_id, user_id, google_event_id)
  select event_mapping.company_id, event_mapping.user_id, event_mapping.google_event_id
  from public.google_work_order_events as event_mapping
  where event_mapping.work_order_id = old.id
  on conflict (company_id, user_id, google_event_id) do nothing;
  return old;
end;
$$;

create trigger work_order_google_calendar_deletion_queue
before delete on public.work_orders
for each row execute function public.queue_google_calendar_event_deletions();

notify pgrst, 'reload schema';
