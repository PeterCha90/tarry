begin;
select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

insert into public.conversations (id, user_id) values ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000a1');
select is((select kind from public.conversations where id = '00000000-0000-0000-0000-00000000e001'), 'chat', 'kind defaults to chat');

select lives_ok($$insert into public.conversations (id, user_id, kind, title) values ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-0000000000a1', 'notes', '메모장')$$, 'user can create the notes conversation');
select throws_ok($$insert into public.conversations (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1', 'notes')$$, '23505', null, 'second notes conversation for the same user is rejected');
select lives_ok($$insert into public.conversations (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1', 'notes') on conflict (user_id) where kind = 'notes' do nothing$$, 'get-or-create can use ON CONFLICT DO NOTHING');
select is((select count(*)::int from public.conversations where kind = 'notes'), 1, 'still exactly one notes conversation');
select lives_ok($$insert into public.conversations (user_id) values ('00000000-0000-0000-0000-0000000000a1')$$, 'any number of chat conversations is fine');
select throws_ok($$insert into public.conversations (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1', 'other')$$, '23514', null, 'unknown kind is rejected');
select throws_ok($$update public.conversations set kind = 'notes' where id = '00000000-0000-0000-0000-00000000e001'$$, '23514', null, 'kind cannot be changed');
select throws_ok($$select public.delete_conversation('00000000-0000-0000-0000-00000000e002')$$, '42501', 'notes_conversation_not_deletable', 'notes conversation cannot be deleted via the RPC');

-- another user has their own notes conversation (index is per user) and cannot see ours
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select lives_ok($$insert into public.conversations (user_id, kind) values ('00000000-0000-0000-0000-0000000000b2', 'notes')$$, 'other user has an independent notes conversation');
select is((select count(*)::int from public.conversations where kind = 'notes'), 1, 'RLS: only own notes conversation is visible');

select * from finish();
rollback;
