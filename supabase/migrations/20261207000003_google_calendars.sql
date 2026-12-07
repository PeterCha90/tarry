-- Multi-calendar Google sync + sync reliability.
--
--   * google_accounts.granted_scopes: the scope string Google granted (set on code exchange and on every token refresh)
--   * google_calendars: one row per Google calendar the account can see (primary is always calendar_id = 'primary'),
--     owning the per-calendar sync token / push channel / sync error that used to live on google_accounts
--   * calendar_events.calendar_id: which calendar an event belongs to ('primary' for everything that existed before)
--   * calendar_event_tombstones: Tarry-side deletes that still have to reach Google (retried by calendar-sync/retry)
--   * local-only deletes (deselected calendar, Google-side deletes seen by a pull) never push a delete to Google
--   * cron: calendar-sync/retry every 5 minutes, calendar-sync/reconcile daily
--
-- Deploy order: this migration first, then the edge functions (the functions call the rpc's defined below).

-- ---------------------------------------------------------------------------
-- google_accounts: granted scopes
-- ---------------------------------------------------------------------------
alter table public.google_accounts add column if not exists granted_scopes text;
grant select (granted_scopes) on public.google_accounts to authenticated;

-- ---------------------------------------------------------------------------
-- google_calendars
-- ---------------------------------------------------------------------------
create table public.google_calendars (
  user_id             uuid not null references auth.users (id) on delete cascade,
  calendar_id         text not null,                       -- Google id; the account's primary calendar is always 'primary'
  summary             text not null default '',
  color               text,                                -- '#rrggbb' (calendarList backgroundColor)
  access_role         text not null check (access_role in ('owner', 'writer', 'reader', 'freeBusyReader')),
  is_primary          boolean not null default false,
  selected            boolean not null default true,
  sync_token          text,
  channel_id          text,
  channel_resource_id text,
  channel_expires_at  timestamptz,
  last_synced_at      timestamptz,
  sync_error          text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  primary key (user_id, calendar_id),
  -- hiding the primary calendar would drop every Tarry event locally, including ones not yet pushed to Google
  constraint google_calendars_primary_stays_selected check (selected or not is_primary)
);
create unique index google_calendars_channel_id_key on public.google_calendars (channel_id) where channel_id is not null;

create trigger google_calendars_set_updated_at
  before update on public.google_calendars
  for each row execute function public.set_updated_at();

alter table public.google_calendars enable row level security;
revoke all on public.google_calendars from anon, authenticated;
-- clients read display state only (sync tokens and channel ids stay server side) and may only flip `selected`
grant select (user_id, calendar_id, summary, color, access_role, is_primary, selected, last_synced_at, sync_error)
  on public.google_calendars to authenticated;
grant update (selected) on public.google_calendars to authenticated;
create policy google_calendars_select on public.google_calendars
  for select to authenticated using (user_id = (select auth.uid()));
create policy google_calendars_update on public.google_calendars
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- insert / delete: service role only (no policy, no grant)

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'google_calendars'
  ) then
    alter publication supabase_realtime add table public.google_calendars;
  end if;
  alter table public.google_calendars replica identity full;
end $$;

-- ---------------------------------------------------------------------------
-- calendar_events.calendar_id
-- ---------------------------------------------------------------------------
alter table public.calendar_events add column calendar_id text not null default 'primary';
alter table public.calendar_events drop constraint if exists calendar_events_user_id_google_event_id_key;
alter table public.calendar_events
  add constraint calendar_events_user_calendar_google_key unique (user_id, calendar_id, google_event_id);
create index calendar_events_user_calendar_idx on public.calendar_events (user_id, calendar_id);

-- ---------------------------------------------------------------------------
-- existing connections: their sync state becomes the 'primary' google_calendars row
-- ---------------------------------------------------------------------------
insert into public.google_calendars
  (user_id, calendar_id, summary, access_role, is_primary, selected, sync_token,
   channel_id, channel_resource_id, channel_expires_at, last_synced_at, sync_error)
select a.user_id, 'primary', '', 'owner', true, true, a.sync_token,
       a.channel_id, a.channel_resource_id, a.channel_expires_at, a.last_synced_at,
       case when a.sync_error = 'invalid_grant' then null else a.sync_error end
  from public.google_accounts a
on conflict (user_id, calendar_id) do nothing;

-- google_accounts.sync_error is account level from now on (invalid_grant); per-calendar state moved above
update public.google_accounts set sync_error = null where sync_error is distinct from 'invalid_grant';

-- the account-level view: same columns as before, plus can_list_calendars. last_synced_at now summarises the
-- calendars; channel_expires_at is no longer maintained (channels live on google_calendars, whose channel columns
-- clients cannot read).
drop view if exists public.google_accounts_public;
create view public.google_accounts_public
  with (security_invoker = true) as
  select a.user_id, a.google_email, a.calendar_id,
         a.channel_expires_at,
         a.connected_at, a.updated_at,
         coalesce((select max(c.last_synced_at) from public.google_calendars c where c.user_id = a.user_id),
                  a.last_synced_at) as last_synced_at,
         a.sync_error,
         coalesce(string_to_array(a.granted_scopes, ' ') && array[
           'https://www.googleapis.com/auth/calendar',
           'https://www.googleapis.com/auth/calendar.readonly',
           'https://www.googleapis.com/auth/calendar.calendarlist',
           'https://www.googleapis.com/auth/calendar.calendarlist.readonly'
         ], false) as can_list_calendars
    from public.google_accounts a;
revoke all on public.google_accounts_public from anon;
grant select on public.google_accounts_public to authenticated;

-- ---------------------------------------------------------------------------
-- tombstones: Tarry deletes whose Google delete has not been confirmed yet
-- ---------------------------------------------------------------------------
-- No foreign key on purpose: rows are written by the delete trigger, which also runs while a user is cascade-deleted.
create table public.calendar_event_tombstones (
  user_id         uuid not null,
  calendar_id     text not null default 'primary',
  google_event_id text not null,
  created_at      timestamptz not null default now(),
  primary key (user_id, calendar_id, google_event_id)
);
create index calendar_event_tombstones_created_idx on public.calendar_event_tombstones (created_at);
alter table public.calendar_event_tombstones enable row level security;
revoke all on public.calendar_event_tombstones from anon, authenticated;

-- ---------------------------------------------------------------------------
-- push trigger: record tombstones, honour the "local delete" marker
-- ---------------------------------------------------------------------------
create or replace function public.notify_calendar_event_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- local-only delete (deselected calendar, change that came from Google): nothing to tell Google
    if coalesce(current_setting('tarry.skip_google_delete', true), '') = 'on' then return old; end if;
    if old.google_event_id is null then return old; end if;
    if exists (select 1 from public.google_accounts a where a.user_id = old.user_id) then
      insert into public.calendar_event_tombstones (user_id, calendar_id, google_event_id)
      values (old.user_id, old.calendar_id, old.google_event_id)
      on conflict do nothing;
    end if;
    perform public.invoke_edge_function('calendar-sync/push',
      jsonb_build_object('type', 'DELETE', 'old_record', to_jsonb(old)));
    return old;
  end if;
  -- pulled from Google: do not echo back
  if new.synced_at is not null and new.synced_at = new.updated_at then return new; end if;
  perform public.invoke_edge_function('calendar-sync/push',
    jsonb_build_object('type', tg_op, 'record', to_jsonb(new)));
  return new;
end;
$$;
revoke all on function public.notify_calendar_event_change() from public, anon, authenticated;

-- Delete a calendar's events (or one event) WITHOUT telling Google and without tombstones.
create or replace function public.delete_calendar_events_local(p_user_id uuid, p_calendar_id text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform set_config('tarry.skip_google_delete', 'on', true);
  delete from public.calendar_events where user_id = p_user_id and calendar_id = p_calendar_id;
  get diagnostics v_n = row_count;
  perform set_config('tarry.skip_google_delete', 'off', true);
  return v_n;
end;
$$;
revoke all on function public.delete_calendar_events_local(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_calendar_events_local(uuid, text) to service_role;

create or replace function public.delete_event_local(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('tarry.skip_google_delete', 'on', true);
  delete from public.calendar_events where id = p_event_id;
  perform set_config('tarry.skip_google_delete', 'off', true);
end;
$$;
revoke all on function public.delete_event_local(uuid) from public, anon, authenticated;
grant execute on function public.delete_event_local(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- selecting / deselecting a calendar (client updates google_calendars.selected)
-- ---------------------------------------------------------------------------
-- BEFORE: forget the sync position (reselect => full pull; deselect => nothing stale is kept).
create or replace function public.google_calendars_selection_reset()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.sync_token := null;
  new.last_synced_at := null;   -- the poll picks selected calendars that never synced
  return new;
end;
$$;
create trigger google_calendars_a_selection_reset
  before update of selected on public.google_calendars
  for each row when (old.selected is distinct from new.selected)
  execute function public.google_calendars_selection_reset();

-- AFTER: deselect drops the calendar's events locally (never deleted in Google); the edge function then stops the
-- channel (deselect) or pulls + watches (select).
create or replace function public.google_calendars_selection_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.selected then
    perform public.delete_calendar_events_local(new.user_id, new.calendar_id);
  end if;
  perform public.invoke_edge_function('calendar-sync/selection',
    jsonb_build_object('user_id', new.user_id, 'calendar_id', new.calendar_id));
  return new;
end;
$$;
revoke all on function public.google_calendars_selection_changed() from public, anon, authenticated;
create trigger google_calendars_b_selection_changed
  after update of selected on public.google_calendars
  for each row when (old.selected is distinct from new.selected)
  execute function public.google_calendars_selection_changed();

-- ---------------------------------------------------------------------------
-- retry sweep support: edits that never reached Google
-- ---------------------------------------------------------------------------
-- Rows of writable, selected calendars of healthy accounts whose last edit is older than p_older_than and not
-- synced. Random order so a row that keeps failing cannot starve the others under the per-run cap.
create or replace function public.calendar_events_needing_push(p_older_than timestamptz, p_limit integer default 50)
returns setof public.calendar_events
language sql
stable
security definer
set search_path = ''
as $$
  select e.*
    from public.calendar_events e
    join public.google_accounts a
      on a.user_id = e.user_id and a.sync_error is distinct from 'invalid_grant'
    join public.google_calendars c
      on c.user_id = e.user_id and c.calendar_id = e.calendar_id
     and c.selected and c.access_role in ('owner', 'writer')
   where (e.synced_at is null or e.synced_at < e.updated_at)
     and e.updated_at < p_older_than
   order by random()
   limit p_limit;
$$;
revoke all on function public.calendar_events_needing_push(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.calendar_events_needing_push(timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------------
-- cron
-- ---------------------------------------------------------------------------
select cron.schedule('calendar-sync-retry', '*/5 * * * *', $$select public.invoke_edge_function('calendar-sync/retry')$$);
select cron.schedule('calendar-sync-reconcile', '41 4 * * *', $$select public.invoke_edge_function('calendar-sync/reconcile')$$);
