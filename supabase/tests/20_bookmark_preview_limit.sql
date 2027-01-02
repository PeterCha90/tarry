begin;
select plan(12);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'pv-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'pv-b@example.com');

select is((select count(*)::int from generate_series(1, 30) g
            where public.consume_bookmark_preview('00000000-0000-0000-0000-0000000000a1') = 0), 30,
  'the first 30 calls are allowed');
select ok(public.consume_bookmark_preview('00000000-0000-0000-0000-0000000000a1') between 1 and 60,
  'the 31st call is told how long to wait');
select is((select cardinality(calls) from public.bookmark_preview_calls where user_id = '00000000-0000-0000-0000-0000000000a1'), 30,
  'a refused call is not counted');
select is(public.consume_bookmark_preview('00000000-0000-0000-0000-0000000000b2'), 0, 'another user is not affected');

update public.bookmark_preview_calls
   set calls = (select array_agg(t - interval '61 seconds') from unnest(calls) t)
 where user_id = '00000000-0000-0000-0000-0000000000a1';
select is(public.consume_bookmark_preview('00000000-0000-0000-0000-0000000000a1'), 0, 'allowed again after 61 seconds');
select is((select cardinality(calls) from public.bookmark_preview_calls where user_id = '00000000-0000-0000-0000-0000000000a1'), 1,
  'old calls are dropped');

select ok(not has_function_privilege('authenticated', 'public.consume_bookmark_preview(uuid)', 'execute'), 'authenticated cannot run it');
select ok(not has_function_privilege('anon', 'public.consume_bookmark_preview(uuid)', 'execute'), 'anon cannot run it');
select ok(has_function_privilege('service_role', 'public.consume_bookmark_preview(uuid)', 'execute'), 'service_role can run it');
select ok((select relrowsecurity from pg_class where oid = 'public.bookmark_preview_calls'::regclass), 'RLS is on');

set local role authenticated;
select throws_ok($$select * from public.bookmark_preview_calls$$, '42501', null, 'authenticated cannot read the table');
set local role anon;
select throws_ok($$select * from public.bookmark_preview_calls$$, '42501', null, 'anon cannot read the table');

select * from finish();
rollback;
