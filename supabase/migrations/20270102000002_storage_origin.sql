-- A chat file is found by its attachment id even after a re-send moved transfer_id.
-- Nullable with no default: released apps insert without it.

alter table public.storage_files add column origin_transfer_id uuid;

comment on column public.storage_files.origin_transfer_id is 'The transfer id the row was created with. Never changes, while transfer_id moves on each re-send.';

create index storage_files_user_origin_transfer_idx on public.storage_files (user_id, origin_transfer_id)
  where origin_transfer_id is not null;
