-- A free-text memo on a to-do. Events already carry one (calendar_events.description).
-- Nullable and additive: clients that do not know the column keep working.
alter table public.todos
  add column if not exists memo text check (memo is null or char_length(memo) <= 4000);
