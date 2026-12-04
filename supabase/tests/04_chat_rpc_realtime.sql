begin;
select plan(10);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

insert into public.conversations (id, user_id) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-0000000000a1');
insert into public.messages (id, user_id, conversation_id, role, content, created_at) values
  ('00000000-0000-0000-0000-000000000f01', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000e001', 'user', 'm1', '2026-01-01 00:00:00+00'),
  ('00000000-0000-0000-0000-000000000f02', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000e001', 'agent', 'm2', '2026-01-02 00:00:00+00'),
  ('00000000-0000-0000-0000-000000000f03', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000e002', 'user', 'm3', '2026-01-03 00:00:00+00'),
  ('00000000-0000-0000-0000-000000000f04', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000e002', 'user', 'm4', '2026-01-10 00:00:00+00');
insert into public.agent_jobs (user_id, message_id, conversation_id, kind) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000f01', '00000000-0000-0000-0000-00000000e001', 'chat');

select is(public.delete_messages_between('2026-01-02 00:00:00+00', '2026-01-05 00:00:00+00'), 2, 'delete_messages_between deletes the range');
select is((select count(*)::int from public.messages), 2, 'two messages remain');
select public.delete_conversation('00000000-0000-0000-0000-00000000e001');
select is((select count(*)::int from public.agent_jobs), 0, 'delete_conversation cascades jobs');
select is((select count(*)::int from public.conversations), 1, 'conversation deleted');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select throws_ok($$select public.delete_conversation('00000000-0000-0000-0000-00000000e002')$$, 'P0002', 'conversation_not_found', 'cannot delete other user conversation');

-- realtime private broadcast: only topic user:{uid}
reset role;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select set_config('realtime.topic', 'user:00000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;
select lives_ok($$insert into realtime.messages (topic, extension, payload, event, private) values ('user:00000000-0000-0000-0000-0000000000a1', 'broadcast', '{}'::jsonb, 'agui', true)$$,
  'owner can send on own topic');

reset role;
select set_config('realtime.topic', 'user:00000000-0000-0000-0000-0000000000b2', true);
set local role authenticated;
select throws_ok($$insert into realtime.messages (topic, extension, payload, event, private) values ('user:00000000-0000-0000-0000-0000000000b2', 'broadcast', '{}'::jsonb, 'agui', true)$$,
  '42501', null, 'cannot send on another user topic');
select is((select count(*)::int from realtime.messages where topic = 'user:00000000-0000-0000-0000-0000000000b2'), 0, 'cannot receive from another user topic');

reset role;
select set_config('realtime.topic', 'user:00000000-0000-0000-0000-0000000000a1', true);
set local role authenticated;
select is((select count(*)::int from realtime.messages where topic = 'user:00000000-0000-0000-0000-0000000000a1'), 1, 'owner can receive on own topic');

reset role;
select set_config('realtime.topic', 'room:public', true);
set local role authenticated;
select throws_ok($$insert into realtime.messages (topic, extension, payload, event, private) values ('room:public', 'broadcast', '{}'::jsonb, 'x', true)$$,
  '42501', null, 'cannot send on arbitrary topic');

select * from finish();
rollback;
