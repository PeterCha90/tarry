begin;
select plan(5);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'ret-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'ret-b@example.com');

-- t1: a storage file (of another account, the check is account-wide), t2: a note attachment, t3: unknown,
-- t4: a storage row that was deleted
insert into public.storage_files (user_id, transfer_id, file_name) values
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000aa01', 'kept.pdf'),
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000aa04', 'gone.pdf');
delete from public.storage_files where transfer_id = '00000000-0000-0000-0000-00000000aa04';

insert into public.conversations (id, user_id) values
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000a1');
insert into public.messages (user_id, conversation_id, role, attachment_transfer_ids) values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000c001', 'user',
   array['00000000-0000-0000-0000-00000000aa09', '00000000-0000-0000-0000-00000000aa02']::uuid[]);

select results_eq(
  $$select u::text from public.unreferenced_transfers(array[
      '00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-00000000aa02',
      '00000000-0000-0000-0000-00000000aa03', '00000000-0000-0000-0000-00000000aa04']::uuid[]) u order by 1$$,
  array['00000000-0000-0000-0000-00000000aa03', '00000000-0000-0000-0000-00000000aa04'],
  'only ids that nothing points to come back');
select is((select count(*)::int from public.unreferenced_transfers('{}')), 0, 'an empty array gives no rows');
select ok(not has_function_privilege('authenticated', 'public.unreferenced_transfers(uuid[])', 'execute'), 'authenticated cannot run it');
select ok(not has_function_privilege('anon', 'public.unreferenced_transfers(uuid[])', 'execute'), 'anon cannot run it');
select ok(has_function_privilege('service_role', 'public.unreferenced_transfers(uuid[])', 'execute'), 'service_role can run it');

select * from finish();
rollback;
