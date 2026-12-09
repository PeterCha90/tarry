begin;
select plan(27);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'st-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'st-b@example.com');

-- as user A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$insert into public.storage_folders (id, user_id, name) values ('00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-0000000000a1', '문서')$$,
  'owner can create a folder');
select lives_ok(
  $$insert into public.storage_files (id, user_id, folder_id, transfer_id, file_name, mime_type, size)
    values ('00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000f101',
            '00000000-0000-0000-0000-00000000aa01', 'a.pdf', 'application/pdf', 1234)$$,
  'owner can create a file in the folder');
select lives_ok(
  $$insert into public.storage_files (id, user_id, transfer_id, file_name)
    values ('00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000aa02', 'top.txt')$$,
  'a file can sit at the top level, with size defaulting to 0');
select is((select size from public.storage_files where id = '00000000-0000-0000-0000-00000000f202'), 0::bigint, 'size defaults to 0');

select throws_ok(
  $$insert into public.storage_folders (user_id, name) values ('00000000-0000-0000-0000-0000000000a1', '문서')$$,
  '23505', null, 'duplicate folder name is rejected');
select lives_ok(
  $$insert into public.storage_folders (user_id, name) values ('00000000-0000-0000-0000-0000000000a1', 'Docs')$$,
  'a new name is fine');
select throws_ok(
  $$insert into public.storage_folders (user_id, name) values ('00000000-0000-0000-0000-0000000000a1', 'DOCS')$$,
  '23505', null, 'folder names are unique case-insensitively');
select throws_ok(
  $$insert into public.storage_folders (user_id, name) values ('00000000-0000-0000-0000-0000000000a1', '   ')$$,
  '23514', null, 'a blank folder name is refused');
select throws_ok(
  $$insert into public.storage_folders (user_id, name) values ('00000000-0000-0000-0000-0000000000a1', repeat('x', 61))$$,
  '23514', null, 'a folder name over 60 characters is refused');
select throws_ok(
  $$insert into public.storage_files (user_id, transfer_id, file_name) values ('00000000-0000-0000-0000-0000000000a1', gen_random_uuid(), repeat('x', 256))$$,
  '23514', null, 'a file name over 255 characters is refused');
select throws_ok(
  $$insert into public.storage_files (user_id, transfer_id, file_name) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000aa01', 'dup.pdf')$$,
  '23505', null, 'the same transfer cannot be added twice');

-- nesting: depth 1 (f101) > 2 > 3 ok, 4 refused
select lives_ok(
  $$insert into public.storage_folders (id, user_id, parent_id, name) values ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000f101', '하위')$$,
  'a subfolder (depth 2) can be created');
select lives_ok(
  $$insert into public.storage_folders (id, user_id, parent_id, name) values ('00000000-0000-0000-0000-00000000f103', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000f102', '손자')$$,
  'a sub-subfolder (depth 3) can be created');
select throws_ok(
  $$insert into public.storage_folders (user_id, parent_id, name) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000f103', '넷째')$$,
  '23514', 'storage_folder_too_deep', 'depth 4 is refused');
select lives_ok(
  $$insert into public.storage_folders (user_id, parent_id, name) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000f101', 'Docs')$$,
  'the same name is allowed under a different parent');
select throws_ok(
  $$insert into public.storage_folders (user_id, parent_id, name) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000f101', 'docs')$$,
  '23505', null, 'the same name under the same parent is refused');
select throws_ok(
  $$update public.storage_folders set parent_id = null where id = '00000000-0000-0000-0000-00000000f102'$$,
  '23514', 'storage_folder_parent_immutable', 'parent_id cannot change');
insert into public.storage_files (id, user_id, folder_id, transfer_id, file_name)
  values ('00000000-0000-0000-0000-00000000f203', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000f103', '00000000-0000-0000-0000-00000000aa03', 'deep.txt');

-- as user B
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);

select is((select count(*)::int from public.storage_folders), 0, 'B cannot see A folders');
select is((select count(*)::int from public.storage_files), 0, 'B cannot see A files');
select throws_ok(
  $$insert into public.storage_files (user_id, folder_id, transfer_id, file_name)
    values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000f101', gen_random_uuid(), 'x.txt')$$,
  '42501', null, 'B cannot put a file into A folder');
select throws_ok(
  $$insert into public.storage_files (user_id, transfer_id, file_name) values ('00000000-0000-0000-0000-0000000000a1', gen_random_uuid(), 'x.txt')$$,
  '42501', null, 'B cannot insert a file as A');
select throws_ok(
  $$insert into public.storage_folders (user_id, parent_id, name) values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000f101', 'x')$$,
  '42501', null, 'B cannot create a folder under A folder');
update public.storage_files set file_name = 'hacked' where id = '00000000-0000-0000-0000-00000000f201';
delete from public.storage_folders where id = '00000000-0000-0000-0000-00000000f101';

-- back to A: nothing was touched, then deleting a folder keeps its files
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select file_name from public.storage_files where id = '00000000-0000-0000-0000-00000000f201'), 'a.pdf', 'A file untouched by B update');
select is((select count(*)::int from public.storage_folders where id = '00000000-0000-0000-0000-00000000f101'), 1, 'A folder untouched by B delete');
delete from public.storage_folders where id = '00000000-0000-0000-0000-00000000f101';
select is((select folder_id from public.storage_files where id = '00000000-0000-0000-0000-00000000f201'), null,
  'deleting a folder moves its files to the top level');
select is((select count(*)::int from public.storage_folders where id in ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-00000000f103')), 0,
  'deleting a folder deletes its subfolders');
select is((select count(*)::int from public.storage_files where id = '00000000-0000-0000-0000-00000000f203' and folder_id is null), 1,
  'files in the deleted subtree move to the top level');

select * from finish();
rollback;
