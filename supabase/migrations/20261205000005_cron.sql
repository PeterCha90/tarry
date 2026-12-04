-- send-reminders: pg_cron every minute -> pg_net -> edge function.
-- URL and service key come from Vault and are optional: if either secret is missing the job is a no-op.
--   select vault.create_secret('http://host.docker.internal:54321', 'project_url');   -- local
--   select vault.create_secret('<service_role key>', 'service_role_key');
-- See supabase/README.md.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create or replace function public.invoke_send_reminders()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url' limit 1;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key' limit 1;
  if v_url is null or v_key is null then
    return null;  -- secrets not configured yet
  end if;
  return net.http_post(
    url     := rtrim(v_url, '/') || '/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
exception when others then
  raise warning 'invoke_send_reminders failed: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.invoke_send_reminders() from public, anon, authenticated;

select cron.schedule('send-reminders', '* * * * *', 'select public.invoke_send_reminders()');
