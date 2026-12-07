-- Users can edit the text of their own messages (chat and 메모장). The server stamps the edit time:
-- a client cannot set, fake or clear `edited_at`, and agent messages (streamed by updates) never get one.
alter table public.messages add column if not exists edited_at timestamptz;

create or replace function public.messages_stamp_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role = 'user' and old.role = 'user' and new.content is distinct from old.content then
    new.edited_at := now();
  else
    new.edited_at := old.edited_at;
  end if;
  return new;
end;
$$;

drop trigger if exists messages_stamp_edit on public.messages;
create trigger messages_stamp_edit
  before update on public.messages
  for each row execute function public.messages_stamp_edit();
