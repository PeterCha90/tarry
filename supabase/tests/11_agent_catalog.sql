-- pgTAP: devices.agent_catalog is writable by the device owner only, and is_core stays locked.
begin;
select plan(5);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'cat-a@example.com'),
  ('00000000-0000-0000-0000-0000000000c2', 'cat-b@example.com');
insert into public.devices (id, user_id, type, name, is_core) values
  ('00000000-0000-0000-0000-00000000c0a1', '00000000-0000-0000-0000-0000000000c1', 'pc', 'a core', true),
  ('00000000-0000-0000-0000-00000000c0b2', '00000000-0000-0000-0000-0000000000c2', 'pc', 'b core', true);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$update public.devices set agent_catalog = '{"v":1,"commands":[],"skills":[],"mcp":[]}'::jsonb where id = '00000000-0000-0000-0000-00000000c0a1'$$,
                'A can update agent_catalog on A device');
select is((select agent_catalog->>'v' from public.devices where id = '00000000-0000-0000-0000-00000000c0a1'), '1', 'A catalog stored');

update public.devices set agent_catalog = '{"v":1}'::jsonb where id = '00000000-0000-0000-0000-00000000c0b2';
reset role;
select is((select agent_catalog from public.devices where id = '00000000-0000-0000-0000-00000000c0b2'), null,
          'B device catalog untouched by A');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$update public.devices set is_core = false where id = '00000000-0000-0000-0000-00000000c0a1'$$,
                 '42501', null, 'A still cannot update is_core');
reset role;
select is((select is_core from public.devices where id = '00000000-0000-0000-0000-00000000c0a1'), true, 'is_core unchanged');

select * from finish();
rollback;
