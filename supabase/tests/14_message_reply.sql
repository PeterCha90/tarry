-- pgTAP: a message can reference another message, and deleting the original keeps the reply.
begin;
select plan(3);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'reply@test.local');
insert into public.messages (id, user_id, role, content) values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000f1', 'agent', '원본 말풍선');
insert into public.messages (id, user_id, role, content, reply_to_id) values
  ('00000000-0000-0000-0000-00000000f002', '00000000-0000-0000-0000-0000000000f1', 'user', '이 부분이요', '00000000-0000-0000-0000-00000000f001');

select is((select reply_to_id from public.messages where id = '00000000-0000-0000-0000-00000000f002'),
  '00000000-0000-0000-0000-00000000f001'::uuid, 'reply keeps its reference');
select is((select reply_to_id from public.messages where id = '00000000-0000-0000-0000-00000000f001'), null, 'normal messages have no reference');

delete from public.messages where id = '00000000-0000-0000-0000-00000000f001';
select is((select count(*)::int from public.messages where id = '00000000-0000-0000-0000-00000000f002' and reply_to_id is null), 1,
  'deleting the original keeps the reply and clears the reference');

select * from finish();
rollback;
