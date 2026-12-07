-- SQL -> edge function calls authenticate with a Tarry-owned token instead of the service_role key.
--
-- Why: the edge runtime's SUPABASE_SERVICE_ROLE_KEY no longer equals the legacy service_role key that
-- is stored in Vault (the project moved to the new API keys), so every pg_net call from cron and the
-- calendar push trigger got 401 "service role required": reminders were not sent and events created
-- in Tarry never reached Google Calendar. A dedicated token in Vault + an edge-function secret of the
-- same name (INTERNAL_FUNCTION_TOKEN) does not depend on Supabase's key scheme.
--   select vault.create_secret('<random token>', 'internal_function_token');
--   supabase secrets set INTERNAL_FUNCTION_TOKEN=<same token>
-- Until the Vault secret exists the old service_role_key is still sent, so nothing breaks in between.

create or replace function public.internal_function_bearer()
returns text
language sql
security definer
stable
set search_path = ''
as $$
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'internal_function_token' limit 1),
    (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)
  );
$$;
revoke all on function public.internal_function_bearer() from public, anon, authenticated;

create or replace function public.invoke_edge_function(p_path text, p_body jsonb default '{}'::jsonb)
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
  v_key := public.internal_function_bearer();
  if v_url is null or v_key is null then
    return null;  -- secrets not configured yet
  end if;
  return net.http_post(
    url     := rtrim(v_url, '/') || '/functions/v1/' || ltrim(p_path, '/'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body    := p_body,
    timeout_milliseconds := 20000
  );
exception when others then
  raise warning 'invoke_edge_function(%) failed: %', p_path, sqlerrm;
  return null;
end;
$$;
revoke all on function public.invoke_edge_function(text, jsonb) from public, anon, authenticated;
grant execute on function public.invoke_edge_function(text, jsonb) to service_role;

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
  v_key := public.internal_function_bearer();
  if v_url is null or v_key is null then
    return null;  -- secrets not configured yet
  end if;
  return net.http_post(
    url     := rtrim(v_url, '/') || '/functions/v1/send-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
exception when others then
  raise warning 'invoke_send_reminders failed: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.invoke_send_reminders() from public, anon, authenticated;
