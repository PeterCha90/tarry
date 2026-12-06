-- Row Level Security: owner-only everywhere; sensitive tables are not client-writable.
-- service_role bypasses RLS (edge functions, relay worker).

-- Lock down anon completely; authenticated gets table privileges narrowed below.
revoke all on all tables in schema public from anon;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','agent_profiles','devices','conversations','messages','ui_surfaces','agent_jobs',
    'todo_categories','todos','bookmark_categories','bookmarks','calendar_events',
    'reminders','reminder_defaults','google_accounts','file_transfers','notifications',
    'subscriptions','memory_backups','pairing_codes'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- plain owner-only tables (select/insert/update/delete with user_id = auth.uid())
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'conversations','bookmark_categories','todo_categories','reminder_defaults'
  ] loop
    execute format($f$create policy %1$I_select on public.%1$I for select to authenticated using (user_id = (select auth.uid()))$f$, t);
    execute format($f$create policy %1$I_insert on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))$f$, t);
    execute format($f$create policy %1$I_update on public.%1$I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))$f$, t);
    execute format($f$create policy %1$I_delete on public.%1$I for delete to authenticated using (user_id = (select auth.uid()))$f$, t);
  end loop;
end $$;

-- profiles (key column is id; rows are created by the signup trigger only)
create policy profiles_select on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke insert, delete, update on public.profiles from authenticated;
grant update (display_name, locale) on public.profiles to authenticated;

-- agent_profiles (user_id is the PK; no delete)
create policy agent_profiles_select on public.agent_profiles for select to authenticated using (user_id = (select auth.uid()));
create policy agent_profiles_insert on public.agent_profiles for insert to authenticated with check (user_id = (select auth.uid()));
create policy agent_profiles_update on public.agent_profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke delete on public.agent_profiles from authenticated;

-- ---------------------------------------------------------------------------
-- devices: read own; clients may only edit harmless columns. Creation and revocation go through RPCs.
-- ---------------------------------------------------------------------------
create policy devices_select on public.devices for select to authenticated using (user_id = (select auth.uid()));
create policy devices_update on public.devices for update to authenticated
  using (user_id = (select auth.uid()) and revoked_at is null)
  with check (user_id = (select auth.uid()));
revoke insert, update, delete on public.devices from authenticated;
grant update (name, push_token, memory_enabled, memory_status) on public.devices to authenticated;

-- ---------------------------------------------------------------------------
-- chat tables (children must reference rows of the same user)
-- ---------------------------------------------------------------------------
create policy messages_select on public.messages for select to authenticated using (user_id = (select auth.uid()));
create policy messages_insert on public.messages for insert to authenticated with check (
  user_id = (select auth.uid())
  and (device_id is null or public.is_active_device(device_id))
  and (conversation_id is null or exists (
        select 1 from public.conversations c where c.id = conversation_id and c.user_id = (select auth.uid())))
);
create policy messages_update on public.messages for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy messages_delete on public.messages for delete to authenticated using (user_id = (select auth.uid()));

create policy ui_surfaces_select on public.ui_surfaces for select to authenticated using (user_id = (select auth.uid()));
create policy ui_surfaces_insert on public.ui_surfaces for insert to authenticated with check (
  user_id = (select auth.uid())
  and exists (select 1 from public.messages m where m.id = message_id and m.user_id = (select auth.uid()))
);
create policy ui_surfaces_update on public.ui_surfaces for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy ui_surfaces_delete on public.ui_surfaces for delete to authenticated using (user_id = (select auth.uid()));

create policy agent_jobs_select on public.agent_jobs for select to authenticated using (user_id = (select auth.uid()));
create policy agent_jobs_insert on public.agent_jobs for insert to authenticated with check (
  user_id = (select auth.uid())
  and (requested_by_device_id is null or public.is_active_device(requested_by_device_id))
  and (message_id is null or exists (select 1 from public.messages m where m.id = message_id and m.user_id = (select auth.uid())))
  and (conversation_id is null or exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = (select auth.uid())))
);
create policy agent_jobs_update on public.agent_jobs for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy agent_jobs_delete on public.agent_jobs for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- todos / bookmarks / calendar (category must be the caller's)
-- ---------------------------------------------------------------------------
create policy todos_select on public.todos for select to authenticated using (user_id = (select auth.uid()));
create policy todos_insert on public.todos for insert to authenticated with check (
  user_id = (select auth.uid())
  and (category_id is null or exists (select 1 from public.todo_categories c where c.id = category_id and c.user_id = (select auth.uid())))
);
create policy todos_update on public.todos for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (category_id is null or exists (select 1 from public.todo_categories c where c.id = category_id and c.user_id = (select auth.uid())))
  );
create policy todos_delete on public.todos for delete to authenticated using (user_id = (select auth.uid()));

create policy bookmarks_select on public.bookmarks for select to authenticated using (user_id = (select auth.uid()));
create policy bookmarks_insert on public.bookmarks for insert to authenticated with check (
  user_id = (select auth.uid())
  and (category_id is null or exists (select 1 from public.bookmark_categories c where c.id = category_id and c.user_id = (select auth.uid())))
);
create policy bookmarks_update on public.bookmarks for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (category_id is null or exists (select 1 from public.bookmark_categories c where c.id = category_id and c.user_id = (select auth.uid())))
  );
create policy bookmarks_delete on public.bookmarks for delete to authenticated using (user_id = (select auth.uid()));

create policy calendar_events_select on public.calendar_events for select to authenticated using (user_id = (select auth.uid()));
create policy calendar_events_insert on public.calendar_events for insert to authenticated with check (user_id = (select auth.uid()));
create policy calendar_events_update on public.calendar_events for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy calendar_events_delete on public.calendar_events for delete to authenticated using (user_id = (select auth.uid()));

-- reminders: target must be the caller's todo/event
create policy reminders_select on public.reminders for select to authenticated using (user_id = (select auth.uid()));
create policy reminders_insert on public.reminders for insert to authenticated with check (
  user_id = (select auth.uid())
  and case target_type
        when 'todo'  then exists (select 1 from public.todos t where t.id = target_id and t.user_id = (select auth.uid()))
        when 'event' then exists (select 1 from public.calendar_events e where e.id = target_id and e.user_id = (select auth.uid()))
        else false
      end
);
create policy reminders_update on public.reminders for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and case target_type
          when 'todo'  then exists (select 1 from public.todos t where t.id = target_id and t.user_id = (select auth.uid()))
          when 'event' then exists (select 1 from public.calendar_events e where e.id = target_id and e.user_id = (select auth.uid()))
          else false
        end
  );
create policy reminders_delete on public.reminders for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- sensitive / server-managed tables: select only (service_role writes)
-- ---------------------------------------------------------------------------
create policy file_transfers_select on public.file_transfers for select to authenticated using (user_id = (select auth.uid()));
create policy subscriptions_select on public.subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy memory_backups_select on public.memory_backups for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_select on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy pairing_codes_select on public.pairing_codes for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.file_transfers, public.subscriptions, public.memory_backups,
  public.notifications, public.pairing_codes from authenticated;

-- google_accounts: the refresh token is never readable by clients.
-- Clients read the safe view (security_invoker => RLS + column grants below still apply).
create policy google_accounts_select on public.google_accounts for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.google_accounts from authenticated;
grant select (user_id, google_email, calendar_id, channel_expires_at, connected_at, updated_at)
  on public.google_accounts to authenticated;

create view public.google_accounts_public
  with (security_invoker = true) as
  select user_id, google_email, calendar_id, channel_expires_at, connected_at, updated_at
    from public.google_accounts;
revoke all on public.google_accounts_public from anon;
grant select on public.google_accounts_public to authenticated;
