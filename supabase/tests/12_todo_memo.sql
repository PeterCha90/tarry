begin;
select plan(4);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'memo-a@example.com');

select has_column('public', 'todos', 'memo', 'todos has a memo column');
select lives_ok(
  $$insert into public.todos (id, user_id, title, memo) values ('00000000-0000-0000-0000-00000000d101', '00000000-0000-0000-0000-0000000000a1', 'with memo', E'line one\nline two')$$,
  'a to-do can carry a memo');
select is((select memo from public.todos where id = '00000000-0000-0000-0000-00000000d101'), E'line one\nline two', 'the memo is stored as written');
select throws_ok(
  $$update public.todos set memo = repeat('x', 4001) where id = '00000000-0000-0000-0000-00000000d101'$$,
  '23514', null, 'a memo over 4000 characters is refused');

select * from finish();
rollback;
