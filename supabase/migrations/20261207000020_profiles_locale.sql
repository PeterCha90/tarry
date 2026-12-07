-- App language (ko | en). `profiles.locale` is the per-account choice shared by PC and mobile.
-- NULL = the user never picked one: clients then follow the device language (ko* -> ko, else en)
-- and only write the column when the user chooses in Settings. Existing rows keep their value.

alter table public.profiles alter column locale drop not null;
alter table public.profiles alter column locale drop default;

-- anything that is not exactly 'ko' / 'en' (e.g. 'ko-KR', 'ja') becomes 'ko' before the check is added
update public.profiles set locale = 'ko' where locale is not null and locale not in ('ko', 'en');

alter table public.profiles
  add constraint profiles_locale_check check (locale is null or locale in ('ko', 'en'));
