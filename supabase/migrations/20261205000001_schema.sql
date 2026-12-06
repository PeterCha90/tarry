-- Tarry schema (PRD section 6 + docs/ARCHITECTURE.md extras).
-- Every table hangs off auth.users with ON DELETE CASCADE so account deletion wipes all data.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles (PRD "users": id/email/created_at live in auth.users + this row)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text,
  display_name text,
  locale       text not null default 'ko',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.agent_profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  name       text not null default '태리' check (char_length(name) between 1 and 40),
  image_url  text,
  preset_id  text default 'dog-01',
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- devices
-- ---------------------------------------------------------------------------
create table public.devices (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  type             text not null check (type in ('pc', 'mobile')),
  name             text not null check (char_length(name) between 1 and 80),
  platform         text check (platform in ('macos', 'windows', 'linux', 'ios', 'android')),
  is_core          boolean not null default false,
  push_token       text,
  last_seen_at     timestamptz,
  memory_enabled   boolean not null default false,
  memory_status    text not null default 'unavailable',
  public_key       text,                       -- Ed25519, base64
  revoked_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint devices_core_is_pc check (not is_core or type = 'pc'),
  constraint devices_revoked_not_core check (not (is_core and revoked_at is not null))
);
create index devices_user_id_idx on public.devices (user_id);
-- exactly one active core device per account
create unique index devices_one_core_per_user
  on public.devices (user_id) where is_core and revoked_at is null;

-- ---------------------------------------------------------------------------
-- chat
-- ---------------------------------------------------------------------------
create table public.conversations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  title      text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_user_created_idx on public.conversations (user_id, created_at desc);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  conversation_id uuid references public.conversations (id) on delete cascade,
  role            text not null check (role in ('user', 'agent')),
  content         text not null default '',
  engine          text,
  device_id       uuid references public.devices (id) on delete set null,
  run_id          text,
  status          text not null default 'complete' check (status in ('streaming', 'complete', 'error')),
  surface_ids     text[] not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index messages_user_created_idx on public.messages (user_id, created_at);
create index messages_conversation_created_idx on public.messages (conversation_id, created_at);
create index messages_run_id_idx on public.messages (run_id) where run_id is not null;
create index messages_device_id_idx on public.messages (device_id) where device_id is not null;

create table public.ui_surfaces (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  message_id    uuid not null references public.messages (id) on delete cascade,
  surface_id    text not null,
  catalog_id    text not null,
  a2ui_version  text not null default '0.9',
  operations    jsonb not null default '[]'::jsonb,
  data_model    jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (message_id, surface_id)
);
create index ui_surfaces_user_id_idx on public.ui_surfaces (user_id);

create table public.agent_jobs (
  id                      uuid primary key default gen_random_uuid(),
  user_id                 uuid not null references auth.users (id) on delete cascade,
  message_id              uuid references public.messages (id) on delete cascade,
  conversation_id         uuid references public.conversations (id) on delete cascade,
  requested_by_device_id  uuid references public.devices (id) on delete set null,
  engine                  text,
  status                  text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  kind                    text not null default 'chat'
                            check (kind in ('chat', 'memory_list', 'memory_search', 'memory_delete', 'handoff')),
  payload                 jsonb not null default '{}'::jsonb,
  result                  jsonb,
  error                   text,
  signature               text,   -- Ed25519 over job.id|message_id|kind|sha256(payload)
  created_at              timestamptz not null default now(),
  started_at              timestamptz,
  finished_at             timestamptz
);
create index agent_jobs_user_status_created_idx on public.agent_jobs (user_id, status, created_at);
create index agent_jobs_message_id_idx on public.agent_jobs (message_id) where message_id is not null;
create index agent_jobs_conversation_id_idx on public.agent_jobs (conversation_id) where conversation_id is not null;
create index agent_jobs_device_id_idx on public.agent_jobs (requested_by_device_id) where requested_by_device_id is not null;

-- ---------------------------------------------------------------------------
-- todo / bookmark / calendar
-- ---------------------------------------------------------------------------
create table public.todo_categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40 and name <> '전체'),  -- "전체" is a virtual tab
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);
create index todo_categories_user_order_idx on public.todo_categories (user_id, sort_order);

create table public.todos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  category_id uuid references public.todo_categories (id) on delete set null,
  title       text not null check (char_length(title) >= 1),
  due_at      timestamptz,
  done        boolean not null default false,
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index todos_user_created_idx on public.todos (user_id, created_at desc);
create index todos_user_due_idx on public.todos (user_id, due_at) where due_at is not null;
create index todos_category_id_idx on public.todos (category_id) where category_id is not null;

create table public.bookmark_categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);

create table public.bookmarks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  category_id uuid references public.bookmark_categories (id) on delete set null,
  url         text not null,
  title       text,
  description text,
  thumbnail   text,
  is_read     boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index bookmarks_user_created_idx on public.bookmarks (user_id, created_at desc);
create index bookmarks_user_url_idx on public.bookmarks (user_id, url);
create index bookmarks_category_id_idx on public.bookmarks (category_id) where category_id is not null;

create table public.calendar_events (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  google_event_id text,
  title           text not null,
  description     text,
  location        text,
  all_day         boolean not null default false,
  start_at        timestamptz not null,
  end_at          timestamptz not null,
  synced_at       timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint calendar_events_range check (end_at >= start_at),
  unique (user_id, google_event_id)
);
create index calendar_events_user_start_idx on public.calendar_events (user_id, start_at);

-- ---------------------------------------------------------------------------
-- reminders / notifications
-- ---------------------------------------------------------------------------
create table public.reminders (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  target_type text not null check (target_type in ('todo', 'event')),
  target_id   uuid not null,
  offset_min  integer not null check (offset_min >= 0),
  is_default  boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (target_type, target_id, offset_min)
);
create index reminders_user_id_idx on public.reminders (user_id);
create index reminders_target_idx on public.reminders (target_type, target_id);

create table public.reminder_defaults (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  offsets_min integer[] not null default '{120}',
  updated_at  timestamptz not null default now(),
  constraint reminder_defaults_max_5 check (coalesce(cardinality(offsets_min), 0) <= 5),
  constraint reminder_defaults_nonneg check (0 <= all (offsets_min))
);

create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  reminder_id uuid not null references public.reminders (id) on delete cascade,
  fire_at     timestamptz not null,
  sent_at     timestamptz,
  skipped     boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (reminder_id, fire_at)
);
create index notifications_user_id_idx on public.notifications (user_id);
create index notifications_due_idx on public.notifications (fire_at) where sent_at is null and not skipped;

-- reminders cap (max 5 per target) + clean up when the target goes away
create or replace function public.enforce_reminder_cap()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.reminders r
        where r.target_type = new.target_type
          and r.target_id = new.target_id
          and r.id is distinct from new.id) >= 5 then
    raise exception 'reminder_limit_exceeded: max 5 reminders per target'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger reminders_cap
  before insert or update of target_type, target_id on public.reminders
  for each row execute function public.enforce_reminder_cap();

create or replace function public.delete_target_reminders()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from public.reminders
   where target_id = old.id
     and target_type = tg_argv[0];
  return old;
end;
$$;
create trigger todos_delete_reminders after delete on public.todos
  for each row execute function public.delete_target_reminders('todo');
create trigger calendar_events_delete_reminders after delete on public.calendar_events
  for each row execute function public.delete_target_reminders('event');

-- ---------------------------------------------------------------------------
-- integrations / billing / files / backups
-- ---------------------------------------------------------------------------
create table public.google_accounts (
  user_id             uuid primary key references auth.users (id) on delete cascade,
  google_email        text,
  refresh_token       text not null,          -- encrypted by the edge function (TOKEN_ENCRYPTION_KEY)
  calendar_id         text not null default 'primary',
  sync_token          text,
  channel_id          text,
  channel_expires_at  timestamptz,
  connected_at        timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table public.file_transfers (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  r2_key            text not null,
  file_name         text,
  mime_type         text,
  size              bigint not null check (size >= 0 and size <= 104857600),   -- 100 MB
  uploader_device_id uuid references public.devices (id) on delete set null,
  target_device_ids uuid[] not null default '{}',
  acked_device_ids  uuid[] not null default '{}',
  expires_at        timestamptz not null default (now() + interval '72 hours'),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index file_transfers_user_created_idx on public.file_transfers (user_id, created_at desc);
create index file_transfers_expires_idx on public.file_transfers (expires_at);

create table public.subscriptions (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  plan       text not null,
  status     text not null check (status in ('active', 'trial', 'expired')),
  store      text check (store in ('apple', 'google', 'web')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memory_backups (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  r2_key     text not null,
  size       bigint not null check (size >= 0),
  created_at timestamptz not null default now()
);
create index memory_backups_user_created_idx on public.memory_backups (user_id, created_at desc);

create table public.pairing_codes (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null check (code ~ '^[0-9]{6}$'),
  user_id             uuid not null references auth.users (id) on delete cascade,
  core_device_id      uuid not null references public.devices (id) on delete cascade,
  expires_at          timestamptz not null default (now() + interval '5 minutes'),
  used_at             timestamptz,
  used_by_device_id   uuid references public.devices (id) on delete set null,
  created_at          timestamptz not null default now()
);
create index pairing_codes_user_id_idx on public.pairing_codes (user_id);
create index pairing_codes_core_device_idx on public.pairing_codes (core_device_id);
create unique index pairing_codes_active_code_idx on public.pairing_codes (code) where used_at is null;

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','agent_profiles','devices','conversations','messages','ui_surfaces',
    'todo_categories','todos','bookmark_categories','bookmarks','calendar_events',
    'reminder_defaults','google_accounts','file_transfers','subscriptions'
  ] loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.set_updated_at()',
      t || '_set_updated_at', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- signup bootstrap: profile + reminder_defaults [120] + default agent profile
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  insert into public.reminder_defaults (user_id, offsets_min) values (new.id, '{120}');
  insert into public.agent_profiles (user_id, name, preset_id) values (new.id, '태리', 'dog-01');
  return new;
end;
$$;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- keep profiles.email in sync
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();

-- ---------------------------------------------------------------------------
-- is_active_device: device belongs to caller (or any user for service_role) and is not revoked
-- ---------------------------------------------------------------------------
create or replace function public.is_active_device(p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.devices d
     where d.id = p_device_id
       and d.revoked_at is null
       and d.user_id = coalesce((select auth.uid()), d.user_id)
  );
$$;
revoke all on function public.is_active_device(uuid) from public, anon;
grant execute on function public.is_active_device(uuid) to authenticated, service_role;
