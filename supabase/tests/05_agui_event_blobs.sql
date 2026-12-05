begin;
select plan(7);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$insert into public.agui_event_blobs (id, user_id, run_id, seq, event) values ('00000000-0000-0000-0000-00000000e001', '00000000-0000-0000-0000-0000000000a1', 'r1', 3, '{"type":"TOOL_CALL_RESULT"}')$$,
  'owner can insert own blob');
select throws_ok($$insert into public.agui_event_blobs (user_id, run_id, seq, event) values ('00000000-0000-0000-0000-0000000000b2', 'r1', 4, '{}')$$,
  '42501', null, 'cannot insert for another user');
select is((select count(*)::int from public.agui_event_blobs), 1, 'owner sees own blob');
select throws_ok($$update public.agui_event_blobs set event = '{}'$$, '42501', null, 'clients cannot update');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select count(*)::int from public.agui_event_blobs), 0, 'other user sees nothing');

reset role;
insert into public.agui_event_blobs (user_id, run_id, seq, event, created_at)
  values ('00000000-0000-0000-0000-0000000000a1', 'old', 0, '{}', now() - interval '8 days');
select is(public.cleanup_agui_event_blobs(), 1::bigint, 'cleanup removes only rows older than 7 days');
select is((select count(*)::int from public.agui_event_blobs), 1, 'fresh blob survives cleanup');

select * from finish();
rollback;
