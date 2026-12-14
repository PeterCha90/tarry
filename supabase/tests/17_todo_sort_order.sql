-- pgTAP: todos.sort_order puts a new task above older ones without the app writing it, and the owner can change it.
begin;
select plan(4);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e7', 'sort-a@example.com');

insert into public.todos (id, user_id, title) values ('00000000-0000-0000-0000-00000000e701', '00000000-0000-0000-0000-0000000000e7', 'first');
select pg_sleep(0.01);
insert into public.todos (id, user_id, title) values ('00000000-0000-0000-0000-00000000e702', '00000000-0000-0000-0000-0000000000e7', 'second');

select ok((select sort_order from public.todos where id = '00000000-0000-0000-0000-00000000e701') is not null, 'a new task gets an order by default');
select ok(
  (select sort_order from public.todos where id = '00000000-0000-0000-0000-00000000e702')
    < (select sort_order from public.todos where id = '00000000-0000-0000-0000-00000000e701'),
  'the newer task sorts above the older one');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e7","role":"authenticated"}', true);
set local role authenticated;
update public.todos set sort_order = 5 where id = '00000000-0000-0000-0000-00000000e701';
reset role;
select is((select sort_order from public.todos where id = '00000000-0000-0000-0000-00000000e701'), 5::bigint, 'the owner can move a task');
select col_not_null('public', 'todos', 'sort_order', 'sort_order is never null');

select * from finish();
rollback;
