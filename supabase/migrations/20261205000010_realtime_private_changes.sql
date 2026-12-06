-- The two Postgres Changes channels (`db:{uid}` for clients, `runtime-jobs:{uid}` for the Core runtime) become
-- private channels, so the project can turn off public Realtime access altogether. A private channel may only be
-- joined when a policy on realtime.messages lets the user read its topic. Nothing may be sent on these topics:
-- they only carry table changes, which the tables' own RLS policies already filter.
create policy "own change topics: receive" on realtime.messages
  for select to authenticated
  using (
    realtime.topic() in (
      'db:' || (select auth.uid())::text,
      'runtime-jobs:' || (select auth.uid())::text
    )
    and realtime.messages.extension in ('broadcast', 'presence')
  );
