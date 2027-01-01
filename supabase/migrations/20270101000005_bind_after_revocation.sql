-- Old apps register or pair and then bind, ignoring a bind error. After another, unbound device was revoked
-- that bind must still work, or the new row stays without a session and cannot be signed out remotely.
create or replace function public.bind_device_session(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_sid     uuid;
  v_n       int;
  v_start   timestamptz;
  v_unbound timestamptz;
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
                  where id = p_device_id and user_id = v_uid and session_id = v_sid and revoked_at is null) then
    select created_at into v_start from auth.sessions where id = v_sid and user_id = v_uid;
    -- set only for a row nothing has bound yet: it may be newer than a revocation of some other unbound row
    select created_at into v_unbound from public.devices
     where id = p_device_id and user_id = v_uid and session_id is null and revoked_at is null;
    -- a revocation of this very session always refuses
    if exists (select 1 from public.devices d
                where d.user_id = v_uid and d.revoked_at is not null
                  and (d.session_id = v_sid
                       or (d.session_id is null
                           and d.revoked_at > coalesce(v_start, '-infinity'::timestamptz)
                           and d.revoked_at >= coalesce(v_unbound, '-infinity'::timestamptz)))) then
      raise exception 'device_revoked' using errcode = '42501';
    end if;
  end if;

  update public.devices set session_id = v_sid
   where id = p_device_id and user_id = v_uid and revoked_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'device_not_active' using errcode = '42501';
  end if;
end;
$$;

-- Rows revoked before devices_drop_dead_session existed can still carry a dead session id.
create or replace function public.drop_dead_revoked_sessions()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  update public.devices d set session_id = null
   where d.revoked_at is not null and d.session_id is not null
     and not exists (select 1 from auth.sessions s where s.id = d.session_id);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.drop_dead_revoked_sessions() from public, anon, authenticated;

select public.drop_dead_revoked_sessions();
