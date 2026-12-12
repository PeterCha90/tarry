-- Relay files are now kept 48 hours, not 72. The relay always writes expires_at itself; this only keeps the
-- column's fallback in step with it. Rows already there keep the expiry they were given.
alter table public.file_transfers alter column expires_at set default (now() + interval '48 hours');
