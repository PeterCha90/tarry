-- 메모장 (notes-to-self): one pinned conversation per user in which the agent never answers.
--   * conversations.kind: 'chat' (default) or 'notes'
--   * at most one 'notes' conversation per user (unique partial index; clients get-or-create it with ON CONFLICT)
--   * kind never changes after creation
--   * the notes conversation cannot be deleted through delete_conversation (messages can still be cleared by date)
--   * messages.attachment_transfer_ids: file transfers attached to a message that has no job (notes); chat messages
--     keep their attachment ids in the job payload as before

alter table public.conversations
  add column kind text not null default 'chat' check (kind in ('chat', 'notes'));

create unique index conversations_one_notes_per_user on public.conversations (user_id) where kind = 'notes';

create or replace function public.conversations_kind_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.kind is distinct from old.kind then
    raise exception 'conversation_kind_immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger conversations_kind_immutable
  before update on public.conversations
  for each row execute function public.conversations_kind_immutable();

create or replace function public.delete_conversation(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  if exists (
    select 1 from public.conversations
     where id = p_conversation_id and user_id = (select auth.uid()) and kind = 'notes'
  ) then
    raise exception 'notes_conversation_not_deletable' using errcode = '42501';
  end if;
  delete from public.conversations
   where id = p_conversation_id and user_id = (select auth.uid());
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;
  -- messages, ui_surfaces and agent_jobs go away via ON DELETE CASCADE
end;
$$;

alter table public.messages
  add column attachment_transfer_ids uuid[] not null default '{}';
