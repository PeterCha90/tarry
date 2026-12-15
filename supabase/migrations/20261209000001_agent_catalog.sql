-- The runtime publishes its slash commands, skills and MCP servers (names and descriptions only)
-- so the PC and phone apps can autocomplete "/" without asking the runtime.
alter table public.devices add column agent_catalog jsonb;
grant update (agent_catalog) on public.devices to authenticated;
