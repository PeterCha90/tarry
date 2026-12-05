-- Deleting an account failed with "Database error deleting user" as soon as the user had a todo or an event:
-- auth deletes auth.users as supabase_auth_admin, the delete cascades to todos / calendar_events, and their
-- after-delete trigger then ran as that role, which has no rights on public.reminders.
-- The trigger only removes the reminders of the row being deleted, so it can safely run as its owner.
create or replace function public.delete_target_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.reminders
   where target_id = old.id
     and target_type = tg_argv[0];
  return old;
end;
$$;

revoke all on function public.delete_target_reminders() from public, anon, authenticated;
