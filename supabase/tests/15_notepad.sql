begin;
select plan(13);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'np-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'np-b@example.com');

-- as user A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$insert into public.notepad_notes (id, user_id, content) values ('00000000-0000-0000-0000-00000000c101', '00000000-0000-0000-0000-0000000000a1', '# 제목')$$,
  'owner can create a note');
select lives_ok(
  $$insert into public.notepad_notes (id, user_id) values ('00000000-0000-0000-0000-00000000c102', '00000000-0000-0000-0000-0000000000a1')$$,
  'a note can start empty');
select is((select content from public.notepad_notes where id = '00000000-0000-0000-0000-00000000c102'), '', 'content defaults to empty');
select is((select count(*)::int from public.notepad_notes), 2, 'owner can read own notes');

-- head follows content and is cut at 240 characters
select is((select head from public.notepad_notes where id = '00000000-0000-0000-0000-00000000c101'), '# 제목', 'head mirrors short content');
update public.notepad_notes set content = repeat('가', 300) where id = '00000000-0000-0000-0000-00000000c101';
select is((select char_length(head) from public.notepad_notes where id = '00000000-0000-0000-0000-00000000c101'), 240, 'head is the first 240 characters');

-- updated_at moves on update (back-date it first so the test does not depend on clock resolution)
reset role;
update public.notepad_notes set updated_at = now() - interval '1 hour' where id = '00000000-0000-0000-0000-00000000c101';
set local role authenticated;
update public.notepad_notes set content = 'again' where id = '00000000-0000-0000-0000-00000000c101';
select ok((select updated_at > now() - interval '1 minute' from public.notepad_notes where id = '00000000-0000-0000-0000-00000000c101'),
  'updated_at is stamped on update');

-- the length check
select lives_ok(
  $$update public.notepad_notes set content = repeat('x', 200000) where id = '00000000-0000-0000-0000-00000000c102'$$,
  'a note of exactly 200000 characters is fine');
select throws_ok(
  $$update public.notepad_notes set content = repeat('x', 200001) where id = '00000000-0000-0000-0000-00000000c102'$$,
  '23514', null, 'a note over 200000 characters is refused');

-- as user B
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);

select is((select count(*)::int from public.notepad_notes), 0, 'B cannot see A notes');
select throws_ok(
  $$insert into public.notepad_notes (user_id, content) values ('00000000-0000-0000-0000-0000000000a1', 'x')$$,
  '42501', null, 'B cannot insert a note as A');
update public.notepad_notes set content = 'hacked' where id = '00000000-0000-0000-0000-00000000c101';
delete from public.notepad_notes where id = '00000000-0000-0000-0000-00000000c101';

-- back to A: nothing was touched, then the owner can delete
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select is((select content from public.notepad_notes where id = '00000000-0000-0000-0000-00000000c101'), 'again', 'A note untouched by B update and delete');
delete from public.notepad_notes where id in ('00000000-0000-0000-0000-00000000c101', '00000000-0000-0000-0000-00000000c102');
select is((select count(*)::int from public.notepad_notes), 0, 'owner can delete own notes');

select * from finish();
rollback;
