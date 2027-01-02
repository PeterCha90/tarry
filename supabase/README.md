# Tarry Supabase

Migrations, RLS, pgTAP tests. Edge functions live in `supabase/functions/` (written separately).

## Run locally

Requires Docker and the Supabase CLI (>= 2.90).

```sh
supabase start        # API http://127.0.0.1:54321, DB :54322, Studio :54323, Mailpit/Inbucket :54324
supabase db reset     # re-apply all migrations + seed
supabase test db      # pgTAP (supabase/tests/*.sql)
supabase status       # URLs + anon (publishable) / service-role (secret) keys
supabase gen types typescript --local > packages/shared/src/database.types.ts
```

Sign-up emails (confirmation link / OTP) land in the local inbox at http://127.0.0.1:54324.
Auth: email + password with confirmations on, email OTP (6 digits), site_url `http://localhost:1420`,
redirects include `tarry://` and `tarry://**`.

## Secrets

| Where | Name | Purpose |
|---|---|---|
| Vault (DB) | `project_url` | base URL pg_cron calls: local `http://host.docker.internal:54321`, remote `https://<ref>.supabase.co` |
| Vault (DB) | `service_role_key` | bearer for the `send-reminders` edge function |
| Edge function secrets | `RELAY_HMAC_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `RELAY_URL` | `supabase secrets set --env-file ...` (never commit) |

Set the Vault secrets once per database (SQL editor / psql):

```sql
select vault.create_secret('http://host.docker.internal:54321', 'project_url');
select vault.create_secret('<service_role key from `supabase status`>', 'service_role_key');
-- rotate: select vault.update_secret(id, '<new>') from vault.secrets where name = 'service_role_key';
```

Until both exist, the every-minute cron job `send-reminders` (`public.invoke_send_reminders()`) is a silent no-op.
Check runs with `select * from cron.job_run_details order by start_time desc limit 5;`.

## Link and push to a remote project (manual, not done by the agent)

```sh
supabase login
supabase link --project-ref <ref>
supabase db push                 # applies supabase/migrations
# WARNING: it also deploys 20270103000001_pets.sql, which must not reach production before the release gate in
# docs/superpowers/plans/2027-01-02-puppy-switch.md is met (privacy policy effective date, 2027-01-09).
supabase functions deploy        # once functions exist
# then create the two Vault secrets above on the remote DB, and in the dashboard:
#  - Auth > URL config: site_url + redirect URLs (tarry://, tarry://**)
#  - Auth > Email: confirmations on, OTP length 6
#  - Realtime > Settings: disable "Allow public access" so only private channels work
```

## Layout

- `migrations/` schema, RLS, RPCs, realtime, cron, storage (avatars bucket)
- `tests/` pgTAP: RLS isolation, core uniqueness, reminder cap, pairing, realtime topic policy

Schema and RPC notes: `docs/notes/supabase-schema.md`.
