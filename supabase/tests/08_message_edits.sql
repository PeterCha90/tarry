-- pgTAP: editing a user message stamps edited_at server side; agent updates and direct writes do not.
begin;
select plan(4);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'edit@test.local');
insert into public.messages (id, user_id, role, content) values
  ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000e1', 'user', '원래 문장'),
  ('00000000-0000-0000-0000-00000000e002', '00000000-0000-0000-0000-0000000000e1', 'agent', '');

update public.messages set content = '고친 문장' where id = '00000000-0000-0000-0000-00000000e001';
select isnt((select edited_at from public.messages where id = '00000000-0000-0000-0000-00000000e001'), null, 'content edit stamps edited_at');

update public.messages set edited_at = null where id = '00000000-0000-0000-0000-00000000e001';
select isnt((select edited_at from public.messages where id = '00000000-0000-0000-0000-00000000e001'), null, 'edited_at cannot be cleared');

update public.messages set content = '스트리밍 중' where id = '00000000-0000-0000-0000-00000000e002';
select is((select edited_at from public.messages where id = '00000000-0000-0000-0000-00000000e002'), null, 'agent streaming updates are not edits');

update public.messages set edited_at = now() where id = '00000000-0000-0000-0000-00000000e002';
select is((select edited_at from public.messages where id = '00000000-0000-0000-0000-00000000e002'), null, 'edited_at cannot be set directly');

select * from finish();
rollback;
