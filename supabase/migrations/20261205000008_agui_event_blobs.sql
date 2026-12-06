-- Large AG-UI events (> 200 KB) are stored here by the runtime and broadcast as
-- { ref: { table: 'agui_event_blobs', id } }. Clients fetch the row by id (owner-only select).
create table public.agui_event_blobs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  run_id      text not null,
  seq         int,
  event       jsonb not null,
  created_at  timestamptz not null default now()
);
create index agui_event_blobs_user_run_idx on public.agui_event_blobs (user_id, run_id);
create index agui_event_blobs_created_at_idx on public.agui_event_blobs (created_at);

alter table public.agui_event_blobs enable row level security;

create policy agui_event_blobs_select on public.agui_event_blobs
  for select to authenticated using (user_id = (select auth.uid()));
-- The runtime is signed in as the owning user, so inserts are owner-only too. No update / delete from clients.
create policy agui_event_blobs_insert on public.agui_event_blobs
  for insert to authenticated with check (user_id = (select auth.uid()));

revoke all on public.agui_event_blobs from anon;
revoke all on public.agui_event_blobs from authenticated;
grant select, insert on public.agui_event_blobs to authenticated;

create or replace function public.cleanup_agui_event_blobs()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  n bigint;
begin
  delete from public.agui_event_blobs where created_at < now() - interval '7 days';
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.cleanup_agui_event_blobs() from public, anon, authenticated;

-- Daily cleanup; harmless when pg_cron is not installed.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('cleanup-agui-event-blobs', '17 3 * * *', 'select public.cleanup_agui_event_blobs()');
  end if;
exception when others then
  raise warning 'agui_event_blobs cleanup schedule skipped: %', sqlerrm;
end $$;
