begin;
select plan(17);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f6', 'rev-f@example.com');
-- f01 and f03 were logged in before the sign-outs of this test, f02 after them
insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-0000-0000-000000000f01', '00000000-0000-0000-0000-0000000000f6', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000000f02', '00000000-0000-0000-0000-0000000000f6', now() + interval '1 minute'),
  ('00000000-0000-0000-0000-000000000f03', '00000000-0000-0000-0000-0000000000f6', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-000000000f04', '00000000-0000-0000-0000-0000000000f6', now() - interval '1 hour');

create function pg_temp.login(p_session text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-0000-0000-0000000000f6', 'role', 'authenticated',
    'session_id', '00000000-0000-0000-0000-000000000' || p_session)::text, true);
$$;

-- unbound: binding never succeeded. stale: bound to a login that no longer exists. bound: the normal case.
insert into public.devices (id, user_id, type, name, public_key, session_id) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000f6', 'mobile', 'unbound', 'pk', null),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000f6', 'pc', 'stale', 'pk', '00000000-0000-0000-0000-000000000fff'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000f6', 'mobile', 'bound', 'pk', '00000000-0000-0000-0000-000000000f04'),
  ('00000000-0000-0000-0000-00000000d004', '00000000-0000-0000-0000-0000000000f6', 'pc', 'other', 'pk-other', '00000000-0000-0000-0000-000000000f03');

set local role authenticated;
select pg_temp.login('f03');

select is((select public_key from public.register_this_device('pc', 'other', 'macos', null)), 'pk-other',
  'a missing key keeps the stored one');
select throws_ok($$select public.set_core('00000000-0000-0000-0000-00000000d004', null)$$,
  '22023', 'invalid_core_value', 'set_core needs true or false');

select public.sign_out_device('00000000-0000-0000-0000-00000000d001');
select public.sign_out_device('00000000-0000-0000-0000-00000000d003');

-- the signed-out phone still holds its older login
select pg_temp.login('f01');
select throws_ok($$select public.register_this_device('mobile', 'again', 'ios', 'pk2')$$, '42501', 'device_revoked',
  'a signed-out device without a recorded session cannot come back');
select throws_ok($$select public.bind_device_session('00000000-0000-0000-0000-00000000d004')$$, '42501', 'device_revoked',
  'nor can its session move onto another device');
-- a bound device whose session was deleted but whose access token is still valid
select pg_temp.login('f04');
select throws_ok($$select public.bind_device_session('00000000-0000-0000-0000-00000000d004')$$, '42501', 'device_revoked',
  'a signed-out session cannot bind to another device');
reset role;
select is((select session_id::text || '/' || public_key from public.devices where name = 'other'),
  '00000000-0000-0000-0000-000000000f03/pk-other', 'the other device is untouched');
set local role authenticated;

-- logging in again works
select pg_temp.login('f02');
select lives_ok($$select public.register_this_device('mobile', 'again', 'ios', 'pk2')$$, 'a new login is accepted');
select lives_ok($$select public.bind_device_session((select id from public.devices where name = 'again'))$$,
  'a new login can bind');

-- stale session id
select pg_temp.login('f03');
select public.sign_out_device('00000000-0000-0000-0000-00000000d002');
select pg_temp.login('f01');
select throws_ok($$select public.register_this_device('pc', 'stale again', 'macos', 'pk')$$, '42501', 'device_revoked',
  'a signed-out device with a stale session cannot come back');
reset role;
select is((select session_id from public.devices where name = 'stale'), null, 'the dead session id is dropped');
select is((select session_id::text from public.devices where name = 'bound'), '00000000-0000-0000-0000-000000000f04',
  'a session that was really ended stays recorded');
set local role authenticated;

-- old apps rebind on every start, also with a session they share with a signed-out row
select pg_temp.login('f03');
reset role;
insert into public.devices (id, user_id, type, name, session_id) values
  ('00000000-0000-0000-0000-00000000d005', '00000000-0000-0000-0000-0000000000f6', 'mobile', 'shared', '00000000-0000-0000-0000-000000000f03');
set local role authenticated;
select public.sign_out_device('00000000-0000-0000-0000-00000000d005');
select lives_ok($$select public.bind_device_session('00000000-0000-0000-0000-00000000d004')$$,
  'a device already bound to the session can bind again');
select is((select name from public.register_this_device('pc', 'other', 'macos', 'pk-other')), 'other',
  'and still registers as itself');
select throws_ok($$select public.bind_device_session('00000000-0000-0000-0000-00000000d001')$$, '42501', null,
  'a revoked device cannot be bound');

select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.bind_device_session('00000000-0000-0000-0000-00000000d004')$$, '28000', 'not_authenticated',
  'bind needs a login');

reset role;
select ok(not has_function_privilege('anon', 'public.bind_device_session(uuid)', 'execute'), 'anon cannot bind');
select ok(has_function_privilege('authenticated', 'public.bind_device_session(uuid)', 'execute'), 'authenticated can bind');

select * from finish();
rollback;
