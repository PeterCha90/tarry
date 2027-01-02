-- A signed-out device must not come back, also when its session was never recorded on the row.

-- A recorded session that no longer exists says nothing about the device's current login: drop it on revocation,
-- so the row counts as unbound. Fires before sign_out_device deletes a live session, which therefore stays.
create or replace function public.devices_drop_dead_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from auth.sessions s where s.id = new.session_id) then
    new.session_id := null;
  end if;
  return new;
end;
$$;
revoke all on function public.devices_drop_dead_session() from public, anon, authenticated;
create trigger devices_drop_dead_session
  before update of revoked_at on public.devices
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function public.devices_drop_dead_session();

-- True when this login was signed out: a revoked row carries it, or an unbound row (of p_type, any type when
-- null) was revoked after it started. A later login passes. A session without a row or start time does not.
create or replace function public.device_session_signed_out(p_user_id uuid, p_session_id uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.devices d
     where d.user_id = p_user_id and d.revoked_at is not null
       and (d.session_id = p_session_id
            or (d.session_id is null
                and (p_type is null or d.type = p_type)
                and d.revoked_at > coalesce(
                      (select s.created_at from auth.sessions s where s.id = p_session_id and s.user_id = p_user_id),
                      '-infinity'::timestamptz))));
$$;
revoke all on function public.device_session_signed_out(uuid, uuid, text) from public, anon, authenticated;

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
    update public.devices set public_key = coalesce(p_public_key, public_key), last_seen_at = now()
     where id = v_row.id
    returning * into v_row;
    return v_row;
  end if;

  -- a signed-out device keeps a valid access token for a while and must not come back with it
  if public.device_session_signed_out(v_uid, v_sid, p_device_type) then
    raise exception 'device_revoked' using errcode = '42501';
  end if;
  -- register_device and claim_pairing_code bypass this limit on purpose, so that old apps keep working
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
  if p_on is null then
    raise exception 'invalid_core_value' using errcode = '22023';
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

-- Same as before, plus: a signed-out login cannot move onto another device row.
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
  perform pg_advisory_xact_lock(hashtextextended('tarry.devices:' || v_uid::text, 0));

  -- rebinding the row that already has this session changes nothing (old apps do it on every start)
  if not exists (select 1 from public.devices
                  where id = p_device_id and user_id = v_uid and session_id = v_sid and revoked_at is null)
     and public.device_session_signed_out(v_uid, v_sid, null) then
    raise exception 'device_revoked' using errcode = '42501';
  end if;

  update public.devices set session_id = v_sid
   where id = p_device_id and user_id = v_uid and revoked_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'device_not_active' using errcode = '42501';
  end if;
end;
$$;
