-- 저장소: getting a file back after the relay has dropped it. The relay keeps a blob for 48 hours; a PC keeps its
-- own copy for good. A device that wants an expired file asks by setting restore_requested_at; a PC that still
-- has the copy uploads it again, points the entry at the new transfer and stamps restored_at.
alter table public.storage_files
  add column restore_requested_at timestamptz,
  add column restored_at timestamptz;

comment on column public.storage_files.restore_requested_at is 'Set by a device asking for the file again; cleared by the PC that uploads its copy.';
comment on column public.storage_files.restored_at is 'When a PC last uploaded its copy again; the relay keeps that upload for 48 hours from here.';
