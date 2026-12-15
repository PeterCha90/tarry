-- 메모장 (Notepad): a list of the user's own notes, each a Markdown text document edited in a rich editor on the
-- PC and phone apps. Last write wins, so a note is one row that the apps replace as a whole.

create table public.notepad_notes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  -- Markdown source; the cap keeps one note from bloating the row and the realtime payload
  content    text not null default '' check (char_length(content) <= 200000),
  -- the first 240 characters, so the list can show a preview without loading every full note
  head       text generated always as (left(content, 240)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- the list: this user's notes, newest edit first
create index notepad_notes_user_updated_idx on public.notepad_notes (user_id, updated_at desc);

create trigger notepad_notes_set_updated_at before update on public.notepad_notes
  for each row execute function public.set_updated_at();

-- RLS: owner only
alter table public.notepad_notes enable row level security;

revoke all on public.notepad_notes from anon;
grant select, insert, update, delete on public.notepad_notes to authenticated;

create policy notepad_notes_select on public.notepad_notes for select to authenticated using (user_id = (select auth.uid()));
create policy notepad_notes_insert on public.notepad_notes for insert to authenticated with check (user_id = (select auth.uid()));
create policy notepad_notes_update on public.notepad_notes for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy notepad_notes_delete on public.notepad_notes for delete to authenticated using (user_id = (select auth.uid()));

-- Realtime (Postgres Changes), as for the storage tables: the change channels are already authorised per user,
-- and DELETE events carry user_id via replica identity full.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notepad_notes'
  ) then
    alter publication supabase_realtime add table public.notepad_notes;
  end if;
  alter table public.notepad_notes replica identity full;
end $$;
