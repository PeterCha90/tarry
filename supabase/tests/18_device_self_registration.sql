begin;
select plan(49);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'reg-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'reg-b@example.com'),
  ('00000000-0000-0000-0000-0000000000c3', 'reg-c@example.com'),
  ('00000000-0000-0000-0000-0000000000d4', 'reg-d@example.com'),
  ('00000000-0000-0000-0000-0000000000e5', 'reg-e@example.com');

insert into auth.sessions (id, user_id) values
  ('00000000-0000-0000-0000-000000000501', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-000000000502', '00000000-0000-0000-0000-0000000000a1');

-- JWT of one user in one auth session
create function pg_temp.login(p_user text, p_session text default null) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object(
    'sub', '00000000-0000-0000-0000-0000000000' || p_user,
    'role', 'authenticated',
    'session_id', '00000000-0000-0000-0000-000000000' || p_session))::text, true);
$$;

-- ids are kept aside because RLS hides them from the other account, which would make its calls pass for the wrong reason
create temp table ids (k text primary key, id uuid) on commit drop;
grant select, insert on ids to authenticated;

set local role authenticated;
select pg_temp.login('a1', '501');

-- registration
select is((select type || '/' || is_core::text from public.register_this_device('mobile', '내 폰', 'ios', 'pk-1')), 'mobile/false',
  'a phone registers itself and is not a core');
insert into ids select 'phone', id from public.devices where name = '내 폰';
select is((select id from public.register_this_device('mobile', '내 폰', 'ios', 'pk-2')), (select id from ids where k = 'phone'),
  'the same session gets the same row');
select is((select public_key from public.devices where name = '내 폰'), 'pk-2', 'the key is refreshed');
select is((select count(*)::int from public.devices), 1, 'one row');
select throws_ok($$select public.register_this_device('tv', 'x', 'ios', 'pk')$$, '23514', 'invalid_device_type', 'unknown type');
select throws_ok($$select public.register_this_device(null, 'x', 'ios', 'pk')$$, '23514', 'invalid_device_type', 'missing type');
reset role;
select is((select session_id::text from public.devices where id = (select id from ids where k = 'phone')),
  '00000000-0000-0000-0000-000000000501', 'the session of the JWT is recorded');
select ok((select last_seen_at is not null from public.devices where id = (select id from ids where k = 'phone')), 'last_seen_at is set');
set local role authenticated;

select pg_temp.login('a1', '502');
insert into ids select 'pc', id from public.register_this_device('pc', '내 PC', 'macos', 'pk-pc');

-- core role
select is((select is_core from public.set_core((select id from ids where k = 'pc'), true)), true, 'a PC becomes the core');
select is((select is_core from public.set_core((select id from ids where k = 'pc'), true)), true, 'turning on twice is fine');
select is((select is_core from public.register_this_device('pc', '내 PC', 'macos', 'pk-pc2')), true,
  'registering again does not demote the core');
select throws_ok(format($$select public.set_core(%L, true)$$, (select id from ids where k = 'phone')),
  '23514', 'core_device_must_be_pc', 'a phone cannot be the core');
reset role;
insert into auth.sessions (id, user_id) values ('00000000-0000-0000-0000-000000000503', '00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
select pg_temp.login('a1', '503');
insert into ids select 'pc2', id from public.register_this_device('pc', '둘째 PC', 'windows', 'pk-pc-b');
select throws_ok(format($$select public.set_core(%L, true)$$, (select id from ids where k = 'pc2')),
  '23505', 'core_device_exists', 'one core per account');

-- another account
select pg_temp.login('b2', '601');
select throws_ok(format($$select public.set_core(%L, true)$$, (select id from ids where k = 'pc2')),
  'P0002', 'device_not_found', 'another account cannot promote my device');
select throws_ok(format($$select public.set_core(%L, false)$$, (select id from ids where k = 'pc')),
  'P0002', 'device_not_found', 'another account cannot demote my core');
select throws_ok(format($$select public.sign_out_device(%L)$$, (select id from ids where k = 'phone')),
  'P0002', 'device_not_found', 'another account cannot sign out my device');
-- same session id as a1's phone: the lookup must stay inside the caller's account
select pg_temp.login('b2', '501');
select is((select user_id::text from public.register_this_device('mobile', 'b 폰', 'ios', 'pk-b')),
  '00000000-0000-0000-0000-0000000000b2', 'registration only makes a row of the caller');
reset role;
select is((select count(*)::int from public.devices where user_id = '00000000-0000-0000-0000-0000000000a1'), 3,
  'my rows are not added to');
select is((select public_key || '/' || (revoked_at is null)::text from public.devices where id = (select id from ids where k = 'phone')),
  'pk-2/true', 'my phone is untouched');
select is((select is_core from public.devices where id = (select id from ids where k = 'pc')), true, 'my core is untouched');
select is((select count(*)::int from auth.sessions where user_id = '00000000-0000-0000-0000-0000000000a1'), 3, 'my sessions are untouched');
set local role authenticated;

-- turning the core off
select pg_temp.login('a1', '501');
select is((select is_core from public.set_core((select id from ids where k = 'pc'), false)), false, 'the core is turned off');
select is((select count(*)::int from public.devices where is_core and revoked_at is null), 0, 'no active core is left');
select is((select (revoked_at is null)::text || '/' || public_key from public.devices where id = (select id from ids where k = 'pc')),
  'true/pk-pc2', 'turning off only changes is_core');
select is((select is_core from public.set_core((select id from ids where k = 'pc'), false)), false, 'turning off twice is fine');
select public.set_core((select id from ids where k = 'pc'), true);

-- sign out
update public.devices set push_token = 'tok' where id = (select id from ids where k = 'pc');
select ok((select revoked_at is not null from public.sign_out_device((select id from ids where k = 'pc'))), 'sign_out_device revokes');
reset role;
select is((select (revoked_at is not null)::text || '/' || (push_token is null)::text || '/' || is_core::text
             from public.devices where id = (select id from ids where k = 'pc')), 'true/true/false',
  'the row is revoked, without push token and not a core');
select is((select count(*)::int from auth.sessions where id = '00000000-0000-0000-0000-000000000502'), 0, 'its auth session is deleted');
select is((select count(*)::int from auth.sessions where user_id = '00000000-0000-0000-0000-0000000000a1'), 2, 'the other sessions stay');
set local role authenticated;
select pg_temp.login('a1', '502');
select throws_ok($$select public.register_this_device('pc', '내 PC', 'macos', 'pk-pc2')$$, '42501', 'device_revoked',
  'a signed-out device cannot come back with the same session');
select throws_ok(format($$select public.set_core(%L, true)$$, (select id from ids where k = 'pc')),
  'P0002', 'device_not_found', 'a signed-out device cannot be the core');
select throws_ok(format($$select public.sign_out_device(%L)$$, (select id from ids where k = 'pc')),
  'P0002', 'device_not_found', 'signing out twice is not found');

-- a session shared with another active device survives
reset role;
insert into public.devices (user_id, type, name, session_id) values
  ('00000000-0000-0000-0000-0000000000a1', 'pc', 'shared', '00000000-0000-0000-0000-000000000501');
insert into ids select 'shared', id from public.devices where name = 'shared';
set local role authenticated;
select pg_temp.login('a1', '503');
select public.sign_out_device((select id from ids where k = 'shared'));
reset role;
select is((select count(*)::int from auth.sessions where id = '00000000-0000-0000-0000-000000000501'), 1,
  'a session still used by another active device is kept');

-- missing login / session id
set local role authenticated;
select pg_temp.login('a1');
select throws_ok($$select public.register_this_device('mobile', 'x', 'ios', 'pk')$$, '22023', 'no_session_id', 'a JWT without session_id');
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.register_this_device('mobile', 'x', 'ios', 'pk')$$, '28000', 'not_authenticated', 'register needs a login');
select throws_ok(format($$select public.set_core(%L, true)$$, (select id from ids where k = 'pc2')),
  '28000', 'not_authenticated', 'set_core needs a login');
select throws_ok(format($$select public.sign_out_device(%L)$$, (select id from ids where k = 'pc2')),
  '28000', 'not_authenticated', 'sign_out_device needs a login');

-- device limit
reset role;
insert into public.devices (user_id, type, name)
  select '00000000-0000-0000-0000-0000000000c3', 'mobile', 'c' || n from generate_series(1, 10) n;
insert into ids select 'c1', id from public.devices where name = 'c1';
-- a login made after the sign-out below: c1 has no recorded session, so older logins are refused
insert into auth.sessions (id, user_id, created_at) values
  ('00000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-0000000000c3', now() + interval '1 minute');
set local role authenticated;
select pg_temp.login('c3', '701');
select throws_ok($$select public.register_this_device('mobile', 'c11', 'ios', 'pk')$$, '54000', 'device_limit_reached',
  'the eleventh device is refused');
select public.sign_out_device((select id from ids where k = 'c1'));
select lives_ok($$select public.register_this_device('mobile', 'c11', 'ios', 'pk')$$, 'signing one out frees a slot');

reset role;
insert into public.devices (user_id, type, name, session_id)
  select '00000000-0000-0000-0000-0000000000d4', 'mobile', 'd' || n,
         case when n = 1 then '00000000-0000-0000-0000-000000000801'::uuid end
    from generate_series(1, 12) n;
set local role authenticated;
select pg_temp.login('d4', '801');
select is((select name from public.register_this_device('mobile', 'd', 'ios', 'pk')), 'd1',
  'an account over the limit gets its own row back');
select is((select count(*)::int from public.devices where revoked_at is null), 12, 'the active rows stay at 12');
select pg_temp.login('d4', '802');
select throws_ok($$select public.register_this_device('mobile', 'd13', 'ios', 'pk')$$, '54000', 'device_limit_reached',
  'a new session of that account is refused');

-- old apps keep working
select pg_temp.login('e5', '901');
select lives_ok($$select public.register_device('옛 PC', 'macos', 'pk-old')$$, 'register_device still works');
create temp table old_code on commit drop as select * from public.create_pairing_code();
select matches((select code from old_code), '^[0-9]{6}$', 'create_pairing_code still works');
select lives_ok(format($$select public.claim_pairing_code(%L, '옛 폰', 'mobile', 'ios', 'pk-old-phone')$$, (select code from old_code)),
  'claim_pairing_code still works');

-- grants
reset role;
select ok(not has_function_privilege('anon', 'public.register_this_device(text,text,text,text)', 'execute'), 'anon cannot register');
select ok(not has_function_privilege('anon', 'public.set_core(uuid,boolean)', 'execute'), 'anon cannot set_core');
select ok(not has_function_privilege('anon', 'public.sign_out_device(uuid)', 'execute'), 'anon cannot sign out');
select ok(has_function_privilege('authenticated', 'public.register_this_device(text,text,text,text)', 'execute')
      and has_function_privilege('authenticated', 'public.set_core(uuid,boolean)', 'execute')
      and has_function_privilege('authenticated', 'public.sign_out_device(uuid)', 'execute'), 'authenticated can run all three');

select * from finish();
rollback;
