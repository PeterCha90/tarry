-- Devices work with sign-in alone: they register themselves, and the core role is a switch on a PC.
-- register_device / claim_pairing_code / revoke_device stay for old apps.

create or replace function public.register_this_device(
  p_device_type text,
  p_device_name text,
  p_platform    text,
  p_public_key  text
)
returns public.devices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_sid uuid;
  v_row public.devices;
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
  if p_device_type is null or p_device_type not in ('pc', 'mobile') then
    raise exception 'invalid_device_type' using errcode = 'check_violation';
  end if;

  -- two first launches at once must not create two rows or pass the limit
  perform pg_advisory_xact_lock(hashtextextended('tarry.devices:' || v_uid::text, 0));

  -- old clients can have bound several rows to one session; prefer the matching type
  select * into v_row from public.devices
   where user_id = v_uid and session_id = v_sid and revoked_at is null
   order by (type = p_device_type) desc, created_at desc
   limit 1;
  if found then
    update public.devices set public_key = p_public_key, last_seen_at = now()
     where id = v_row.id
    returning * into v_row;
    return v_row;
  end if;

  -- a signed-out device keeps a valid access token for a while and must not come back with it
  if exists (select 1 from public.devices where user_id = v_uid and session_id = v_sid) then
    raise exception 'device_revoked' using errcode = '42501';
  end if;
  if (select count(*) from public.devices where user_id = v_uid and revoked_at is null) >= 10 then
    raise exception 'device_limit_reached' using errcode = '54000';
  end if;

  insert into public.devices (user_id, type, name, platform, public_key, is_core, session_id, last_seen_at)
  values (v_uid, p_device_type, p_device_name, p_platform, p_public_key, false, v_sid, now())
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.set_core(p_device_id uuid, p_on boolean)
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
  perform pg_advisory_xact_lock(hashtextextended('tarry.devices:' || v_uid::text, 0));

  select * into v_row from public.devices
   where id = p_device_id and user_id = v_uid and revoked_at is null
   for update;
  if not found then
    raise exception 'device_not_found' using errcode = 'P0002';
  end if;
  if p_on then
    if v_row.type <> 'pc' then
      raise exception 'core_device_must_be_pc' using errcode = 'check_violation';
    end if;
    if exists (select 1 from public.devices
                where user_id = v_uid and is_core and revoked_at is null and id <> p_device_id) then
      raise exception 'core_device_exists' using errcode = 'unique_violation';
    end if;
  end if;

  begin
    update public.devices set is_core = p_on where id = p_device_id returning * into v_row;
  exception when unique_violation then
    -- register_device does not take the lock, so the index can still win the race
    raise exception 'core_device_exists' using errcode = 'unique_violation';
  end;
  return v_row;
end;
$$;

-- Unlike revoke_device this also ends the login session of the device.
create or replace function public.sign_out_device(p_device_id uuid)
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
  perform pg_advisory_xact_lock(hashtextextended('tarry.devices:' || v_uid::text, 0));

  update public.devices
     set revoked_at = now(), is_core = false, push_token = null
   where id = p_device_id and user_id = v_uid and revoked_at is null
  returning * into v_row;
  if not found then
    raise exception 'device_not_found' using errcode = 'P0002';
  end if;
  -- keeps the session when another active device shares it
  perform public.revoke_device_session(v_uid, v_row.session_id);
  return v_row;
end;
$$;

revoke all on function public.register_this_device(text, text, text, text) from public, anon;
revoke all on function public.set_core(uuid, boolean) from public, anon;
revoke all on function public.sign_out_device(uuid) from public, anon;
grant execute on function public.register_this_device(text, text, text, text) to authenticated, service_role;
grant execute on function public.set_core(uuid, boolean) to authenticated, service_role;
grant execute on function public.sign_out_device(uuid) to authenticated, service_role;
