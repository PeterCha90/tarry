begin;
select plan(14);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

-- core device uniqueness
select is((select is_core from public.register_device('내 PC', 'macos', 'pubkey-1')), true, 'register_device creates core');
select throws_ok($$select public.register_device('두번째 PC', 'windows', 'pubkey-2')$$, '23505', 'core_device_exists', 'second core rejected');
select throws_ok($$insert into public.devices (user_id, type, name, is_core) values ('00000000-0000-0000-0000-0000000000a1', 'pc', 'x', true)$$,
  '42501', null, 'clients cannot insert devices directly');

reset role;
select throws_ok($$insert into public.devices (user_id, type, name, is_core) values ('00000000-0000-0000-0000-0000000000a1', 'pc', 'x', true)$$,
  '23505', null, 'partial unique index blocks a second active core');
select lives_ok($$insert into public.devices (user_id, type, name, is_core, revoked_at) values ('00000000-0000-0000-0000-0000000000a1', 'pc', 'old', false, now())$$,
  'revoked / non-core devices are unlimited');
select lives_ok($$insert into public.devices (user_id, type, name, is_core) values ('00000000-0000-0000-0000-0000000000b2', 'pc', 'b core', true)$$,
  'another user may have their own core');

-- is_active_device + heartbeat + revoke
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;
select is(public.is_active_device((select id from public.devices where name = '내 PC')), true, 'core is active');
select is(public.is_active_device((select id from public.devices where name = 'old')), false, 'revoked device not active');
select is(public.is_active_device((select id from public.devices where name = 'b core')), false, 'other user device not active');
select ok(public.heartbeat((select id from public.devices where name = '내 PC')) is not null, 'heartbeat ok');
select throws_ok($$select public.heartbeat((select id from public.devices where name = 'old'))$$, '42501', 'device_not_active', 'heartbeat rejected for revoked');

-- reminders cap
insert into public.todos (id, user_id, title) values ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000a1', 't');
insert into public.reminders (user_id, target_type, target_id, offset_min)
  select '00000000-0000-0000-0000-0000000000a1', 'todo', '00000000-0000-0000-0000-00000000d001', n * 10 from generate_series(1, 5) n;
select is((select count(*)::int from public.reminders), 5, '5 reminders allowed');
select throws_ok($$insert into public.reminders (user_id, target_type, target_id, offset_min) values ('00000000-0000-0000-0000-0000000000a1', 'todo', '00000000-0000-0000-0000-00000000d001', 999)$$,
  '23514', null, '6th reminder rejected');
delete from public.todos where id = '00000000-0000-0000-0000-00000000d001';
select is((select count(*)::int from public.reminders), 0, 'reminders removed with their todo');

select * from finish();
rollback;
