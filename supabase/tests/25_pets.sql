begin;
select plan(47);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'pet-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'pet-b@example.com');

-- today, as the function sees it
\set today '((clock_timestamp() at time zone ''UTC'')::date)'

-- as user A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select is((select (public.pet_care('dog-03','feed', :today)).fullness), 100::double precision, 'the meal fills it');
select is((select care_days from public.pets), 0, 'a meal alone is no care day');
select is((select (public.pet_care('dog-03','play', :today)).care_days), 1, 'meal and play are one');
select is((select (public.pet_care('dog-03','play', :today)).care_days), 1, 'and only one');
select is((select (public.pet_care('dog-03','treat', :today)).treats), 2, 'a treat is used');
select treats from public.pet_care('dog-03','treat', :today) \gset second_
select treats from public.pet_care('dog-03','treat', :today) \gset third_
select is((select (public.pet_care('dog-03','treat', :today)).treats), 0, 'no treat, no change, no error');
select throws_ok(format($$select public.pet_care('dog-03','play', %L::date)$$, :today + 2), 'P0001', 'invalid_day');
select throws_ok(format($$select public.pet_care('dog-03','play', %L::date)$$, :today - 2), 'P0001', 'invalid_day');
select throws_ok(format($$select public.pet_care('dog-03','dance', %L::date)$$, :today), 'P0001', 'invalid_action');
select throws_ok($$insert into public.pets (user_id, preset_id, born_on) values (auth.uid(), 'dog-04', now()::date)$$, '42501');
select throws_ok($$update public.pets set care_days = 180$$, '42501');

-- import: the greater count wins, twice is the same, more days than have passed are cut
-- (a fixed past day: a future one is cut to today's bound, and the count starts at 2027-01-01)
select is((select (public.pet_import('dog-03', '2027-01-01', 2, '2027-01-02', null, null)).care_days), 2,
  'the imported count is the greater one');
select is((select (public.pet_import('dog-03', '2027-01-01', 2, '2027-01-02', null, null)).care_days), 2,
  'twice is the same');
select is((select (public.pet_import('dog-03', '2027-01-01', 1, '2027-01-02', null, null)).care_days), 2,
  'a smaller count does not lower it');
select is((select (public.pet_import('dog-05', '2020-01-01', 180, '2027-01-02', null, null)).care_days), 2,
  'more days than have passed are cut');

-- the twin rules of packages/shared/src/pet.ts: each case on a dog of its own, set up by the owner
\set bound '((clock_timestamp() at time zone ''UTC'' + interval ''14 hours'')::date)'
\set a '''00000000-0000-0000-0000-0000000000a1'''

-- only a day later than the last care day counts ("different" would count this one)
reset role;
insert into public.pets (user_id, preset_id, born_on, care_days, last_care_day)
values (:a, 'dog-21', '2027-01-01', 5, :today + 1);
set local role authenticated;
select public.pet_care('dog-21','feed', :today) \g /dev/null
select is((select (public.pet_care('dog-21','play', :today)).care_days), 5, 'an earlier day is not counted again');
select is((select last_care_day from public.pets where preset_id = 'dog-21'), :today + 1,
  'and the last care day does not move back');

-- a treat never counts a care day
select public.pet_import('dog-22', '2027-01-01', 0, null, :today, :today) \g /dev/null
select is((select (public.pet_care('dog-22','treat', :today)).care_days), 0, 'a treat counts no care day');
select is((select (public.pet_care('dog-22','play', :today)).care_days), 1, 'play then does');

-- treats are three again on a new day, whatever the care
reset role;
insert into public.pets (user_id, preset_id, born_on, treats, treats_on)
values (:a, 'dog-23', '2027-01-01', 0, :today - 1),
       (:a, 'dog-24', '2027-01-01', 0, :today - 1),
       (:a, 'dog-25', '2027-01-01', 0, :today - 1),
       (:a, 'dog-26', '2027-01-01', 0, :today - 1);
update public.pets set fed_on = :today where preset_id = 'dog-26';
set local role authenticated;
select is((select (public.pet_care('dog-23','play', :today)).treats), 3, 'play fills the treats on a new day');
select is((select treats_on from public.pets where preset_id = 'dog-23'), :today, 'and they are today''s');
select is((select (public.pet_care('dog-24','feed', :today)).treats), 3, 'so does the meal');
select is((select (public.pet_care('dog-25','treat', :today)).treats), 2, 'a treat is one of the new three');
select public.pet_care('dog-26','feed', :today) \g /dev/null
select results_eq($$select treats, treats_on from public.pets where preset_id = 'dog-26'$$,
  $$values (0, (clock_timestamp() at time zone 'UTC')::date - 1)$$, 'a refused meal writes nothing');

-- import: no count is no days
select is((select (public.pet_import('dog-27', '2027-01-01', null, '2027-01-02', null, null)).care_days), 0,
  'a null count is 0');
select is((select (public.pet_import('dog-28', '2027-01-01', -5, '2027-01-02', null, null)).care_days), 0,
  'a negative count is 0');
select is((select (public.pet_import('dog-29', '2020-01-01', 0, null, null, null)).born_on), date '2027-01-01',
  'nothing was born before 2027');

-- import from a clock that was once ahead: cut to today's bound, never refused
select lives_ok(format($$select public.pet_import('dog-30', %1$L::date, 1000, %1$L::date, %1$L::date, %1$L::date)$$,
  :today + 30), 'future days are not refused');
select results_eq(
  $$select born_on, last_care_day, fed_on, played_on, care_days from public.pets where preset_id = 'dog-30'$$,
  $$select b, b, null::date, null::date, 1
      from (select (clock_timestamp() at time zone 'UTC' + interval '14 hours')::date as b) x$$,
  'born and last care day are cut to the bound, meal and play are dropped');
select is((select (public.pet_import('dog-31', '2027-01-01', 1000, :today + 30, null, null)).care_days),
  :bound - date '2027-01-01' + 1, 'the cap on care days is taken after the cut');
select public.pet_import('dog-32', '2027-01-01', 0, null, null, :today + 30) \g /dev/null
select is((select (public.pet_care('dog-32','feed', :today)).care_days), 0,
  'a future play does not let a meal alone count');
select lives_ok($$select public.pet_import('dog-33', 'infinity', 5, 'infinity', 'infinity', 'infinity')$$,
  'infinity does not raise');
select results_eq(
  $$select born_on, last_care_day, fed_on, played_on from public.pets where preset_id = 'dog-33'$$,
  $$select b, b, null::date, null::date
      from (select (clock_timestamp() at time zone 'UTC' + interval '14 hours')::date as b) x$$,
  'and is not stored');
select lives_ok($$select public.pet_import('dog-34', '-infinity', 5, '-infinity', '-infinity', '-infinity')$$,
  '-infinity does not raise');
select results_eq(
  $$select born_on, last_care_day, fed_on, played_on, care_days from public.pets where preset_id = 'dog-34'$$,
  $$values (date '2027-01-01', null::date, null::date, null::date, 0)$$, 'and is not stored either');

-- a second import keeps the earlier birth and the later days, whichever side has them
select public.pet_import('dog-35', '2027-01-02', 0, '2027-01-02', '2027-01-01', '2027-01-02') \g /dev/null
select public.pet_import('dog-35', '2027-01-01', 0, '2027-01-01', '2027-01-02', '2027-01-01') \g /dev/null
select results_eq(
  $$select born_on, last_care_day, fed_on, played_on from public.pets where preset_id = 'dog-35'$$,
  $$values (date '2027-01-01', date '2027-01-02', date '2027-01-02', date '2027-01-02')$$,
  'dates are merged');
select public.pet_import('dog-35', '2027-01-02', 0, null, null, null) \g /dev/null
select results_eq(
  $$select born_on, last_care_day, fed_on, played_on from public.pets where preset_id = 'dog-35'$$,
  $$values (date '2027-01-01', date '2027-01-02', date '2027-01-02', date '2027-01-02')$$,
  'an empty record changes none of them');
reset role;

-- decay: twelve hours take half of a full stomach
reset role;
update public.pets set state_at = clock_timestamp() - interval '12 hours', fullness = 100, treats_on = :today, treats = 3
 where user_id = '00000000-0000-0000-0000-0000000000a1' and preset_id = 'dog-03';
set local role authenticated;
select is((select round((public.pet_care('dog-03','treat', :today)).fullness::numeric, 2)), 60::numeric,
  'half is gone after 12 hours, then the treat adds 10');
reset role;

-- the same numbers as a JavaScript device, and a day check that is read again on every call
select is(
  (select string_agg(data_type::text, ', ') from information_schema.columns
    where table_schema = 'public' and table_name = 'pets' and column_name in ('fullness', 'mood')),
  'double precision, double precision', 'fullness and mood are doubles');
select is((select provolatile::text from pg_proc where oid = 'public.pet_day_ok(date)'::regprocedure), 'v',
  'the day check reads the clock, so it is volatile');

-- import: nothing is older than the account, less one day for time zones
reset role;
insert into auth.users (id, email, created_at) values
  ('00000000-0000-0000-0000-0000000000c3', 'pet-c@example.com', clock_timestamp()),
  ('00000000-0000-0000-0000-0000000000d4', 'pet-d@example.com', '2026-12-01'),
  ('00000000-0000-0000-0000-0000000000e5', 'pet-e@example.com', '2999-06-01 12:00+00');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c3","role":"authenticated"}', true);
set local role authenticated;
select ok((select (public.pet_import('dog-03', '2027-01-01', 180, :today, null, null)).care_days) <= 2,
  'an account made today cannot bring a grown dog');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d4","role":"authenticated"}', true);
set local role authenticated;
select results_eq(
  $$select born_on, care_days from public.pet_import('dog-03', '2027-01-01', 180,
      (clock_timestamp() at time zone 'UTC')::date, null, null)$$,
  $$select date '2027-01-01', least(180, (clock_timestamp() at time zone 'UTC')::date - date '2027-01-01' + 1)$$,
  'an older account keeps its days');
reset role;

-- A made-up sign-up day centuries ahead: the born day comes from it alone, and no care day up to today can reach it,
-- so the answer is the same on any day this runs before 2999.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e5","role":"authenticated"}', true);
set local role authenticated;
select results_eq(
  $$select born_on, care_days from public.pet_import('dog-03', '2027-01-01', 180,
      (clock_timestamp() at time zone 'UTC')::date, null, null)$$,
  $$values (date '2999-05-31', 0)$$, 'the born day is not before the day the account was made, less one');
reset role;

select is((select count(*)::int from pg_publication_tables
            where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pets'), 1,
  'pets is sent over realtime');

-- as user B
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.pets), 0, 'B cannot see A puppies');

-- not signed in (asked of the catalogue, as in 18: actually calling a function without the grant crashes the
-- local Postgres image)
reset role;
select ok(not has_function_privilege('anon', 'public.pet_care(text,text,date)', 'execute')
      and not has_function_privilege('anon', 'public.pet_import(text,date,integer,date,date,date)', 'execute')
      and not has_function_privilege('authenticated', 'public.pet_day_ok(date)', 'execute'),
  'anon cannot call, and the day check is internal');

delete from auth.users where id = '00000000-0000-0000-0000-0000000000a1';
select is((select count(*)::int from public.pets where user_id = '00000000-0000-0000-0000-0000000000a1'), 0,
  'deleting the account deletes the puppy');

select * from finish();
rollback;
