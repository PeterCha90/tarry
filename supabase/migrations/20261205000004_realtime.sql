-- Postgres Changes publication + private broadcast authorization on topic `user:{uid}`.

do $$
declare t text;
begin
  foreach t in array array[
    'messages','agent_jobs','devices','todos','todo_categories','bookmarks',
    'bookmark_categories','calendar_events','ui_surfaces','file_transfers','conversations'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
    -- DELETE events carry user_id so clients can filter them
    execute format('alter table public.%I replica identity full', t);
  end loop;
end $$;

create policy "user topic: receive" on realtime.messages
  for select to authenticated
  using (
    realtime.topic() = 'user:' || (select auth.uid())::text
    and realtime.messages.extension in ('broadcast', 'presence')
  );

create policy "user topic: send" on realtime.messages
  for insert to authenticated
  with check (
    realtime.topic() = 'user:' || (select auth.uid())::text
    and realtime.messages.extension in ('broadcast', 'presence')
  );
