begin;
select plan(20);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'pet-a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'pet-b@example.com');

-- today, as the function sees it
\set today '((clock_timestamp() at time zone ''UTC'')::date)'

-- as user A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select is((select (public.pet_care('dog-03','feed', :today)).fullness), 100::real, 'the meal fills it');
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
-- (a fixed past day: a last care day in the future is refused, and the count starts at 2027-01-01)
select is((select (public.pet_import('dog-03', '2027-01-01', 2, '2027-01-02', null, null)).care_days), 2,
  'the imported count is the greater one');
select is((select (public.pet_import('dog-03', '2027-01-01', 2, '2027-01-02', null, null)).care_days), 2,
  'twice is the same');
select is((select (public.pet_import('dog-03', '2027-01-01', 1, '2027-01-02', null, null)).care_days), 2,
  'a smaller count does not lower it');
select is((select (public.pet_import('dog-05', '2020-01-01', 180, '2027-01-02', null, null)).care_days), 2,
  'more days than have passed are cut');

-- decay: twelve hours take half of a full stomach
reset role;
update public.pets set state_at = clock_timestamp() - interval '12 hours', fullness = 100, treats_on = :today, treats = 3
 where user_id = '00000000-0000-0000-0000-0000000000a1' and preset_id = 'dog-03';
set local role authenticated;
select is((select round((public.pet_care('dog-03','treat', :today)).fullness::numeric, 2)), 60::numeric,
  'half is gone after 12 hours, then the treat adds 10');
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
