-- Client-callable RPCs. All SECURITY DEFINER with an empty search_path; callers must be
-- authenticated. They enforce ownership with auth.uid() themselves.

-- register_device: first (core) PC registration. Fails if an active core already exists.
create or replace function public.register_device(
  p_device_name text,
  p_platform    text,
  p_public_key  text,
  p_device_type text default 'pc'
)
returns public.devices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row public.devices;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_device_type <> 'pc' then
    raise exception 'core_device_must_be_pc' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.devices where user_id = v_uid and is_core and revoked_at is null) then
    raise exception 'core_device_exists' using errcode = 'unique_violation';
  end if;
  insert into public.devices (user_id, type, name, platform, public_key, is_core, last_seen_at)
  values (v_uid, 'pc', p_device_name, p_platform, p_public_key, true, now())
  returning * into v_row;
  return v_row;
end;
$$;

-- create_pairing_code: 6 digits, 5 min. Requires an active core device (optionally verified by id).
create or replace function public.create_pairing_code(p_device_id uuid default null)
returns public.pairing_codes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_core uuid;
  v_code text;
  v_row  public.pairing_codes;
  v_try  int := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select id into v_core from public.devices
   where user_id = v_uid and is_core and revoked_at is null;
  if v_core is null then
    raise exception 'no_core_device' using errcode = 'P0002';
  end if;
  if p_device_id is not null and p_device_id <> v_core then
    raise exception 'not_core_device' using errcode = '42501';
  end if;

  -- housekeeping: drop expired codes and this user's unused ones
  delete from public.pairing_codes
   where expires_at < now() - interval '1 hour'
      or (user_id = v_uid and used_at is null);

  loop
    v_try := v_try + 1;
    v_code := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0');
    begin
      insert into public.pairing_codes (code, user_id, core_device_id)
      values (v_code, v_uid, v_core)
      returning * into v_row;
      return v_row;
    exception when unique_violation then
      if v_try > 20 then raise; end if;
    end;
  end loop;
end;
$$;

-- claim_pairing_code: called by the new device (already signed in as the same user).
create or replace function public.claim_pairing_code(
  p_code        text,
  p_device_name text,
  p_device_type text,
  p_platform    text,
  p_public_key  text
)
returns public.devices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_pc   public.pairing_codes;
  v_dev  public.devices;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_device_type not in ('pc', 'mobile') then
    raise exception 'invalid_device_type' using errcode = 'check_violation';
  end if;

  select * into v_pc from public.pairing_codes
   where code = p_code and user_id = v_uid and used_at is null
   for update;
  if not found then
    raise exception 'invalid_pairing_code' using errcode = 'P0002';
  end if;
  if v_pc.expires_at < now() then
    raise exception 'pairing_code_expired' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.devices
                  where id = v_pc.core_device_id and is_core and revoked_at is null) then
    raise exception 'core_device_unavailable' using errcode = 'P0002';
  end if;

  insert into public.devices (user_id, type, name, platform, public_key, is_core, last_seen_at)
  values (v_uid, p_device_type, p_device_name, p_platform, p_public_key, false, now())
  returning * into v_dev;

  update public.pairing_codes set used_at = now(), used_by_device_id = v_dev.id where id = v_pc.id;
  return v_dev;
end;
$$;

create or replace function public.heartbeat(p_device_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ts timestamptz := now();
  v_n  int;
begin
  update public.devices set last_seen_at = v_ts
   where id = p_device_id and user_id = (select auth.uid()) and revoked_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'device_not_active' using errcode = '42501';
  end if;
  return v_ts;
end;
$$;

-- revoke_device: normal (non re-auth) unlink from Settings. Force-release of a dead core goes through
-- the `force-release-core` edge function (service role).
create or replace function public.revoke_device(p_device_id uuid)
returns public.devices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.devices;
begin
  update public.devices
     set revoked_at = now(), is_core = false, push_token = null
   where id = p_device_id and user_id = (select auth.uid()) and revoked_at is null
  returning * into v_row;
  if not found then
    raise exception 'device_not_found' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

create or replace function public.delete_conversation(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  delete from public.conversations
   where id = p_conversation_id and user_id = (select auth.uid());
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;
  -- messages, ui_surfaces and agent_jobs go away via ON DELETE CASCADE
end;
$$;

create or replace function public.delete_messages_between(
  p_from timestamptz,
  p_to   timestamptz,
  p_conversation_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  delete from public.messages
   where user_id = (select auth.uid())
     and created_at >= p_from and created_at <= p_to
     and (p_conversation_id is null or conversation_id = p_conversation_id);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'register_device(text,text,text,text)',
    'create_pairing_code(uuid)',
    'claim_pairing_code(text,text,text,text,text)',
    'heartbeat(uuid)',
    'revoke_device(uuid)',
    'delete_conversation(uuid)',
    'delete_messages_between(timestamptz,timestamptz,uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

-- trigger functions must not be callable through the API
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.handle_user_email_change() from public, anon, authenticated;
