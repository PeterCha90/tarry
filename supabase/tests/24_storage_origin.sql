begin;
select plan(11);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'so-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'so-b@example.com');

select has_column('public', 'storage_files', 'origin_transfer_id', 'storage_files has origin_transfer_id');
select col_type_is('public', 'storage_files', 'origin_transfer_id', 'uuid', 'it is a uuid');
select col_is_null('public', 'storage_files', 'origin_transfer_id', 'it is nullable, so released apps can insert without it');

-- as user A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

insert into public.storage_files (id, user_id, transfer_id, origin_transfer_id, file_name)
  values ('00000000-0000-0000-0000-00000000f201', '00000000-0000-0000-0000-0000000000a1',
          '00000000-0000-0000-0000-00000000aa01', '00000000-0000-0000-0000-00000000aa01', 'a.pdf');
select is((select origin_transfer_id from public.storage_files where id = '00000000-0000-0000-0000-00000000f201'),
  '00000000-0000-0000-0000-00000000aa01'::uuid, 'owner can insert a row with it and read it back');
insert into public.storage_files (id, user_id, transfer_id, file_name)
  values ('00000000-0000-0000-0000-00000000f202', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000aa02', 'b.txt');
select is((select count(*)::int from public.storage_files where id = '00000000-0000-0000-0000-00000000f202' and origin_transfer_id is null), 1,
  'owner can insert a row without it');
select lives_ok(
  $$insert into public.storage_files (user_id, transfer_id, file_name)
    values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000aa03', 'c.txt')$$,
  'a second row without it is accepted too');
select throws_ok(
  $$insert into public.storage_files (user_id, transfer_id, origin_transfer_id, file_name)
    values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000aa04', '00000000-0000-0000-0000-00000000aa01', 'dup.pdf')$$,
  '23505', null, 'one row per original, even after transfer_id moved on');

-- as user B
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);

select is((select count(*)::int from public.storage_files where origin_transfer_id = '00000000-0000-0000-0000-00000000aa01'), 0,
  'B cannot read A row by its origin');
select lives_ok(
  $$insert into public.storage_files (user_id, transfer_id, origin_transfer_id, file_name)
    values ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000aa05', '00000000-0000-0000-0000-00000000aa01', 'mine.pdf')$$,
  'another user can use the same origin');
update public.storage_files set origin_transfer_id = '00000000-0000-0000-0000-00000000bb01' where id = '00000000-0000-0000-0000-00000000f201';

-- back to A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select origin_transfer_id from public.storage_files where id = '00000000-0000-0000-0000-00000000f201'),
  '00000000-0000-0000-0000-00000000aa01'::uuid, 'B update touched nothing');

reset role;
select has_index('public', 'storage_files', 'storage_files_user_origin_transfer_idx', 'lookup by origin is indexed');

select * from finish();
rollback;
