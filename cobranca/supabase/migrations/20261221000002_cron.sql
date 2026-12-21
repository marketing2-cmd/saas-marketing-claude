-- =============================================================================
-- Agendamento (Supabase Cron = pg_cron + pg_net) — substitui o n8n
-- =============================================================================
-- A cada 5 minutos o banco chama a Edge Function `automation-runner`, que:
--   1) planeja as mensagens da régua (public.plan_due_messages)
--   2) envia o lote da fila (simulação / teste / produção)
--
-- Pré-requisito (uma vez, no SQL Editor — NÃO versionar os valores):
--   select vault.create_secret('https://<project-ref>.supabase.co', 'cobranca_project_url');
--   select vault.create_secret('<mesmo valor do secret CRON_SECRET das functions>', 'cobranca_cron_secret');
-- e informe a URL pública do rastreio de cliques:
--   update private.runtime_config set value = 'https://<project-ref>.supabase.co/functions/v1/track-click'
--    where key = 'track_click_base_url';
-- =============================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function private.invoke_automation_runner()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  url    text;
  secret text;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'cobranca_project_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'cobranca_cron_secret';
  if url is null or secret is null then
    raise log 'cobranca: secrets do Vault ausentes (cobranca_project_url / cobranca_cron_secret)';
    return null;
  end if;
  -- não chama a função se tudo estiver pausado e não houver respostas automáticas na fila
  if (select automations_paused from public.settings where id = 1)
     and not exists (select 1 from public.messages where status = 'queued' and kind <> 'reminder') then
    return null;
  end if;
  return net.http_post(
    url := url || '/functions/v1/automation-runner',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
    body := jsonb_build_object('source', 'cron', 'at', now()),
    timeout_milliseconds := 300000
  );
end;
$$;

revoke all on function private.invoke_automation_runner() from public;

select cron.schedule(
  'cobranca-automation-runner',
  '*/5 * * * *',
  $$ select private.invoke_automation_runner(); $$
);

-- limpeza: eventos brutos de webhook com mais de 180 dias
select cron.schedule(
  'cobranca-cleanup',
  '17 3 * * *',
  $$ delete from public.message_events where created_at < now() - interval '180 days'
       and event_type not in ('sent', 'delivered', 'read', 'replied', 'clicked', 'canceled', 'failed'); $$
);
