-- View-only calendar visibility. `selected` decides whether a calendar is synced at all (turning it off drops its
-- events locally, and turning it back on downloads them again); `hidden` only keeps a synced calendar out of the
-- calendar views, so hiding and showing are instant. Clients may flip it; nothing server side reads it.
alter table public.google_calendars add column if not exists hidden boolean not null default false;
grant select (hidden) on public.google_calendars to authenticated;
grant update (hidden) on public.google_calendars to authenticated;
