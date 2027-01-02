-- The relay asks which kept blobs nothing points to before it deletes them.

create index if not exists messages_attachment_transfer_ids_idx
  on public.messages using gin (attachment_transfer_ids);
-- the unique (user_id, transfer_id) index does not serve a lookup by transfer_id alone
create index if not exists storage_files_transfer_id_idx on public.storage_files (transfer_id);

create or replace function public.unreferenced_transfers(p_ids uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct i.id
    from unnest(p_ids) as i(id)
   where i.id is not null
     and not exists (select 1 from public.storage_files f where f.transfer_id = i.id)
     and not exists (select 1 from public.messages m where m.attachment_transfer_ids @> array[i.id]);
$$;

revoke all on function public.unreferenced_transfers(uuid[]) from public, anon, authenticated;
grant execute on function public.unreferenced_transfers(uuid[]) to service_role;
