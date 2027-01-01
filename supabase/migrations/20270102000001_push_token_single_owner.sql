-- A push token names one phone, not one account. A phone that signed out without reaching the server leaves its
-- token on the old account's row; the next account on it gets the same token from Apple, and the old account's
-- reminders would arrive too. So the row a token was last saved on is the only row that keeps it.

create index devices_push_token_idx on public.devices (push_token) where push_token is not null;

-- Rows of other accounts are changed, which RLS does not let the writer do: hence security definer. Only
-- push_token is touched, and nothing is returned to the writer.
create or replace function public.devices_claim_push_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- two rows saving one token at once: the second waits, then sees the first
  perform pg_advisory_xact_lock(hashtextextended('tarry.push_token:' || new.push_token, 0));
  -- setting null does not fire these triggers again
  update public.devices set push_token = null
   where push_token = new.push_token and id <> new.id;
  return null;
end;
$$;
revoke all on function public.devices_claim_push_token() from public, anon, authenticated;

create trigger devices_claim_push_token_insert
  after insert on public.devices
  for each row when (new.push_token is not null)
  execute function public.devices_claim_push_token();

create trigger devices_claim_push_token_update
  after update of push_token on public.devices
  for each row when (new.push_token is not null and new.push_token is distinct from old.push_token)
  execute function public.devices_claim_push_token();

-- Tokens already on more than one row are settled once: saving the same value again claims nothing, so no later
-- write would. One row keeps each: live before revoked, then seen most recently, then the newest. This comes last:
-- creating the index and the triggers holds off writers until the migration commits, so every saved token is seen
-- here and no pair can slip in behind it. It only writes null, which the update trigger ignores.
update public.devices d set push_token = null
  from (select id, row_number() over (
          partition by push_token
          order by (revoked_at is null) desc, last_seen_at desc nulls last, created_at desc, id) as n
          from public.devices where push_token is not null) r
 where r.id = d.id and r.n > 1;
