begin;
select plan(22);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com');

-- signup trigger bootstrap
-- count only the two test users: a shared local database also holds dev / e2e accounts
select is((select count(*)::int from public.profiles
           where id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b2')),
          2, 'profiles created on signup');
select is((select offsets_min from public.reminder_defaults where user_id = '00000000-0000-0000-0000-0000000000a1'),
          array[120], 'default reminder_defaults is [120]');
select is((select name || '/' || preset_id from public.agent_profiles where user_id = '00000000-0000-0000-0000-0000000000a1'),
          '태리/dog-01', 'default agent profile');

-- service-role style seed data for user A
insert into public.todo_categories (id, user_id, name) values ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000a1', '업무');
insert into public.todos (id, user_id, category_id, title) values ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000c001', 'secret todo');
insert into public.bookmarks (user_id, url) values ('00000000-0000-0000-0000-0000000000a1', 'https://a.example');
insert into public.conversations (id, user_id) values ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000a1');
insert into public.messages (user_id, conversation_id, role, content) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000e001', 'user', 'hi');
insert into public.google_accounts (user_id, refresh_token) values ('00000000-0000-0000-0000-0000000000a1', 'enc-token');
insert into public.subscriptions (user_id, plan, status) values ('00000000-0000-0000-0000-0000000000a1', 'pro', 'active');

-- act as user B
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
set local role authenticated;

select is((select count(*)::int from public.todos), 0, 'B cannot see A todos');
select is((select count(*)::int from public.bookmarks), 0, 'B cannot see A bookmarks');
select is((select count(*)::int from public.messages), 0, 'B cannot see A messages');
select is((select count(*)::int from public.conversations), 0, 'B cannot see A conversations');
select is((select count(*)::int from public.profiles), 1, 'B sees only own profile');
select is((select count(*)::int from public.subscriptions), 0, 'B cannot see A subscription');

select throws_ok($$insert into public.todos (user_id, title) values ('00000000-0000-0000-0000-0000000000a1', 'x')$$,
  '42501', null, 'B cannot insert a todo as A');
select throws_ok($$insert into public.todos (user_id, title, category_id) values ('00000000-0000-0000-0000-0000000000b2', 'x', '00000000-0000-0000-0000-00000000c001')$$,
  '42501', null, 'B cannot attach a todo to A category');
select lives_ok($$insert into public.todos (user_id, title) values ('00000000-0000-0000-0000-0000000000b2', 'mine')$$, 'B can insert own todo');
update public.todos set title = 'hacked' where id = '00000000-0000-0000-0000-00000000d001';
select is((select count(*)::int from public.todos where title = 'hacked'), 0, 'A todo untouched by B update');

-- sensitive tables are not client-writable
select throws_ok($$insert into public.subscriptions (user_id, plan, status) values ('00000000-0000-0000-0000-0000000000b2', 'pro', 'active')$$,
  '42501', null, 'subscriptions not client-writable');
select throws_ok($$insert into public.notifications (user_id, reminder_id, fire_at) values ('00000000-0000-0000-0000-0000000000b2', gen_random_uuid(), now())$$,
  '42501', null, 'notifications not client-writable');
select throws_ok($$insert into public.memory_backups (user_id, r2_key, size) values ('00000000-0000-0000-0000-0000000000b2', 'k', 1)$$,
  '42501', null, 'memory_backups not client-writable');
select throws_ok($$insert into public.pairing_codes (code, user_id, core_device_id) values ('123456', '00000000-0000-0000-0000-0000000000b2', gen_random_uuid())$$,
  '42501', null, 'pairing_codes not client-writable');
select throws_ok($$update public.profiles set email = 'x@y.z'$$, '42501', null, 'profiles.email not client-writable');
select throws_ok($$select refresh_token from public.google_accounts$$, '42501', null, 'google_accounts.refresh_token not readable');
select is((select count(*)::int from public.google_accounts_public), 0, 'B sees no google account via view');

-- A sees own data and no token
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select count(*)::int from public.google_accounts_public), 1, 'A sees own google account via view');
select is((select count(*)::int from public.todos), 1, 'A sees only own todo');

select * from finish();
rollback;
