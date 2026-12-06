-- pgTAP for migration 20261205000007_edge_functions.sql
-- Run: copy to supabase/tests/ and `supabase test db`, or `psql` it after applying migrations (see ../README.md).
begin;
select plan(35);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com');

-- ---------------------------------------------------------------------------
-- subscription_state + AI gating
-- ---------------------------------------------------------------------------
select is((select status from public.subscription_state('00000000-0000-0000-0000-0000000000a1')), 'none', 'no row => none');
select is((select entitled from public.subscription_state('00000000-0000-0000-0000-0000000000a1')), true, 'none is entitled');

insert into public.subscriptions (user_id, plan, status, expires_at)
values ('00000000-0000-0000-0000-0000000000a1', 'pro', 'active', now() + interval '10 days');
select is((select status from public.subscription_state('00000000-0000-0000-0000-0000000000a1')), 'active', 'active stays active');

update public.subscriptions set expires_at = now() - interval '1 minute' where user_id = '00000000-0000-0000-0000-0000000000a1';
select is((select status from public.subscription_state('00000000-0000-0000-0000-0000000000a1')), 'expired', 'past expires_at => expired');
select is((select entitled from public.subscription_state('00000000-0000-0000-0000-0000000000a1')), false, 'expired not entitled');

select throws_ok(
  $$insert into public.agent_jobs (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1', 'chat')$$,
  'P0001', 'subscription_expired', 'expired subscription blocks chat jobs');
select lives_ok(
  $$insert into public.agent_jobs (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1', 'memory_list')$$,
  'memory listing still allowed when expired');
select lives_ok(
  $$insert into public.agent_jobs (user_id, kind) values ('00000000-0000-0000-0000-0000000000b2', 'chat')$$,
  'other user without a subscription row is not blocked');

-- ---------------------------------------------------------------------------
-- reminders: defaults, NOTI-9 skip, merge, reschedule
-- ---------------------------------------------------------------------------
insert into public.todos (id, user_id, title, due_at) values
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000b2', 'far', now() + interval '5 hours'),
  ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-0000000000b2', 'near', now() + interval '1 hour'),
  ('00000000-0000-0000-0000-00000000d003', '00000000-0000-0000-0000-0000000000b2', 'nodue', null);

select is((select count(*)::int from public.reminders where target_id = '00000000-0000-0000-0000-00000000d001'), 1,
  'default reminder created for a todo due in 5h');
select is((select is_default from public.reminders where target_id = '00000000-0000-0000-0000-00000000d001'), true, 'marked is_default');
select is((select n.fire_at = t.due_at - interval '2 hours' and not n.skipped
             from public.notifications n join public.reminders r on r.id = n.reminder_id
             join public.todos t on t.id = r.target_id where t.id = '00000000-0000-0000-0000-00000000d001'),
  true, 'notification fires 2h before due');
select is((select count(*)::int from public.reminders where target_id = '00000000-0000-0000-0000-00000000d002'), 0,
  'default 2h reminder is omitted when due in 1h (NOTI-9)');
select is((select count(*)::int from public.reminders where target_id = '00000000-0000-0000-0000-00000000d003'), 0, 'no due date => no reminder');

-- user adds 30 min before for the near todo: scheduled; 90 min before: skipped
insert into public.reminders (user_id, target_type, target_id, offset_min)
values ('00000000-0000-0000-0000-0000000000b2', 'todo', '00000000-0000-0000-0000-00000000d002', 30),
       ('00000000-0000-0000-0000-0000000000b2', 'todo', '00000000-0000-0000-0000-00000000d002', 90);
select is((select skipped from public.notifications n join public.reminders r on r.id = n.reminder_id
            where r.target_id = '00000000-0000-0000-0000-00000000d002' and r.offset_min = 30), false, '30 min reminder scheduled');
select is((select skipped from public.notifications n join public.reminders r on r.id = n.reminder_id
            where r.target_id = '00000000-0000-0000-0000-00000000d002' and r.offset_min = 90), true, '90 min reminder skipped (already past)');

-- user adds the same offset as the default: merged, not duplicated or rejected
insert into public.reminders (user_id, target_type, target_id, offset_min)
values ('00000000-0000-0000-0000-0000000000b2', 'todo', '00000000-0000-0000-0000-00000000d001', 120);
select is((select count(*)::int from public.reminders where target_id = '00000000-0000-0000-0000-00000000d001'), 1, 'same offset merged');
select is((select is_default from public.reminders where target_id = '00000000-0000-0000-0000-00000000d001'), false, 'merged row now user-owned');

-- cap: 4 more offsets fill 5; a 6th replaces nothing (no defaults left) and is rejected by the cap trigger
insert into public.reminders (user_id, target_type, target_id, offset_min)
select '00000000-0000-0000-0000-0000000000b2', 'todo', '00000000-0000-0000-0000-00000000d001', o from unnest(array[10, 20, 30, 40]) o;
select throws_ok(
  $$insert into public.reminders (user_id, target_type, target_id, offset_min) values ('00000000-0000-0000-0000-0000000000b2', 'todo', '00000000-0000-0000-0000-00000000d001', 50)$$,
  '23514', null, '6th reminder rejected');

-- reschedule when due moves
update public.todos set due_at = now() + interval '8 hours' where id = '00000000-0000-0000-0000-00000000d001';
select is((select count(*)::int from public.notifications n join public.reminders r on r.id = n.reminder_id
            where r.target_id = '00000000-0000-0000-0000-00000000d001' and not n.skipped), 5, 'notifications rescheduled, none duplicated');
select is((select min(n.fire_at) = max(t.due_at) - interval '120 minutes' from public.notifications n
            join public.reminders r on r.id = n.reminder_id join public.todos t on t.id = r.target_id
           where t.id = '00000000-0000-0000-0000-00000000d001'), true, 'earliest fire time follows the new due date');

-- done => nothing left to send; undone => back
update public.todos set done = true where id = '00000000-0000-0000-0000-00000000d001';
select is((select count(*)::int from public.notifications n join public.reminders r on r.id = n.reminder_id
            where r.target_id = '00000000-0000-0000-0000-00000000d001'), 0, 'done todo has no pending notifications');
update public.todos set done = false where id = '00000000-0000-0000-0000-00000000d001';
select is((select count(*)::int from public.notifications n join public.reminders r on r.id = n.reminder_id
            where r.target_id = '00000000-0000-0000-0000-00000000d001'), 5, 'undone todo is scheduled again');

-- due date added later => defaults applied
update public.todos set due_at = now() + interval '6 hours' where id = '00000000-0000-0000-0000-00000000d003';
select is((select count(*)::int from public.reminders where target_id = '00000000-0000-0000-0000-00000000d003'), 1, 'defaults applied when a due date appears');

-- deleting the todo removes reminders and notifications
delete from public.todos where id = '00000000-0000-0000-0000-00000000d001';
select is((select count(*)::int from public.notifications n join public.reminders r on r.id = n.reminder_id
            where r.target_id = '00000000-0000-0000-0000-00000000d001'), 0, 'cleanup on delete');

-- ---------------------------------------------------------------------------
-- claim_due_notifications
-- ---------------------------------------------------------------------------
insert into public.todos (id, user_id, title, due_at) values
  ('00000000-0000-0000-0000-00000000d010', '00000000-0000-0000-0000-0000000000b2', 'claim me', now() + interval '5 hours 30 seconds');
insert into public.reminders (user_id, target_type, target_id, offset_min)
values ('00000000-0000-0000-0000-0000000000b2', 'todo', '00000000-0000-0000-0000-00000000d010', 300);
select is((select count(*)::int from public.claim_due_notifications() where target_id = '00000000-0000-0000-0000-00000000d010'), 1,
  'notification due within a minute is claimed');
select is((select count(*)::int from public.claim_due_notifications() where target_id = '00000000-0000-0000-0000-00000000d010'), 0,
  'claiming is idempotent');
select isnt((select n.sent_at from public.notifications n join public.reminders r on r.id = n.reminder_id
              where r.target_id = '00000000-0000-0000-0000-00000000d010' and r.offset_min = 300), null, 'sent_at stamped');

update public.notifications set fire_at = now() - interval '30 minutes', sent_at = null
 where reminder_id = (select id from public.reminders where target_id = '00000000-0000-0000-0000-00000000d010' and offset_min = 300);
select is((select count(*)::int from public.claim_due_notifications()), 0, 'stale notification is not delivered');
select is((select skipped from public.notifications where fire_at < now() - interval '20 minutes' limit 1), true, 'stale notification marked skipped');

-- ---------------------------------------------------------------------------
-- device session binding + revocation
-- ---------------------------------------------------------------------------
insert into public.devices (id, user_id, type, name, is_core) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000a1', 'pc', 'core', true);
insert into auth.sessions (id, user_id) values
  ('00000000-0000-0000-0000-0000000005e1', '00000000-0000-0000-0000-0000000000a1');

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","session_id":"00000000-0000-0000-0000-0000000005e1"}', true);
set local role authenticated;
select lives_ok($$select public.bind_device_session('00000000-0000-0000-0000-00000000e001')$$, 'bind_device_session works for own device');
select throws_ok($$update public.devices set session_id = gen_random_uuid()$$, '42501', null, 'clients cannot write session_id directly');
reset role;
select is((select session_id::text from public.devices where id = '00000000-0000-0000-0000-00000000e001'),
  '00000000-0000-0000-0000-0000000005e1', 'session id stored');

select is(public.revoke_device_session('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000005e1'), false,
  'session kept while an active device is still bound to it');
update public.devices set revoked_at = now(), is_core = false where id = '00000000-0000-0000-0000-00000000e001';
select is(public.revoke_device_session('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000005e1'), true,
  'session deleted once the device is revoked');
select is((select count(*)::int from auth.sessions where id = '00000000-0000-0000-0000-0000000005e1'), 0, 'auth.sessions row is gone');

select * from finish();
rollback;
