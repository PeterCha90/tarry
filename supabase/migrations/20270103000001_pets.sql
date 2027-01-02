-- DO NOT PUSH THIS TO PRODUCTION YET. It waits for the release gate in docs/superpowers/plans/2027-01-02-puppy-switch.md
-- ("Release gate"): it makes the server store a record of the puppy, which the privacy policy does not cover before the
-- change is posted and takes effect (no earlier than 2027-01-09). A plain `supabase db push` would deploy this file.

-- The puppy's record, one row per account and dog. Apps only read it: every change goes through the two functions
-- below, which own the care rules (the same numbers as packages/shared/src/pet.ts).

create table public.pets (
  user_id       uuid not null references auth.users (id) on delete cascade,
  preset_id     text not null check (preset_id ~ '^dog-[0-9]{2}$'),
  born_on       date not null,
  care_days     integer not null default 0 check (care_days >= 0),
  last_care_day date,
  fed_on        date,
  played_on     date,
  -- as they were at state_at; both run down with time
  fullness      double precision not null default 60 check (fullness between 0 and 100),
  mood          double precision not null default 50 check (mood between 0 and 100),
  state_at      timestamptz not null default now(),
  treats        integer not null default 3 check (treats between 0 and 3),
  treats_on     date,
  updated_at    timestamptz not null default now(),
  primary key (user_id, preset_id)
);

alter table public.pets enable row level security;

revoke all on public.pets from anon, authenticated;
grant select on public.pets to authenticated;

create policy pets_select on public.pets for select to authenticated using (user_id = (select auth.uid()));

-- Is this the date somewhere on earth right now (UTC-12 to UTC+14)? The day is the device's, so it cannot be checked
-- more closely than this.
create or replace function public.pet_day_ok(p_local_day date)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_local_day between (clock_timestamp() at time zone 'UTC' - interval '12 hours')::date
                         and (clock_timestamp() at time zone 'UTC' + interval '14 hours')::date;
$$;
revoke all on function public.pet_day_ok(date) from public, anon, authenticated;

-- A meal already given, or no treat left, changes nothing and returns the row as it is.
create or replace function public.pet_care(p_preset_id text, p_action text, p_local_day date)
returns public.pets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_pet     public.pets;
  v_now     timestamptz;
  v_elapsed double precision;
begin
  if v_user is null then
    raise exception 'not_authenticated';
  end if;
  if p_action is null or p_action not in ('feed', 'treat', 'play') then
    raise exception 'invalid_action';
  end if;
  -- "is not true": a null day is refused too
  if public.pet_day_ok(p_local_day) is not true then
    raise exception 'invalid_day';
  end if;

  insert into public.pets (user_id, preset_id, born_on) values (v_user, p_preset_id, p_local_day)
  on conflict (user_id, preset_id) do nothing;
  select * into v_pet from public.pets where user_id = v_user and preset_id = p_preset_id for update;

  -- read after the row lock: now() would be the time before waiting for it
  v_now := clock_timestamp();

  if p_action = 'feed' and v_pet.fed_on = p_local_day then
    return v_pet;
  end if;
  -- any accepted care on a new day starts with three treats; a refusal writes nothing
  if v_pet.treats_on is distinct from p_local_day then
    v_pet.treats := 3;
    v_pet.treats_on := p_local_day;
  end if;
  if p_action = 'treat' and v_pet.treats = 0 then
    return v_pet;
  end if;

  -- a full stomach is gone in 24 hours, a full mood in 48
  v_elapsed := greatest(0, extract(epoch from (v_now - v_pet.state_at)));
  v_pet.fullness := greatest(0, v_pet.fullness - v_elapsed * 100 / 86400);
  v_pet.mood := greatest(0, v_pet.mood - v_elapsed * 100 / 172800);
  v_pet.state_at := v_now;

  if p_action = 'feed' then
    v_pet.fullness := 100;
    v_pet.fed_on := p_local_day;
  elsif p_action = 'treat' then
    v_pet.treats := v_pet.treats - 1;
    v_pet.fullness := least(100, v_pet.fullness + 10);
    v_pet.mood := least(100, v_pet.mood + 15);
  else
    v_pet.mood := least(100, v_pet.mood + 40);
    v_pet.played_on := p_local_day;
  end if;

  -- A care day has both a meal and play, and is counted by whichever comes second, never by a treat. Only a day later
  -- than the last one counts, so that switching between the dates the window allows cannot count one day twice.
  if p_action <> 'treat' and v_pet.fed_on = p_local_day and v_pet.played_on = p_local_day
     and (v_pet.last_care_day is null or p_local_day > v_pet.last_care_day) then
    v_pet.care_days := v_pet.care_days + 1;
    v_pet.last_care_day := p_local_day;
  end if;

  update public.pets set
    care_days = v_pet.care_days, last_care_day = v_pet.last_care_day,
    fed_on = v_pet.fed_on, played_on = v_pet.played_on,
    fullness = v_pet.fullness, mood = v_pet.mood, state_at = v_pet.state_at,
    treats = v_pet.treats, treats_on = v_pet.treats_on, updated_at = v_now
   where user_id = v_user and preset_id = p_preset_id
   returning * into v_pet;
  return v_pet;
end;
$$;
revoke all on function public.pet_care(text, text, date) from public, anon, authenticated;
grant execute on function public.pet_care(text, text, date) to authenticated;

-- A record that only a device had. Phone and PC records are not added together (they may have counted the same
-- day): the greater one is kept, so calling this again changes nothing (for a record dated ahead, only within the same
-- day: the bound below moves with the clock). A day that no clock on earth has reached is
-- never refused, or a device whose clock was once ahead could not share its dog again: it is cut instead.
create or replace function public.pet_import(
  p_preset_id text, p_born_on date, p_care_days integer, p_last_care_day date, p_fed_on date, p_played_on date)
returns public.pets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user      uuid := auth.uid();
  v_bound     date := (clock_timestamp() at time zone 'UTC' + interval '14 hours')::date;
  v_born_on   date;
  v_care_days integer := 0;
  v_pet       public.pets;
begin
  if v_user is null then
    raise exception 'not_authenticated';
  end if;
  -- a birth or last care day ahead becomes the bound; a meal or play ahead is dropped, since it says nothing about
  -- today; 'infinity' falls under these, and '-infinity' is no day at all
  if p_born_on > v_bound then
    p_born_on := v_bound;
  end if;
  if p_last_care_day > v_bound then
    p_last_care_day := v_bound;
  end if;
  p_last_care_day := nullif(p_last_care_day, '-infinity');
  if p_fed_on > v_bound or p_fed_on = '-infinity' then
    p_fed_on := null;
  end if;
  if p_played_on > v_bound or p_played_on = '-infinity' then
    p_played_on := null;
  end if;

  -- nothing was raised before 2027-01-01 or before the account existed (one day of slack for time zones), and no more
  -- days can have been cared for than have passed
  v_born_on := greatest(p_born_on, date '2027-01-01',
    (select (u.created_at at time zone 'UTC')::date - 1 from auth.users u where u.id = v_user));
  if p_last_care_day is not null then
    v_care_days := greatest(0, least(coalesce(p_care_days, 0), p_last_care_day - v_born_on + 1));
  end if;

  insert into public.pets as p (user_id, preset_id, born_on, care_days, last_care_day, fed_on, played_on)
  values (v_user, p_preset_id, v_born_on, v_care_days, p_last_care_day, p_fed_on, p_played_on)
  on conflict (user_id, preset_id) do update set
    born_on       = least(p.born_on, excluded.born_on),
    care_days     = greatest(p.care_days, excluded.care_days),
    last_care_day = greatest(p.last_care_day, excluded.last_care_day),
    fed_on        = greatest(p.fed_on, excluded.fed_on),
    played_on     = greatest(p.played_on, excluded.played_on),
    updated_at    = clock_timestamp()
  returning * into v_pet;
  return v_pet;
end;
$$;
revoke all on function public.pet_import(text, date, integer, date, date, date) from public, anon, authenticated;
grant execute on function public.pet_import(text, date, integer, date, date, date) to authenticated;

-- Realtime (Postgres Changes), as for the notepad: the change channels are already authorised per user, and DELETE
-- events carry user_id via replica identity full.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pets'
  ) then
    alter publication supabase_realtime add table public.pets;
  end if;
  alter table public.pets replica identity full;
end $$;
