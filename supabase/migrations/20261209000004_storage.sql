-- 저장소 (Storage): a per-user file drawer with folders nested up to 3 levels deep.
-- The bytes are never kept here: a row names the relay transfer (file_transfers.id) a device uploaded and the
-- file's display metadata. Apps keep their own local copies; the relay drops the blob after 72 hours.

create table public.storage_folders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  -- null = top level (depth 1); deleting a folder deletes its subfolders
  parent_id  uuid references public.storage_folders (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- names are unique per parent (the same name under two different parents is fine)
create unique index storage_folders_user_parent_name_idx
  on public.storage_folders (user_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index storage_folders_user_parent_idx on public.storage_folders (user_id, parent_id);

-- Depth: top level = 1, child = 2, grandchild = 3; 4 is refused. The parent must be the same user's.
-- security definer so the walk and the ownership check hold for any role, whatever RLS lets it see.
create or replace function public.storage_folder_guard_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  depth int := 1;
  cur uuid := new.parent_id;
  p record;
begin
  while cur is not null loop
    select f.user_id, f.parent_id into p from public.storage_folders f where f.id = cur;
    exit when not found; -- the foreign key reports a missing parent
    if p.user_id <> new.user_id then
      raise exception 'storage_folder_parent_owner' using errcode = '42501';
    end if;
    depth := depth + 1;
    cur := p.parent_id;
  end loop;
  if depth > 3 then
    raise exception 'storage_folder_too_deep' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.storage_folder_guard_insert() from public, anon, authenticated;

-- A folder never moves, which also rules out cycles.
create or replace function public.storage_folder_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.parent_id is distinct from old.parent_id then
    raise exception 'storage_folder_parent_immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger storage_folders_guard_insert before insert on public.storage_folders
  for each row execute function public.storage_folder_guard_insert();
create trigger storage_folders_guard_update before update on public.storage_folders
  for each row execute function public.storage_folder_guard_update();

create table public.storage_files (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  -- deleting a folder moves its files to the top level
  folder_id   uuid references public.storage_folders (id) on delete set null,
  -- no foreign key: the file_transfers row is mirrored by the relay a little later and may be cleaned up
  transfer_id uuid not null,
  file_name   text not null check (char_length(btrim(file_name)) between 1 and 255),
  mime_type   text,
  size        bigint not null default 0 check (size >= 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, transfer_id)
);
create index storage_files_user_folder_created_idx on public.storage_files (user_id, folder_id, created_at desc);
create index storage_files_folder_id_idx on public.storage_files (folder_id) where folder_id is not null;

create trigger storage_folders_set_updated_at before update on public.storage_folders
  for each row execute function public.set_updated_at();
create trigger storage_files_set_updated_at before update on public.storage_files
  for each row execute function public.set_updated_at();

-- RLS: owner only; a file's folder must be the caller's
alter table public.storage_folders enable row level security;
alter table public.storage_files enable row level security;

revoke all on public.storage_folders, public.storage_files from anon;
grant select, insert, update, delete on public.storage_folders, public.storage_files to authenticated;

-- a policy on storage_folders that reads storage_folders would recurse, so the parent check goes through a helper
create or replace function public.storage_folder_is_mine(folder uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.storage_folders f where f.id = folder and f.user_id = (select auth.uid()));
$$;
revoke all on function public.storage_folder_is_mine(uuid) from public, anon;
grant execute on function public.storage_folder_is_mine(uuid) to authenticated;

create policy storage_folders_select on public.storage_folders for select to authenticated using (user_id = (select auth.uid()));
create policy storage_folders_insert on public.storage_folders for insert to authenticated with check (
  user_id = (select auth.uid())
  and (parent_id is null or public.storage_folder_is_mine(parent_id))
);
create policy storage_folders_update on public.storage_folders for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy storage_folders_delete on public.storage_folders for delete to authenticated using (user_id = (select auth.uid()));

create policy storage_files_select on public.storage_files for select to authenticated using (user_id = (select auth.uid()));
create policy storage_files_insert on public.storage_files for insert to authenticated with check (
  user_id = (select auth.uid())
  and (folder_id is null or exists (select 1 from public.storage_folders f where f.id = folder_id and f.user_id = (select auth.uid())))
);
create policy storage_files_update on public.storage_files for update to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (folder_id is null or exists (select 1 from public.storage_folders f where f.id = folder_id and f.user_id = (select auth.uid())))
  );
create policy storage_files_delete on public.storage_files for delete to authenticated using (user_id = (select auth.uid()));

-- Realtime (Postgres Changes). The change channels are already authorised per user by migration ..0010 (topic
-- based, not per table), so nothing more is needed there. DELETE events carry user_id via replica identity full.
do $$
declare t text;
begin
  foreach t in array array['storage_folders','storage_files'] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
    execute format('alter table public.%I replica identity full', t);
  end loop;
end $$;
