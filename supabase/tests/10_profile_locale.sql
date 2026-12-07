-- pgTAP: profiles.locale is 'ko' | 'en' | null, and a user can change only their own.
begin;
select plan(8);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'loc-a@example.com'),
  ('00000000-0000-0000-0000-0000000000f2', 'loc-b@example.com');

select is((select locale from public.profiles where id = '00000000-0000-0000-0000-0000000000f1'), null,
          'a new account has no chosen language yet');

-- act as user A
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$update public.profiles set locale = 'en' where id = '00000000-0000-0000-0000-0000000000f1'$$,
                'A can set own locale to en');
select is((select locale from public.profiles where id = '00000000-0000-0000-0000-0000000000f1'), 'en', 'A locale is en');
select lives_ok($$update public.profiles set locale = 'ko' where id = '00000000-0000-0000-0000-0000000000f1'$$,
                'A can set own locale to ko');
select throws_ok($$update public.profiles set locale = 'ja' where id = '00000000-0000-0000-0000-0000000000f1'$$,
                 '23514', null, 'only ko / en are accepted');

-- A cannot change B (B is invisible to A through RLS: the update matches no row)
update public.profiles set locale = 'en' where id = '00000000-0000-0000-0000-0000000000f2';
reset role;
select is((select locale from public.profiles where id = '00000000-0000-0000-0000-0000000000f2'), null,
          'B locale untouched by A');

-- B cannot change A either
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}', true);
set local role authenticated;
update public.profiles set locale = 'en' where id = '00000000-0000-0000-0000-0000000000f1';
reset role;
select is((select locale from public.profiles where id = '00000000-0000-0000-0000-0000000000f1'), 'ko',
          'A locale untouched by B');

select throws_ok($$update public.profiles set locale = 'ko-KR' where id = '00000000-0000-0000-0000-0000000000f2'$$,
                 '23514', null, 'even the owner role cannot store other values');

select * from finish();
rollback;
