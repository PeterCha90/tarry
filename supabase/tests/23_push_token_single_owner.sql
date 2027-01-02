begin;
select plan(16);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a8', 'push-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b8', 'push-b@example.com');

create function pg_temp.login(p_user text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-0000-0000-0000000000' || p_user, 'role', 'authenticated')::text, true);
$$;

-- one phone signed in by two accounts in turn, and another phone of A's
insert into public.devices (id, user_id, type, name, platform, push_token) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000a8', 'mobile', 'a-phone', 'ios', 'apns:shared'),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-0000000000b8', 'mobile', 'b-phone', 'ios', null),
  ('00000000-0000-0000-0000-00000000e003', '00000000-0000-0000-0000-0000000000a8', 'mobile', 'a-other', 'android', 'fcm:other');

create function pg_temp.tokens() returns text language sql as $$
  select string_agg(name || '=' || coalesce(push_token, '-'), ' ' order by id) from public.devices where name like any (array['a-%', 'b-%']);
$$;

set local role authenticated;
select pg_temp.login('b8');
select results_eq(
  $$update public.devices set push_token = 'apns:shared' where id = '00000000-0000-0000-0000-00000000e002' returning name, push_token$$,
  $$values ('b-phone', 'apns:shared')$$,
  'B saves the token and sees only its own row come back');
reset role;
select is(pg_temp.tokens(), 'a-phone=- b-phone=apns:shared a-other=fcm:other',
  'the token leaves the other account''s row, and no other token is touched');

-- writing the same token on the same row again is not a new claim
update public.devices set push_token = null where id = '00000000-0000-0000-0000-00000000e001';
alter table public.devices disable trigger devices_claim_push_token_update;
update public.devices set push_token = 'apns:shared' where id = '00000000-0000-0000-0000-00000000e001';
alter table public.devices enable trigger devices_claim_push_token_update;
set local role authenticated;
select pg_temp.login('b8');
update public.devices set push_token = 'apns:shared' where id = '00000000-0000-0000-0000-00000000e002';
reset role;
select is(pg_temp.tokens(), 'a-phone=apns:shared b-phone=apns:shared a-other=fcm:other',
  'rewriting the same token changes nothing');

-- clearing is not a claim either
update public.devices set push_token = null where id = '00000000-0000-0000-0000-00000000e002';
select is(pg_temp.tokens(), 'a-phone=apns:shared b-phone=- a-other=fcm:other', 'setting null touches nothing else');

-- a changed token is claimed from whoever has it, the same account included
set local role authenticated;
select pg_temp.login('a8');
update public.devices set push_token = 'fcm:other' where id = '00000000-0000-0000-0000-00000000e001';
reset role;
select is(pg_temp.tokens(), 'a-phone=fcm:other b-phone=- a-other=-', 'and moves between rows of one account');

-- a new row that arrives with a token
insert into public.devices (id, user_id, type, name, platform, push_token) values
  ('00000000-0000-0000-0000-00000000e004', '00000000-0000-0000-0000-0000000000b8', 'mobile', 'b-new', 'android', 'fcm:other');
select is(pg_temp.tokens(), 'a-phone=- b-phone=- a-other=- b-new=fcm:other', 'an inserted token is claimed too');

-- RLS is as it was
set local role authenticated;
select pg_temp.login('b8');
select is_empty($$select 1 from public.devices where user_id = '00000000-0000-0000-0000-0000000000a8'$$,
  'a user cannot read another user''s rows');
select is_empty(
  $$update public.devices set push_token = 'apns:mine' where id = '00000000-0000-0000-0000-00000000e003' returning 1$$,
  'nor write them');
reset role;
select is((select push_token from public.devices where name = 'a-other'), null, 'the row is unchanged');

select ok(not has_function_privilege('authenticated', 'public.devices_claim_push_token()', 'execute'), 'users cannot call it');
select ok(not has_function_privilege('anon', 'public.devices_claim_push_token()', 'execute'), 'nor can anon');
select is((select count(*)::int from pg_proc where oid = 'public.devices_claim_push_token()'::regprocedure
             and prosecdef and proconfig @> array['search_path=""']), 1, 'security definer with a pinned search_path');

-- The one-time cleanup of the migration has already run by now, on an empty or clean table. What follows runs a copy
-- of its statement on prepared duplicates: it checks which row the ordering keeps, not that the migration ran it.
alter table public.devices disable trigger devices_claim_push_token_insert;
insert into public.devices (id, user_id, type, name, push_token, revoked_at, last_seen_at, created_at) values
  -- the revoked row was seen later and is newer: being live still wins
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000a8', 'mobile', 'r-revoked', 'apns:r', now(), now(), now()),
  ('00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000b8', 'mobile', 'r-live', 'apns:r', null, now() - interval '9 days', now() - interval '9 days'),
  -- both live: the later last_seen_at wins over the later created_at
  ('00000000-0000-0000-0000-00000000c003', '00000000-0000-0000-0000-0000000000a8', 'mobile', 's-seen-now', 'apns:s', null, now(), now() - interval '9 days'),
  ('00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-0000000000b8', 'mobile', 's-seen-before', 'apns:s', null, now() - interval '1 day', now()),
  -- never seen loses to seen
  ('00000000-0000-0000-0000-00000000c005', '00000000-0000-0000-0000-0000000000a8', 'mobile', 'n-never', 'apns:n', null, null, now()),
  ('00000000-0000-0000-0000-00000000c006', '00000000-0000-0000-0000-0000000000b8', 'mobile', 'n-seen', 'apns:n', null, now() - interval '9 days', now() - interval '9 days'),
  -- neither seen: the newer row; a token held once, and no token, stay as they are
  ('00000000-0000-0000-0000-00000000c007', '00000000-0000-0000-0000-0000000000a8', 'mobile', 'c-old', 'apns:c', null, null, now() - interval '1 day'),
  ('00000000-0000-0000-0000-00000000c008', '00000000-0000-0000-0000-0000000000b8', 'mobile', 'c-new', 'apns:c', null, null, now()),
  ('00000000-0000-0000-0000-00000000c009', '00000000-0000-0000-0000-0000000000a8', 'mobile', 'o-only', 'apns:o', now(), null, now()),
  ('00000000-0000-0000-0000-00000000c00a', '00000000-0000-0000-0000-0000000000a8', 'mobile', 'o-none', null, null, now(), now());
alter table public.devices enable trigger devices_claim_push_token_insert;

update public.devices d set push_token = null
  from (select id, row_number() over (
          partition by push_token
          order by (revoked_at is null) desc, last_seen_at desc nulls last, created_at desc, id) as n
          from public.devices where push_token is not null) r
 where r.id = d.id and r.n > 1;

create function pg_temp.holders(p_prefix text) returns text language sql as $$
  select string_agg(name, ' ' order by name) from public.devices where name like p_prefix || '-%' and push_token is not null;
$$;
select is(pg_temp.holders('r'), 'r-live', 'cleanup: a live row beats a revoked one');
select is(pg_temp.holders('s'), 's-seen-now', 'cleanup: then the row seen most recently');
select is(pg_temp.holders('n'), 'n-seen', 'cleanup: never seen comes last');
select is(concat_ws(' ', pg_temp.holders('c'), pg_temp.holders('o')), 'c-new o-only',
  'cleanup: then the newest row, and a token held once stays');

select * from finish();
rollback;
