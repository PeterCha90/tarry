begin;
select plan(13);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a7', 'bind-a@example.com');
-- all three logins are older than the revocation below
insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-0000-0000-000000000a01', '00000000-0000-0000-0000-0000000000a7', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000000a02', '00000000-0000-0000-0000-0000000000a7', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000000a03', '00000000-0000-0000-0000-0000000000a7', now() - interval '1 hour');

create function pg_temp.login(p_session text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-0000-0000-0000000000a7', 'role', 'authenticated',
    'session_id', '00000000-0000-0000-0000-000000000' || p_session)::text, true);
$$;

insert into public.devices (id, user_id, type, name, created_at) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000a7', 'mobile', 'lost', now() - interval '20 minutes'),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-0000000000a7', 'mobile', 'older', now() - interval '10 minutes');

set local role authenticated;
select pg_temp.login('a01');
select public.revoke_device('00000000-0000-0000-0000-00000000e001');
reset role;
-- in the past, so rows made from here on are younger than the revocation (now() is fixed in a transaction)
update public.devices set revoked_at = now() - interval '5 minutes' where name = 'lost';
set local role authenticated;

-- old PC app: register, then bind
select public.register_device('new pc', 'macos', 'pk-pc');
select lives_ok($$select public.bind_device_session((select id from public.devices where name = 'new pc'))$$,
  'a PC registered after the revocation can bind');
select is((select name from public.register_this_device('pc', 'x', 'macos', 'pk-pc')), 'new pc',
  'and keeps its row after the app update');

-- old phone app: pair, then bind
create temp table code on commit drop as select * from public.create_pairing_code();
select pg_temp.login('a02');
select public.claim_pairing_code((select code from code), 'new phone', 'mobile', 'ios', 'pk-phone');
select lives_ok($$select public.bind_device_session((select id from public.devices where name = 'new phone'))$$,
  'a phone paired after the revocation can bind');
select is((select name from public.register_this_device('mobile', 'x', 'ios', 'pk-phone')), 'new phone',
  'and keeps its row after the app update');

select pg_temp.login('a03');
select throws_ok($$select public.bind_device_session('00000000-0000-0000-0000-00000000e002')$$, '42501', 'device_revoked',
  'an unbound row older than the revocation is still refused');

-- a session that was itself signed out stays refused, also for a younger row
select pg_temp.login('a02');
select public.sign_out_device((select id from public.devices where name = 'new phone'));
reset role;
insert into public.devices (id, user_id, type, name, created_at) values
  ('00000000-0000-0000-0000-00000000e003', '00000000-0000-0000-0000-0000000000a7', 'mobile', 'later', now() + interval '1 minute');
set local role authenticated;
select throws_ok($$select public.bind_device_session('00000000-0000-0000-0000-00000000e003')$$, '42501', 'device_revoked',
  'a signed-out session cannot bind to a younger row either');

-- one-time cleanup of rows revoked before the trigger existed
reset role;
delete from public.devices where user_id = '00000000-0000-0000-0000-0000000000a7';
select is(public.drop_dead_revoked_sessions(), 0, 'nothing to clean');
insert into public.devices (user_id, type, name, session_id, revoked_at) values
  ('00000000-0000-0000-0000-0000000000a7', 'pc', 'dead-revoked', '00000000-0000-0000-0000-000000000fff', now()),
  ('00000000-0000-0000-0000-0000000000a7', 'pc', 'live-revoked', '00000000-0000-0000-0000-000000000a01', now()),
  ('00000000-0000-0000-0000-0000000000a7', 'pc', 'dead-active', '00000000-0000-0000-0000-000000000ffe', null);
select is(public.drop_dead_revoked_sessions(), 1, 'one dead id is dropped');
select is((select session_id from public.devices where name = 'dead-revoked'), null, 'the revoked row is unbound now');
select is((select session_id::text from public.devices where name = 'live-revoked'), '00000000-0000-0000-0000-000000000a01',
  'a live session stays');
select is((select session_id::text from public.devices where name = 'dead-active'), '00000000-0000-0000-0000-000000000ffe',
  'active rows are not touched');
select is(public.drop_dead_revoked_sessions(), 0, 'running it again changes nothing');
select ok(not has_function_privilege('authenticated', 'public.drop_dead_revoked_sessions()', 'execute')
      and not has_function_privilege('anon', 'public.drop_dead_revoked_sessions()', 'execute'), 'clients cannot run the cleanup');

select * from finish();
rollback;
