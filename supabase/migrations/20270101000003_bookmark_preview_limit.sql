-- 30 bookmark previews per account per 60 seconds.

create table public.bookmark_preview_calls (
  user_id uuid primary key references auth.users (id) on delete cascade,
  calls   timestamptz[] not null default '{}'
);
alter table public.bookmark_preview_calls enable row level security;
revoke all on public.bookmark_preview_calls from anon, authenticated;

-- 0 when allowed (and counted), otherwise the seconds to wait (1 to 60).
create or replace function public.consume_bookmark_preview(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_calls timestamptz[];
  v_now   timestamptz;
begin
  insert into public.bookmark_preview_calls (user_id) values (p_user_id)
  on conflict (user_id) do nothing;
  select calls into v_calls from public.bookmark_preview_calls where user_id = p_user_id for update;

  -- read after the row lock: now() would be the time before waiting for it
  v_now := clock_timestamp();
  v_calls := array(select c from unnest(v_calls) c where c > v_now - interval '60 seconds' order by c);
  if cardinality(v_calls) >= 30 then
    return least(60, greatest(1, ceil(extract(epoch from (v_calls[1] + interval '60 seconds' - v_now)))::integer));
  end if;
  update public.bookmark_preview_calls set calls = v_calls || v_now where user_id = p_user_id;
  return 0;
end;
$$;

revoke all on function public.consume_bookmark_preview(uuid) from public, anon, authenticated;
grant execute on function public.consume_bookmark_preview(uuid) to service_role;
