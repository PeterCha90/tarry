-- The person's own (primary) Google calendar can be switched off like any other.
--
-- 'primary' is also where events made in Tarry live, so switching it off must not destroy what only Tarry has:
-- a local delete of the primary calendar keeps the rows Google never received (google_event_id is null).
-- While it is off those rows are not pushed (calendar-sync skips deselected calendars, and
-- calendar_events_needing_push only returns rows of selected ones). Switching it on again pulls Google's events
-- back and the retry sweep pushes the kept rows.
--
-- Deploy order: this migration first, then the calendar-sync edge function (its first pull after a calendar is
-- switched on brings back Tarry-made events whose rows were dropped with the calendar).

alter table public.google_calendars drop constraint if exists google_calendars_primary_stays_selected;

-- Delete a calendar's events WITHOUT telling Google and without tombstones. Used when a calendar is deselected
-- and when it left the account's calendar list.
create or replace function public.delete_calendar_events_local(p_user_id uuid, p_calendar_id text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform set_config('tarry.skip_google_delete', 'on', true);
  delete from public.calendar_events
   where user_id = p_user_id and calendar_id = p_calendar_id
     -- the primary calendar: only what Google also has; Tarry-only events stay
     and (p_calendar_id <> 'primary' or google_event_id is not null);
  get diagnostics v_n = row_count;
  perform set_config('tarry.skip_google_delete', 'off', true);
  return v_n;
end;
$$;
revoke all on function public.delete_calendar_events_local(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_calendar_events_local(uuid, text) to service_role;
