begin;
select plan(4);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d1', 'delete-me@example.com');
insert into public.todos (id, user_id, title, due_at) values
  ('00000000-0000-0000-0000-00000000d101', '00000000-0000-0000-0000-0000000000d1', 'todo', now() + interval '1 day');
insert into public.calendar_events (id, user_id, title, start_at, end_at) values
  ('00000000-0000-0000-0000-00000000d102', '00000000-0000-0000-0000-0000000000d1', 'event', now() + interval '1 day', now() + interval '25 hours');
insert into public.reminders (user_id, target_type, target_id, offset_min) values
  ('00000000-0000-0000-0000-0000000000d1', 'todo', '00000000-0000-0000-0000-00000000d101', 60),
  ('00000000-0000-0000-0000-0000000000d1', 'event', '00000000-0000-0000-0000-00000000d102', 60);
insert into public.bookmarks (user_id, url) values ('00000000-0000-0000-0000-0000000000d1', 'https://a.example');
insert into public.conversations (id, user_id) values ('00000000-0000-0000-0000-00000000d103', '00000000-0000-0000-0000-0000000000d1');
insert into public.messages (user_id, conversation_id, role, content) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000d103', 'user', 'hi');

-- The auth service deletes users as supabase_auth_admin (admin API, `delete-account` edge function). That role has
-- no rights on public.reminders, so the cascade only works when the reminder cleanup trigger runs as its owner.
-- (The test role cannot switch to supabase_auth_admin, so the property is asserted directly.)
select is((select prosecdef from pg_proc where oid = 'public.delete_target_reminders()'::regprocedure), true,
  'delete_target_reminders runs as its owner');
select lives_ok($$delete from auth.users where id = '00000000-0000-0000-0000-0000000000d1'$$,
  'a user who has todos, events and reminders can be deleted');

select is((select count(*)::int from public.todos where user_id = '00000000-0000-0000-0000-0000000000d1'), 0, 'todos are gone');
select is((select count(*)::int from public.reminders where user_id = '00000000-0000-0000-0000-0000000000d1'), 0, 'reminders are gone');

select * from finish();
rollback;
