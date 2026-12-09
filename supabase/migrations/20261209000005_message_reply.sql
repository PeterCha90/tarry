-- A user message can comment on one earlier message (an agent bubble): the phone and PC show the quoted bubble above
-- it and the runtime gives its text to the agent as what the user is pointing at.
-- `on delete set null`: deleting or clearing the original must not delete the comment, it just loses its quote.
alter table public.messages add column if not exists reply_to_id uuid references public.messages (id) on delete set null;
