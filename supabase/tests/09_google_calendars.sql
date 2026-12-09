-- pgTAP for migration 20261207000003_google_calendars.sql (multi-calendar sync, tombstones, retry support)
begin;
select plan(28);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com');

insert into public.google_accounts (user_id, refresh_token, granted_scopes) values
  ('00000000-0000-0000-0000-0000000000a1', 'enc', 'openid email https://www.googleapis.com/auth/calendar.events'),
  ('00000000-0000-0000-0000-0000000000b2', 'enc', 'openid https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly');
insert into public.google_calendars (user_id, calendar_id, summary, access_role, is_primary, selected, sync_token) values
  ('00000000-0000-0000-0000-0000000000a1', 'primary', 'me', 'owner', true, true, 'tok-p'),
  ('00000000-0000-0000-0000-0000000000a1', 'work@group', 'Work', 'writer', false, true, 'tok-w'),
  ('00000000-0000-0000-0000-0000000000a1', 'team@group', 'Team', 'reader', false, true, null),
  ('00000000-0000-0000-0000-0000000000b2', 'primary', 'b', 'owner', true, true, null);
insert into public.calendar_events (id, user_id, calendar_id, google_event_id, title, start_at, end_at, synced_at, updated_at) values
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-0000000000a1', 'work@group', 'g1', 'w1', now(), now(), null, now() - interval '10 minutes'),
  ('00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-0000000000a1', 'work@group', 'g2', 'w2', now(), now(), null, now() - interval '10 minutes'),
  ('00000000-0000-0000-0000-00000000c003', '00000000-0000-0000-0000-0000000000a1', 'primary',    'g1', 'p1', now(), now(), null, now() - interval '10 minutes'),
  ('00000000-0000-0000-0000-00000000c004', '00000000-0000-0000-0000-0000000000a1', 'team@group', null, 't1', now(), now(), null, now() - interval '10 minutes'),
  ('00000000-0000-0000-0000-00000000c005', '00000000-0000-0000-0000-0000000000a1', 'primary',    null, 'young', now(), now(), null, now());

-- same Google event id in two calendars is fine, twice in one calendar is not
select throws_ok(
  $$insert into public.calendar_events (user_id, calendar_id, google_event_id, title, start_at, end_at)
    values ('00000000-0000-0000-0000-0000000000a1', 'work@group', 'g1', 'dup', now(), now())$$,
  '23505', null, 'unique (user_id, calendar_id, google_event_id)');
select is((select calendar_id from public.calendar_events where title = 'young'), 'primary', 'events default to the primary calendar');
select throws_ok($$insert into public.google_calendars (user_id, calendar_id, access_role) values ('00000000-0000-0000-0000-0000000000a1', 'x', 'admin')$$,
  '23514', null, 'access_role is checked');

-- view
select is((select can_list_calendars from public.google_accounts_public where user_id = '00000000-0000-0000-0000-0000000000a1'), false, 'no calendarlist scope => can_list_calendars false');
select is((select can_list_calendars from public.google_accounts_public where user_id = '00000000-0000-0000-0000-0000000000b2'), true, 'calendarlist scope => true');

-- retry support: unsynced edits older than the cutoff, writable calendars only
select is((select count(*)::int from public.calendar_events_needing_push(now() - interval '2 minutes', 50)), 3,
  'needing_push: writable calendars, old unsynced edits only (reader calendar and young edit excluded)');

-- act as user A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select is((select count(*)::int from public.google_calendars), 3, 'A sees own calendars');
select lives_ok($$select calendar_id, summary, color, access_role, is_primary, selected, last_synced_at, sync_error from public.google_calendars$$, 'display columns are readable');
select throws_ok($$select sync_token from public.google_calendars$$, '42501', null, 'sync_token is not readable');
select throws_ok($$select channel_id from public.google_calendars$$, '42501', null, 'channel_id is not readable');
select throws_ok($$update public.google_calendars set summary = 'x'$$, '42501', null, 'only selected is updatable');
select throws_ok($$insert into public.google_calendars (user_id, calendar_id, access_role) values ('00000000-0000-0000-0000-0000000000a1', 'y', 'owner')$$, '42501', null, 'clients cannot insert calendars');
select throws_ok($$delete from public.google_calendars$$, '42501', null, 'clients cannot delete calendars');
select throws_ok($$select * from public.calendar_event_tombstones$$, '42501', null, 'tombstones are service only');
select is((select can_list_calendars from public.google_accounts_public), false, 'A sees can_list_calendars through the view');

-- deselecting deletes the calendar's events locally ...
select lives_ok($$update public.google_calendars set selected = false where calendar_id = 'work@group'$$, 'A can deselect a calendar');
select is((select count(*)::int from public.calendar_events where calendar_id = 'work@group'), 0, 'deselect removed the calendar events');
select is((select count(*)::int from public.calendar_events where calendar_id = 'primary'), 2, 'other calendars keep their events');

-- act as user B: nothing of A is visible or updatable
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select is((select count(*)::int from public.google_calendars), 1, 'B only sees own calendar');
update public.google_calendars set selected = false where calendar_id = 'team@group';
reset role;

-- ... without telling Google: no tombstones for the deselect delete
select is((select count(*)::int from public.calendar_event_tombstones), 0, 'deselect leaves no tombstones');
select is((select selected from public.google_calendars where calendar_id = 'team@group'), true, 'B cannot touch A calendars');

-- a normal delete records a tombstone, a local delete does not
delete from public.calendar_events where id = '00000000-0000-0000-0000-00000000c003';
select is((select count(*)::int from public.calendar_event_tombstones where google_event_id = 'g1' and calendar_id = 'primary'), 1,
  'a Tarry-side delete leaves a tombstone');
insert into public.calendar_events (id, user_id, calendar_id, google_event_id, title, start_at, end_at)
  values ('00000000-0000-0000-0000-00000000c006', '00000000-0000-0000-0000-0000000000a1', 'primary', 'g9', 'local', now(), now());
select lives_ok($$select public.delete_event_local('00000000-0000-0000-0000-00000000c006')$$, 'delete_event_local works');
select is((select count(*)::int from public.calendar_event_tombstones), 1, 'a local delete leaves no tombstone');

-- the primary calendar can be switched off too (20261209000002): what Google also has goes, what only Tarry has stays
insert into public.calendar_events (user_id, calendar_id, google_event_id, title, start_at, end_at, synced_at)
  values ('00000000-0000-0000-0000-0000000000a1', 'primary', 'g7', 'from google', now(), now(), now());
select lives_ok($$update public.google_calendars set selected = false
                   where user_id = '00000000-0000-0000-0000-0000000000a1' and calendar_id = 'primary'$$,
  'the primary calendar can be deselected');
select is((select array_agg(title order by title) from public.calendar_events
            where user_id = '00000000-0000-0000-0000-0000000000a1' and calendar_id = 'primary'),
  array['young'], 'primary off: only Tarry-only events stay');
select is((select count(*)::int from public.calendar_event_tombstones), 1, 'primary off tells Google nothing');
update public.google_calendars set selected = true
 where user_id = '00000000-0000-0000-0000-0000000000a1' and calendar_id = 'primary';
select is((select array[selected::text, coalesce(sync_token, 'none'), coalesce(last_synced_at::text, 'never')]
             from public.google_calendars
            where user_id = '00000000-0000-0000-0000-0000000000a1' and calendar_id = 'primary'),
  array['true', 'none', 'never'], 'primary on again starts from a full pull');

select * from finish();
rollback;
