begin;
select plan(3);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a1', 'wk-a@example.com');

select lives_ok(
  $$insert into public.agent_jobs (user_id, kind) values
      ('00000000-0000-0000-0000-0000000000a1', 'wiki_graph'),
      ('00000000-0000-0000-0000-0000000000a1', 'wiki_page'),
      ('00000000-0000-0000-0000-0000000000a1', 'wiki_search'),
      ('00000000-0000-0000-0000-0000000000a1', 'wiki_delete')$$,
  'the four wiki job kinds are accepted');
select lives_ok(
  $$insert into public.agent_jobs (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1', 'memory_list')$$,
  'older memory job kinds still work');
select throws_ok(
  $$insert into public.agent_jobs (user_id, kind) values ('00000000-0000-0000-0000-0000000000a1', 'wiki_everything')$$,
  '23514', null, 'unknown kinds are still refused');

select * from finish();
rollback;
