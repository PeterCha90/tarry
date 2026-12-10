begin;
select plan(15);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'a@example.com'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@example.com');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select throws_ok($$select public.create_pairing_code()$$, 'P0002', 'no_core_device', 'pairing code needs a core device');
select public.register_device('내 PC', 'macos', 'pk-core');

create temp table t_code on commit drop as select * from public.create_pairing_code();
grant select on t_code to authenticated;
select matches((select code from t_code), '^[0-9]{6}$', 'code is 6 digits');
select ok((select expires_at from t_code) between now() + interval '4 minutes 50 seconds' and now() + interval '5 minutes 5 seconds', 'expires in ~5 minutes');
select is((select count(*)::int from public.pairing_codes), 1, 'owner can read own code');

-- other user cannot claim it
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}', true);
select throws_ok(format($$select public.claim_pairing_code(%L, 'phone', 'mobile', 'ios', 'pk')$$, (select code from t_code)),
  'P0002', 'invalid_pairing_code', 'other user cannot claim');
select is((select count(*)::int from public.pairing_codes), 0, 'other user cannot read the code');

-- owner claims
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
select throws_ok($$select public.claim_pairing_code('abcdef', 'phone', 'mobile', 'ios', 'pk')$$, 'P0002', 'invalid_pairing_code', 'wrong code rejected');
select is((select d.type || '/' || d.is_core::text from public.claim_pairing_code((select code from t_code), '내 폰', 'mobile', 'ios', 'pk-phone') d),
  'mobile/false', 'claim returns a new non-core device');
select throws_ok(format($$select public.claim_pairing_code(%L, 'phone2', 'mobile', 'ios', 'pk')$$, (select code from t_code)),
  'P0002', 'invalid_pairing_code', 'code is single-use');
select is((select count(*)::int from public.devices where user_id = '00000000-0000-0000-0000-0000000000a1'), 2, 'two devices linked');

-- expiry
create temp table t_code2 on commit drop as select * from public.create_pairing_code();
grant select on t_code2 to authenticated;
reset role;
update public.pairing_codes set expires_at = now() - interval '1 minute' where code = (select code from t_code2);
set local role authenticated;
select throws_ok(format($$select public.claim_pairing_code(%L, 'late', 'mobile', 'android', 'pk')$$, (select code from t_code2)),
  'P0002', 'pairing_code_expired', 'expired code rejected');

-- a second PC of the same account links the same way and is not a core (the PC app's "link this PC" screen)
create temp table t_code3 on commit drop as select * from public.create_pairing_code();
grant select on t_code3 to authenticated;
select is((select d.type || '/' || d.is_core::text from public.claim_pairing_code((select code from t_code3), '두 번째 Mac', 'pc', 'macos', 'pk-pc2') d),
  'pc/false', 'a second PC is claimed as a non-core device');
select is((select count(*)::int from public.devices where user_id = '00000000-0000-0000-0000-0000000000a1' and is_core and revoked_at is null), 1,
  'the account still has exactly one core');
select throws_ok(format($$select public.create_pairing_code(%L)$$, (select id from public.devices where name = '두 번째 Mac')),
  '42501', 'not_core_device', 'a non-core PC cannot make pairing codes');

-- revoke
select is((select revoked_at is not null from public.revoke_device((select id from public.devices where name = '내 폰'))), true, 'revoke_device marks revoked');

select * from finish();
rollback;
