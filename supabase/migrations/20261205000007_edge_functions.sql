-- Support objects for the edge functions (supabase/functions):
--   force-release-core, pair-device, google-oauth, calendar-sync, send-reminders, relay-token,
--   delete-account, subscription-status.
-- Everything below is service_role-only unless stated otherwise.

-- ---------------------------------------------------------------------------
-- generic "call an edge function from SQL" helper (pg_net + Vault), same contract as invoke_send_reminders
-- ---------------------------------------------------------------------------
create or replace function public.invoke_edge_function(p_path text, p_body jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url' limit 1;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key' limit 1;
  if v_url is null or v_key is null then
    return null;  -- secrets not configured yet
  end if;
  return net.http_post(
    url     := rtrim(v_url, '/') || '/functions/v1/' || ltrim(p_path, '/'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body    := p_body,
    timeout_milliseconds := 20000
  );
exception when others then
  raise warning 'invoke_edge_function(%) failed: %', p_path, sqlerrm;
  return null;
end;
$$;
revoke all on function public.invoke_edge_function(text, jsonb) from public, anon, authenticated;
grant execute on function public.invoke_edge_function(text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- force release: per-device session binding
-- ---------------------------------------------------------------------------
alter table public.devices add column if not exists session_id uuid;

-- bind_device_session: a client calls this right after sign-in / pairing so the server knows which auth
-- session belongs to the device. Clients cannot write the column directly (column grants).
create or replace function public.bind_device_session(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_sid uuid;
  v_n   int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  begin
    v_sid := nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  exception when others then
    v_sid := null;
  end;
  if v_sid is null then
    raise exception 'no_session_id' using errcode = '22023';
  end if;
  update public.devices set session_id = v_sid
   where id = p_device_id and user_id = v_uid and revoked_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'device_not_active' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.bind_device_session(uuid) from public, anon;
grant execute on function public.bind_device_session(uuid) to authenticated, service_role;

-- revoke_device_session: delete exactly the revoked device's auth session (refresh tokens cascade) unless another
-- still-active device of the same user is bound to the very same session. Returns true when a session was deleted.
create or replace function public.revoke_device_session(p_user_id uuid, p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if p_session_id is null then
    return false;
  end if;
  if exists (select 1 from public.devices d
              where d.user_id = p_user_id and d.session_id = p_session_id and d.revoked_at is null) then
    return false;
  end if;
  delete from auth.sessions where id = p_session_id and user_id = p_user_id;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;
revoke all on function public.revoke_device_session(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revoke_device_session(uuid, uuid) to service_role;

-- force-release re-auth state (password verified -> email OTP verified, both within 10 minutes, single use)
create table public.core_release_challenges (
  user_id              uuid primary key references auth.users (id) on delete cascade,
  password_verified_at timestamptz,
  otp_sent_at          timestamptz,
  otp_verified_at      timestamptz,
  failed_attempts      integer not null default 0,
  locked_until         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
alter table public.core_release_challenges enable row level security;
revoke all on public.core_release_challenges from anon, authenticated;

-- pairing claim rate limit (failed claims only)
create table public.pairing_attempts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index pairing_attempts_user_created_idx on public.pairing_attempts (user_id, created_at desc);
alter table public.pairing_attempts enable row level security;
revoke all on public.pairing_attempts from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Google OAuth (PKCE state, server side) + sync bookkeeping
-- ---------------------------------------------------------------------------
create table public.oauth_states (
  state         text primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  code_verifier text not null,
  redirect_uri  text not null,
  expires_at    timestamptz not null default (now() + interval '10 minutes'),
  created_at    timestamptz not null default now()
);
create index oauth_states_user_idx on public.oauth_states (user_id);
alter table public.oauth_states enable row level security;
revoke all on public.oauth_states from anon, authenticated;

alter table public.google_accounts
  add column if not exists channel_resource_id text,
  add column if not exists last_synced_at timestamptz,
  add column if not exists sync_error text;

-- expose sync health to the owner (refresh token and channel ids stay hidden)
grant select (last_synced_at, sync_error) on public.google_accounts to authenticated;
drop view if exists public.google_accounts_public;
create view public.google_accounts_public
  with (security_invoker = true) as
  select user_id, google_email, calendar_id, channel_expires_at, connected_at, updated_at,
         last_synced_at, sync_error
    from public.google_accounts;
revoke all on public.google_accounts_public from anon;
grant select on public.google_accounts_public to authenticated;

-- ---------------------------------------------------------------------------
-- calendar_events -> calendar-sync/push (DB webhook through pg_net)
-- ---------------------------------------------------------------------------
-- Rows written by the Google->Tarry pull carry synced_at = updated_at (same transaction timestamp);
-- user edits leave synced_at behind updated_at. The push trigger uses that to avoid echoing pulled changes.
create or replace function public.calendar_events_stamp_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.synced_at is not null then new.synced_at := now(); end if;
  elsif new.synced_at is not null and new.synced_at is distinct from old.synced_at then
    new.synced_at := now();
  end if;
  return new;
end;
$$;
create trigger calendar_events_a_stamp_sync
  before insert or update on public.calendar_events
  for each row execute function public.calendar_events_stamp_sync();

create or replace function public.notify_calendar_event_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.google_event_id is null then return old; end if;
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

create trigger calendar_events_push_insert
  after insert on public.calendar_events
  for each row execute function public.notify_calendar_event_change();
create trigger calendar_events_push_update
  after update on public.calendar_events
  for each row
  when (old.title is distinct from new.title
     or old.description is distinct from new.description
     or old.location is distinct from new.location
     or old.all_day is distinct from new.all_day
     or old.start_at is distinct from new.start_at
     or old.end_at is distinct from new.end_at)
  execute function public.notify_calendar_event_change();
create trigger calendar_events_push_delete
  after delete on public.calendar_events
  for each row execute function public.notify_calendar_event_change();

-- ---------------------------------------------------------------------------
-- reminder scheduling (PRD 5.6): reminders -> notifications, NOTI-9 skip semantics
-- ---------------------------------------------------------------------------
-- Target time of a reminder: todo due_at (not when done) / event start_at. NULL = nothing to schedule.
create or replace function public.reminder_target_time(p_type text, p_id uuid)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case p_type
    when 'todo'  then (select case when t.done then null else t.due_at end from public.todos t where t.id = p_id)
    when 'event' then (select e.start_at from public.calendar_events e where e.id = p_id)
  end;
$$;
revoke all on function public.reminder_target_time(text, uuid) from public, anon, authenticated;

-- (Re)compute the notification of one reminder. Unsent notifications at another time are dropped; a fire time
-- that is already past is stored as skipped (never sent late, NOTI-9).
create or replace function public.refresh_reminder_notifications(p_reminder_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.reminders;
  v_target timestamptz;
  v_fire   timestamptz;
begin
  select * into r from public.reminders where id = p_reminder_id;
  if not found then return; end if;
  v_target := public.reminder_target_time(r.target_type, r.target_id);
  if v_target is null then
    delete from public.notifications where reminder_id = r.id and sent_at is null;
    return;
  end if;
  v_fire := v_target - make_interval(mins => r.offset_min);
  delete from public.notifications where reminder_id = r.id and sent_at is null and fire_at <> v_fire;
  insert into public.notifications (user_id, reminder_id, fire_at, skipped)
  values (r.user_id, r.id, v_fire, v_fire <= now())
  on conflict (reminder_id, fire_at) do nothing;
end;
$$;
revoke all on function public.refresh_reminder_notifications(uuid) from public, anon, authenticated;
grant execute on function public.refresh_reminder_notifications(uuid) to service_role;

create or replace function public.refresh_target_notifications(p_type text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare r record;
begin
  for r in select id from public.reminders where target_type = p_type and target_id = p_id loop
    perform public.refresh_reminder_notifications(r.id);
  end loop;
end;
$$;
revoke all on function public.refresh_target_notifications(text, uuid) from public, anon, authenticated;

-- Default reminders (reminder_defaults, fallback [120]); offsets whose fire time already passed are not created (NOTI-9).
create or replace function public.apply_default_reminders(p_user_id uuid, p_type text, p_id uuid, p_target_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offsets integer[];
begin
  if p_target_at is null then return; end if;
  select d.offsets_min into v_offsets from public.reminder_defaults d where d.user_id = p_user_id;
  if not found then v_offsets := '{120}'; end if;
  insert into public.reminders (user_id, target_type, target_id, offset_min, is_default)
  select p_user_id, p_type, p_id, o, true
    from (select distinct o from unnest(coalesce(v_offsets, '{}')) as o where o >= 0) s
   where p_target_at - make_interval(mins => o) > now()
   order by o
   limit 5
  on conflict (target_type, target_id, offset_min) do nothing;
end;
$$;
revoke all on function public.apply_default_reminders(uuid, text, uuid, timestamptz) from public, anon, authenticated;

-- A user-added reminder replaces a default one with the same offset, and makes room when the cap (5) is full of defaults.
create or replace function public.reminders_merge_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if new.is_default then return new; end if;
  update public.reminders set is_default = false
   where target_type = new.target_type and target_id = new.target_id
     and offset_min = new.offset_min and is_default
  returning id into v_id;
  if v_id is not null then
    return null;   -- merged into the existing default row
  end if;
  if (select count(*) from public.reminders r
       where r.target_type = new.target_type and r.target_id = new.target_id) >= 5 then
    delete from public.reminders
     where id = (select r.id from public.reminders r
                  where r.target_type = new.target_type and r.target_id = new.target_id and r.is_default
                  order by r.offset_min desc, r.created_at limit 1);
  end if;
  return new;
end;
$$;
revoke all on function public.reminders_merge_defaults() from public, anon, authenticated;
create trigger reminders_a_merge_defaults
  before insert on public.reminders
  for each row execute function public.reminders_merge_defaults();

create or replace function public.reminders_after_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.refresh_reminder_notifications(new.id);
  return new;
end;
$$;
revoke all on function public.reminders_after_write() from public, anon, authenticated;
create trigger reminders_schedule
  after insert or update of offset_min, target_type, target_id on public.reminders
  for each row execute function public.reminders_after_write();

create or replace function public.todos_schedule_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.due_at is not null and not new.done then
      perform public.apply_default_reminders(new.user_id, 'todo', new.id, new.due_at);
    end if;
    return new;
  end if;
  -- update of due_at / done
  if new.due_at is not null and not new.done and old.due_at is null
     and not exists (select 1 from public.reminders r where r.target_type = 'todo' and r.target_id = new.id) then
    perform public.apply_default_reminders(new.user_id, 'todo', new.id, new.due_at);
  end if;
  perform public.refresh_target_notifications('todo', new.id);
  return new;
end;
$$;
revoke all on function public.todos_schedule_reminders() from public, anon, authenticated;
create trigger todos_schedule_ins after insert on public.todos
  for each row execute function public.todos_schedule_reminders();
create trigger todos_schedule_upd after update of due_at, done on public.todos
  for each row when (old.due_at is distinct from new.due_at or old.done is distinct from new.done)
  execute function public.todos_schedule_reminders();

create or replace function public.events_schedule_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.apply_default_reminders(new.user_id, 'event', new.id, new.start_at);
    return new;
  end if;
  perform public.refresh_target_notifications('event', new.id);
  return new;
end;
$$;
revoke all on function public.events_schedule_reminders() from public, anon, authenticated;
create trigger calendar_events_schedule_ins after insert on public.calendar_events
  for each row execute function public.events_schedule_reminders();
create trigger calendar_events_schedule_upd after update of start_at on public.calendar_events
  for each row when (old.start_at is distinct from new.start_at)
  execute function public.events_schedule_reminders();

-- ---------------------------------------------------------------------------
-- send-reminders: atomic claim (at-most-once, safe under concurrent invocations)
-- ---------------------------------------------------------------------------
-- Claims notifications whose fire time is within [now - p_late, now + p_early]. Older ones are marked skipped
-- (a reminder is never delivered long after the fact). Claimed rows get sent_at = now() immediately.
create or replace function public.claim_due_notifications(
  p_early interval default interval '1 minute',
  p_late  interval default interval '10 minutes',
  p_limit integer  default 200
)
returns table (
  id          uuid,
  user_id     uuid,
  reminder_id uuid,
  fire_at     timestamptz,
  target_type text,
  target_id   uuid,
  offset_min  integer,
  title       text,
  target_at   timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  select array_agg(x.id) into v_ids from (
    select n.id from public.notifications n
     where n.sent_at is null and not n.skipped and n.fire_at <= now() + p_early
     order by n.fire_at
     limit p_limit
     for update skip locked
  ) x;
  if v_ids is null then return; end if;

  update public.notifications n set skipped = true
   where n.id = any (v_ids) and n.fire_at < now() - p_late;

  return query
  with claimed as (
    update public.notifications n set sent_at = now()
     where n.id = any (v_ids) and not n.skipped
    returning n.id, n.user_id, n.reminder_id, n.fire_at
  )
  select c.id, c.user_id, c.reminder_id, c.fire_at, r.target_type, r.target_id, r.offset_min,
         coalesce(t.title, e.title), coalesce(t.due_at, e.start_at)
    from claimed c
    join public.reminders r on r.id = c.reminder_id
    left join public.todos t on r.target_type = 'todo' and t.id = r.target_id and not t.done
    left join public.calendar_events e on r.target_type = 'event' and e.id = r.target_id
   where coalesce(t.id, e.id) is not null
   order by c.fire_at;
end;
$$;
revoke all on function public.claim_due_notifications(interval, interval, integer) from public, anon, authenticated;
grant execute on function public.claim_due_notifications(interval, interval, integer) to service_role;

-- Give a claimed notification back (delivery failed everywhere): the next run retries while it is still in the window.
create or replace function public.release_notification(p_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.notifications set sent_at = null where id = p_id;
$$;
revoke all on function public.release_notification(uuid) from public, anon, authenticated;
grant execute on function public.release_notification(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- subscription gating (SUB-1/4)
-- ---------------------------------------------------------------------------
-- status: none (no row; treated as entitled so dev / pre-billing accounts keep working) | active | trial | expired.
-- A stored active/trial row whose expires_at has passed counts as expired.
create or replace function public.subscription_state(p_user_id uuid)
returns table (status text, entitled boolean, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.status, s.status <> 'expired', s.expires_at
    from (
      select case
               when sub.user_id is null then 'none'
               when sub.status = 'expired' then 'expired'
               when sub.expires_at is not null and sub.expires_at <= now() then 'expired'
               else sub.status
             end as status,
             sub.expires_at
        from (select 1) one
        left join public.subscriptions sub on sub.user_id = p_user_id
    ) s;
$$;
revoke all on function public.subscription_state(uuid) from public, anon, authenticated;
grant execute on function public.subscription_state(uuid) to service_role;

-- AI requests are blocked for expired subscriptions (reads, todos, calendar, memory listing keep working).
create or replace function public.agent_jobs_require_subscription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind in ('chat', 'handoff')
     and not (select st.entitled from public.subscription_state(new.user_id) st) then
    raise exception 'subscription_expired' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.agent_jobs_require_subscription() from public, anon, authenticated;
create trigger agent_jobs_a_subscription
  before insert on public.agent_jobs
  for each row execute function public.agent_jobs_require_subscription();

-- ---------------------------------------------------------------------------
-- cron: calendar fallback poll + channel renewal + housekeeping
-- ---------------------------------------------------------------------------
select cron.schedule('calendar-sync-poll', '*/10 * * * *', $$select public.invoke_edge_function('calendar-sync/poll')$$);
select cron.schedule('calendar-sync-renew', '17 * * * *', $$select public.invoke_edge_function('calendar-sync/renew')$$);
select cron.schedule('edge-housekeeping', '23 3 * * *', $$
  delete from public.oauth_states where expires_at < now();
  delete from public.pairing_attempts where created_at < now() - interval '1 day';
  delete from public.core_release_challenges where updated_at < now() - interval '1 day';
$$);
