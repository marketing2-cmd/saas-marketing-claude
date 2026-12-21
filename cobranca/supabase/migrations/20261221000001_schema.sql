-- =============================================================================
-- Cobrança WhatsApp — schema principal
-- =============================================================================
-- Toda a lógica sensível (régua, deduplicação, interrupção após pagamento,
-- pausa geral, permissões de contato) mora AQUI, no banco, para que:
--   * nenhuma credencial da Z-API precise ir para o navegador;
--   * as Edge Functions sejam finas (só fazem HTTP);
--   * as regras possam ser testadas com SQL puro.
--
-- Papéis de usuário (tabela profiles.role):
--   pending  -> cadastrado, sem acesso a nada (padrão)
--   viewer   -> só leitura
--   operator -> cadastra clientes/cobranças, importa planilhas, edita modelos
--   admin    -> tudo + aprova modelos, régua, configurações e usuários
-- O primeiro usuário cadastrado vira admin automaticamente.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to service_role;

-- -----------------------------------------------------------------------------
-- Utilitários
-- -----------------------------------------------------------------------------

-- Normaliza telefone para o formato que a Z-API espera: só dígitos, com DDI.
-- Números brasileiros sem DDI (10 ou 11 dígitos) ganham o 55 na frente.
create or replace function public.normalize_phone(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  d text;
begin
  if p is null then return null; end if;
  d := regexp_replace(p, '\D', '', 'g');
  if d = '' then return null; end if;
  d := regexp_replace(d, '^0+', '');           -- 0xx (operadora/DDD com zero)
  if length(d) in (10, 11) then d := '55' || d; end if;
  if length(d) < 12 or length(d) > 13 then return null; end if;  -- inválido
  return d;
end;
$$;

create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Usuários / papéis
-- -----------------------------------------------------------------------------

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text,
  role        text not null default 'pending'
              check (role in ('pending', 'viewer', 'operator', 'admin')),
  created_at  timestamptz not null default now()
);

create or replace function private.current_app_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select role from public.profiles where id = (select auth.uid())),
    'anonymous'
  );
$$;

create or replace function private.has_role(variadic roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_app_role() = any (roles);
$$;

grant usage on schema private to authenticated;
revoke all on all functions in schema private from public;
grant execute on function private.current_app_role() to authenticated, service_role;
grant execute on function private.has_role(text[]) to authenticated, service_role;

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    -- primeiro usuário do sistema vira admin; os demais nascem sem acesso
    case when exists (select 1 from public.profiles) then 'pending' else 'admin' end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Impede que um usuário altere o próprio papel ou que alguém tire o último admin
create or replace function private.guard_profile_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role is distinct from old.role then
    if (select auth.uid()) is not null and not private.has_role('admin') then
      raise exception 'Apenas administradores podem alterar papéis';
    end if;
    if old.role = 'admin'
       and (select count(*) from public.profiles where role = 'admin') <= 1 then
      raise exception 'O sistema precisa de pelo menos um administrador';
    end if;
  end if;
  return new;
end;
$$;

create trigger profiles_guard_role
  before update on public.profiles
  for each row execute function private.guard_profile_role();

-- -----------------------------------------------------------------------------
-- Configurações (linha única)
-- -----------------------------------------------------------------------------

create table public.settings (
  id                          int primary key default 1 check (id = 1),
  company_name                text not null default 'Minha Empresa',
  -- número (humano) que o cliente deve chamar para conversar
  human_contact_phone         text not null default '',
  timezone                    text not null default 'America/Sao_Paulo',

  -- Botão "pausar todas as automações"
  automations_paused          boolean not null default true,
  paused_reason               text,
  paused_at                   timestamptz,
  paused_by                   uuid references auth.users (id),

  -- simulation: nada sai da plataforma (padrão)
  -- test:       só envia de verdade para os números da whitelist
  -- live:       envia para clientes (exige também o secret ZAPI_LIVE_ENABLED=true)
  send_mode                   text not null default 'simulation'
                              check (send_mode in ('simulation', 'test', 'live')),
  test_phone_whitelist        text[] not null default '{}',
  -- marcado pelo admin depois de validar regras/políticas; exigido para 'live'
  policy_validated            boolean not null default false,
  policy_validated_at         timestamptz,
  policy_validated_by         uuid references auth.users (id),

  -- janela global de envio (horário local do timezone acima)
  window_start                time not null default '09:00',
  window_end                  time not null default '18:00',
  allowed_weekdays            int[] not null default '{1,2,3,4,5}',  -- ISO: 1=seg ... 7=dom

  max_messages_per_customer_day int not null default 1 check (max_messages_per_customer_day between 1 and 5),
  daily_send_limit            int not null default 300 check (daily_send_limit > 0),
  -- intervalo entre envios (segundos) para reduzir risco de bloqueio na API não oficial
  min_seconds_between_sends   int not null default 4 check (min_seconds_between_sends between 1 and 120),
  batch_size                  int not null default 15 check (batch_size between 1 and 50),

  use_buttons                 boolean not null default false,
  auto_reply_enabled          boolean not null default true,
  auto_reply_text             text not null default
    'Olá! Este número é exclusivo para avisos automáticos de cobrança e não recebe mensagens. Para falar com nossa equipe, chame no WhatsApp {{numero_atendimento}}. Para não receber mais avisos, responda SAIR.',
  opt_out_keywords            text[] not null default '{sair,parar,stop,cancelar,descadastrar}',
  opt_out_confirmation_text   text not null default
    'Pronto, você não receberá mais avisos automáticos neste número. Se precisar, fale com nossa equipe: {{numero_atendimento}}.',
  paid_keywords               text[] not null default '{ja paguei,já paguei,paguei}',
  paid_claim_reply_text       text not null default
    'Obrigado pelo aviso! Vamos conferir o pagamento e pausamos os lembretes desta cobrança. Dúvidas: {{numero_atendimento}}.',

  updated_at                  timestamptz not null default now(),
  constraint live_requires_validation
    check (send_mode <> 'live' or policy_validated)
);

insert into public.settings (id) values (1);

create trigger settings_touch before update on public.settings
  for each row execute function private.touch_updated_at();

-- Registra quem pausou / validou e normaliza a whitelist
create or replace function private.settings_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.automations_paused and not old.automations_paused then
    new.paused_at := now();
    new.paused_by := (select auth.uid());
  elsif not new.automations_paused then
    new.paused_reason := null;
  end if;

  if new.policy_validated and not old.policy_validated then
    new.policy_validated_at := now();
    new.policy_validated_by := (select auth.uid());
  elsif not new.policy_validated then
    new.policy_validated_at := null;
    new.policy_validated_by := null;
  end if;

  select coalesce(array_agg(distinct n) filter (where n is not null), '{}')
    into new.test_phone_whitelist
    from unnest(new.test_phone_whitelist) as w(raw),
         lateral public.normalize_phone(w.raw) as n;

  return new;
end;
$$;

create trigger settings_before_update before update on public.settings
  for each row execute function private.settings_before_update();

-- -----------------------------------------------------------------------------
-- Clientes e permissões de contato
-- -----------------------------------------------------------------------------

create table public.customers (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (length(trim(name)) > 0),
  document           text,                       -- CPF/CNPJ (só dígitos)
  external_code      text,                       -- código do cliente no sistema de origem
  email              text,
  phone              text,                       -- normalizado (5511999999999)
  phone_raw          text,
  notes              text,

  -- Permissão de contato (LGPD): sem opt-in, nenhuma mensagem é planejada
  whatsapp_opt_in    boolean not null default false,
  opt_in_at          timestamptz,
  opt_in_source      text,                       -- ex.: "contrato", "formulário", "planilha 2026-12"
  do_not_contact     boolean not null default false,
  do_not_contact_reason text,
  automation_paused  boolean not null default false,

  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create unique index customers_document_key on public.customers (document) where document is not null;
create unique index customers_external_code_key on public.customers (external_code) where external_code is not null;
create index customers_phone_idx on public.customers (phone);
create index customers_name_idx on public.customers (lower(name));

create trigger customers_touch before update on public.customers
  for each row execute function private.touch_updated_at();

create or replace function private.customers_normalize()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.phone_raw is distinct from old.phone_raw
     or new.phone is distinct from old.phone then
    new.phone_raw := coalesce(new.phone_raw, new.phone);
    new.phone := public.normalize_phone(coalesce(new.phone, new.phone_raw));
  end if;
  new.document := nullif(regexp_replace(coalesce(new.document, ''), '\D', '', 'g'), '');
  new.external_code := nullif(trim(coalesce(new.external_code, '')), '');
  new.name := trim(new.name);
  if new.whatsapp_opt_in and (tg_op = 'INSERT' or not old.whatsapp_opt_in) then
    new.opt_in_at := coalesce(new.opt_in_at, now());
  elsif not new.whatsapp_opt_in then
    new.opt_in_at := null;
  end if;
  return new;
end;
$$;

create trigger customers_normalize before insert or update on public.customers
  for each row execute function private.customers_normalize();

-- Histórico de permissões de contato (auditoria)
create table public.contact_consent_log (
  id           bigint generated always as identity primary key,
  customer_id  uuid not null references public.customers (id) on delete cascade,
  action       text not null check (action in ('opt_in', 'opt_out', 'block', 'unblock', 'pause', 'resume')),
  source       text,
  notes        text,
  created_by   uuid references auth.users (id),
  created_at   timestamptz not null default now()
);
create index contact_consent_log_customer_idx on public.contact_consent_log (customer_id, created_at desc);

create or replace function private.customers_log_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if new.whatsapp_opt_in then
      insert into public.contact_consent_log (customer_id, action, source, created_by)
      values (new.id, 'opt_in', new.opt_in_source, uid);
    end if;
    return new;
  end if;

  if new.whatsapp_opt_in is distinct from old.whatsapp_opt_in then
    insert into public.contact_consent_log (customer_id, action, source, created_by)
    values (new.id, case when new.whatsapp_opt_in then 'opt_in' else 'opt_out' end,
            new.opt_in_source, uid);
  end if;
  if new.do_not_contact is distinct from old.do_not_contact then
    insert into public.contact_consent_log (customer_id, action, notes, created_by)
    values (new.id, case when new.do_not_contact then 'block' else 'unblock' end,
            new.do_not_contact_reason, uid);
  end if;
  if new.automation_paused is distinct from old.automation_paused then
    insert into public.contact_consent_log (customer_id, action, created_by)
    values (new.id, case when new.automation_paused then 'pause' else 'resume' end, uid);
  end if;
  return new;
end;
$$;

create trigger customers_log_consent after insert or update on public.customers
  for each row execute function private.customers_log_consent();

-- -----------------------------------------------------------------------------
-- Cobranças (títulos)
-- -----------------------------------------------------------------------------

create table public.invoices (
  id                 uuid primary key default gen_random_uuid(),
  customer_id        uuid not null references public.customers (id) on delete cascade,
  description        text,
  amount             numeric(12, 2) not null check (amount >= 0),
  due_date           date not null,
  -- open: em aberto (vencida ou não — "vencida" é calculado pela data)
  status             text not null default 'open'
                     check (status in ('open', 'paid', 'canceled', 'renegotiated')),
  paid_at            timestamptz,
  paid_amount        numeric(12, 2),
  payment_link       text,
  external_ref       text,                       -- nº do título/boleto na origem
  -- cliente respondeu "já paguei": pausa a régua até alguém conferir
  payment_claimed_at timestamptz,
  automation_paused  boolean not null default false,
  notes              text,
  import_batch_id    uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create unique index invoices_external_ref_key on public.invoices (external_ref) where external_ref is not null;
create index invoices_customer_idx on public.invoices (customer_id);
create index invoices_open_due_idx on public.invoices (due_date) where status = 'open';

create trigger invoices_touch before update on public.invoices
  for each row execute function private.touch_updated_at();

create or replace function private.invoices_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.external_ref := nullif(trim(coalesce(new.external_ref, '')), '');
  if new.status = 'paid' then
    new.paid_at := coalesce(new.paid_at, now());
    new.paid_amount := coalesce(new.paid_amount, new.amount);
  elsif new.status = 'open' then
    new.paid_at := null;
    new.paid_amount := null;
  end if;
  return new;
end;
$$;

create trigger invoices_before_write before insert or update on public.invoices
  for each row execute function private.invoices_before_write();

-- -----------------------------------------------------------------------------
-- Modelos de mensagem
-- -----------------------------------------------------------------------------
-- Variáveis disponíveis: {{nome}} {{primeiro_nome}} {{valor}} {{vencimento}}
-- {{dias_atraso}} {{dias_para_vencer}} {{descricao}} {{link_pagamento}}
-- {{numero_atendimento}} {{empresa}} {{codigo}}
-- Só modelos com status 'approved' podem ser usados pela régua. Editar o texto
-- de um modelo aprovado o devolve para 'draft' (precisa de nova aprovação).

create table public.message_templates (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  body         text not null check (length(body) between 1 and 4000),
  -- botões opcionais: [{"id":"pagar","label":"Pagar agora","type":"URL","url":"{{link_pagamento}}"},
  --                    {"id":"ja_paguei","label":"Já paguei","type":"REPLY"}]
  buttons      jsonb not null default '[]'::jsonb check (jsonb_typeof(buttons) = 'array'),
  status       text not null default 'draft' check (status in ('draft', 'approved', 'archived')),
  approved_by  uuid references auth.users (id),
  approved_at  timestamptz,
  created_by   uuid references auth.users (id) default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create trigger message_templates_touch before update on public.message_templates
  for each row execute function private.touch_updated_at();

create or replace function private.templates_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status = 'approved' and old.status = 'approved'
     and (new.body is distinct from old.body or new.buttons is distinct from old.buttons) then
    new.status := 'draft';                     -- conteúdo mudou: volta para rascunho
  end if;

  if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then
    if (select auth.uid()) is not null and not private.has_role('admin') then
      raise exception 'Apenas administradores podem aprovar modelos';
    end if;
    new.approved_by := (select auth.uid());
    new.approved_at := now();
  elsif new.status <> 'approved' then
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end;
$$;

create trigger message_templates_guard before insert or update on public.message_templates
  for each row execute function private.templates_guard();

-- -----------------------------------------------------------------------------
-- Régua de automação
-- -----------------------------------------------------------------------------
-- Cada etapa dispara quando (hoje - vencimento) = offset_days
--   offset_days < 0 -> antes do vencimento (ex.: -3 = 3 dias antes)
--   offset_days = 0 -> no dia
--   offset_days > 0 -> depois (atraso)
-- tolerance_days permite "recuperar" uma etapa que caiu num dia/horário sem envio
-- (fim de semana, automação pausada) — nunca envia em duplicidade.
--
-- Condições (relativas à etapa anterior, depends_on_rule_id):
--   always               sempre envia
--   prev_sent            etapa anterior foi enviada
--   prev_not_delivered   anterior não foi entregue
--   prev_delivered_not_read  entregue mas não lida
--   prev_not_read        anterior não foi lida ("não abriu a mensagem")
--   prev_read            anterior foi lida ("abriu a mensagem")
--   prev_read_no_click   leu mas não clicou/respondeu
--   prev_clicked         clicou no link/botão
--   prev_not_clicked     não clicou no link/botão
--   prev_no_reply        não respondeu
--   prev_replied         respondeu
-- A condição só é avaliada depois de wait_hours desde o envio da etapa anterior.

create table public.automation_rules (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  active              boolean not null default false,
  sort_order          int not null default 0,
  offset_days         int not null check (offset_days between -60 and 365),
  tolerance_days      int not null default 2 check (tolerance_days between 0 and 30),
  template_id         uuid not null references public.message_templates (id),
  send_time_start     time not null default '09:00',
  send_time_end       time not null default '18:00',
  weekdays            int[] not null default '{1,2,3,4,5}',
  condition_type      text not null default 'always' check (condition_type in (
                        'always', 'prev_sent', 'prev_not_delivered', 'prev_delivered_not_read',
                        'prev_not_read', 'prev_read', 'prev_read_no_click', 'prev_clicked',
                        'prev_not_clicked', 'prev_no_reply', 'prev_replied')),
  depends_on_rule_id  uuid references public.automation_rules (id) on delete restrict,
  wait_hours          int not null default 0 check (wait_hours between 0 and 720),
  min_amount          numeric(12, 2),
  max_amount          numeric(12, 2),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint condition_needs_previous
    check (condition_type = 'always' or depends_on_rule_id is not null),
  constraint not_self_dependent check (depends_on_rule_id is distinct from id),
  constraint valid_window check (send_time_start < send_time_end)
);

create trigger automation_rules_touch before update on public.automation_rules
  for each row execute function private.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Mensagens (fila + histórico) e eventos
-- -----------------------------------------------------------------------------

create table public.messages (
  id                  uuid primary key default gen_random_uuid(),
  kind                text not null default 'reminder'
                      check (kind in ('reminder', 'auto_reply', 'opt_out_confirmation', 'paid_claim_reply', 'test')),
  invoice_id          uuid references public.invoices (id) on delete set null,
  customer_id         uuid references public.customers (id) on delete set null,
  rule_id             uuid references public.automation_rules (id) on delete set null,
  template_id         uuid references public.message_templates (id) on delete set null,
  phone               text not null,
  body                text not null,
  buttons             jsonb not null default '[]'::jsonb,
  -- Bloqueio de duplicidade: uma etapa da régua dispara no máximo 1x por cobrança
  -- (chave = cobrança:etapa:modo, para a simulação não consumir o envio real)
  dedupe_key          text unique,
  body_hash           text generated always as (md5(phone || '|' || body)) stored,
  click_token         text unique default encode(extensions.gen_random_bytes(12), 'hex'),
  mode                text check (mode in ('simulation', 'test', 'live')),
  status              text not null default 'queued' check (status in (
                        'queued', 'sending', 'sent', 'delivered', 'read', 'replied',
                        'failed', 'skipped', 'canceled')),
  status_reason       text,
  provider_message_id text,
  provider_zaap_id    text,
  attempts            int not null default 0,
  scheduled_for       timestamptz not null default now(),
  sent_at             timestamptz,
  delivered_at        timestamptz,
  read_at             timestamptz,
  clicked_at          timestamptz,
  replied_at          timestamptz,
  button_reply_id     text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index messages_queue_idx on public.messages (scheduled_for) where status = 'queued';
create index messages_invoice_idx on public.messages (invoice_id, rule_id);
create index messages_customer_idx on public.messages (customer_id, created_at desc);
create index messages_phone_idx on public.messages (phone, created_at desc);
create index messages_provider_idx on public.messages (provider_message_id) where provider_message_id is not null;
create index messages_hash_idx on public.messages (body_hash, created_at desc);

create trigger messages_touch before update on public.messages
  for each row execute function private.touch_updated_at();

create table public.message_events (
  id          bigint generated always as identity primary key,
  message_id  uuid references public.messages (id) on delete cascade,
  event_type  text not null,   -- queued, sent, delivered, read, clicked, replied, failed, skipped, canceled, simulated_*
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index message_events_message_idx on public.message_events (message_id, created_at);

create table public.inbound_messages (
  id                  bigint generated always as identity primary key,
  phone               text not null,
  customer_id         uuid references public.customers (id) on delete set null,
  related_message_id  uuid references public.messages (id) on delete set null,
  text                text,
  button_id           text,
  provider_message_id text unique,
  action_taken        text,     -- opt_out | paid_claim | auto_reply | none
  payload             jsonb not null default '{}'::jsonb,
  received_at         timestamptz not null default now()
);
create index inbound_messages_phone_idx on public.inbound_messages (phone, received_at desc);

create table public.import_batches (
  id            uuid primary key default gen_random_uuid(),
  file_name     text,
  rows_total    int not null default 0,
  customers_created int not null default 0,
  customers_updated int not null default 0,
  invoices_created  int not null default 0,
  invoices_updated  int not null default 0,
  rows_error    int not null default 0,
  errors        jsonb not null default '[]'::jsonb,
  created_by    uuid references auth.users (id) default auth.uid(),
  created_at    timestamptz not null default now()
);

alter table public.invoices
  add constraint invoices_import_batch_fk foreign key (import_batch_id)
  references public.import_batches (id) on delete set null;

create table public.automation_runs (
  id           bigint generated always as identity primary key,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  mode         text,
  planned      int not null default 0,
  sent         int not null default 0,
  skipped      int not null default 0,
  failed       int not null default 0,
  note         text
);

-- -----------------------------------------------------------------------------
-- Interrupção automática após pagamento
-- -----------------------------------------------------------------------------
-- Quando a cobrança deixa de estar 'open' (paga, cancelada, renegociada) ou é
-- pausada, toda mensagem ainda na fila é cancelada imediatamente.

create or replace function private.invoices_stop_queue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason text;
begin
  if new.status <> 'open' and old.status = 'open' then
    reason := 'invoice_' || new.status;
  elsif new.automation_paused and not old.automation_paused then
    reason := 'invoice_paused';
  elsif new.payment_claimed_at is not null and old.payment_claimed_at is null then
    reason := 'payment_claimed';
  else
    return new;
  end if;

  with c as (
    update public.messages
       set status = 'canceled', status_reason = reason
     where invoice_id = new.id and status = 'queued'
     returning id
  )
  insert into public.message_events (message_id, event_type, detail)
  select id, 'canceled', jsonb_build_object('reason', reason) from c;
  return new;
end;
$$;

create trigger invoices_stop_queue after update on public.invoices
  for each row execute function private.invoices_stop_queue();

create or replace function private.customers_stop_queue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason text;
begin
  if (new.do_not_contact and not old.do_not_contact) then reason := 'customer_blocked';
  elsif (not new.whatsapp_opt_in and old.whatsapp_opt_in) then reason := 'customer_opt_out';
  elsif (new.automation_paused and not old.automation_paused) then reason := 'customer_paused';
  elsif (new.phone is distinct from old.phone) then reason := 'phone_changed';
  else return new;
  end if;

  with c as (
    update public.messages
       set status = 'canceled', status_reason = reason
     where customer_id = new.id and status = 'queued'
     returning id
  )
  insert into public.message_events (message_id, event_type, detail)
  select id, 'canceled', jsonb_build_object('reason', reason) from c;
  return new;
end;
$$;

create trigger customers_stop_queue after update on public.customers
  for each row execute function private.customers_stop_queue();

-- -----------------------------------------------------------------------------
-- Renderização de modelos
-- -----------------------------------------------------------------------------

create or replace function private.format_brl(v numeric)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'R$ ' || replace(replace(replace(to_char(coalesce(v, 0), 'FM999G999G990D00'),
         ',', '#'), '.', ','), '#', '.');
$$;

create or replace function private.render_text(
  tpl text, inv public.invoices, cust public.customers, s public.settings,
  link text, today date
)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  r text := coalesce(tpl, '');
  days int := case when inv.id is null then 0 else today - inv.due_date end;
begin
  r := replace(r, '{{nome}}', coalesce(cust.name, ''));
  r := replace(r, '{{primeiro_nome}}', coalesce(split_part(cust.name, ' ', 1), ''));
  r := replace(r, '{{codigo}}', coalesce(cust.external_code, ''));
  r := replace(r, '{{valor}}', private.format_brl(inv.amount));
  r := replace(r, '{{vencimento}}', coalesce(to_char(inv.due_date, 'DD/MM/YYYY'), ''));
  r := replace(r, '{{dias_atraso}}', greatest(days, 0)::text);
  r := replace(r, '{{dias_para_vencer}}', greatest(-days, 0)::text);
  r := replace(r, '{{descricao}}', coalesce(inv.description, ''));
  r := replace(r, '{{link_pagamento}}', coalesce(link, ''));
  r := replace(r, '{{numero_atendimento}}', coalesce(s.human_contact_phone, ''));
  r := replace(r, '{{empresa}}', coalesce(s.company_name, ''));
  return r;
end;
$$;

-- URL pública da função de rastreio de cliques (configurada no setup)
create table private.runtime_config (
  key   text primary key,
  value text not null
);
insert into private.runtime_config (key, value)
values ('track_click_base_url', '')
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- Planejador da régua: decide QUEM recebe O QUÊ, sem enviar nada.
-- Chamado pela Edge Function automation-runner (via cron).
-- -----------------------------------------------------------------------------

create or replace function public.plan_due_messages(p_now timestamptz default now())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s          public.settings;
  local_ts   timestamp;
  today      date;
  now_time   time;
  dow        int;
  rule       record;
  cand       record;
  prev       public.messages;
  cond_ok    boolean;
  link       text;
  track_base text;
  new_id     uuid;
  planned    int := 0;
  sent_today int;
begin
  select * into s from public.settings where id = 1;
  if s.automations_paused then
    return 0;
  end if;

  local_ts := p_now at time zone s.timezone;
  today    := local_ts::date;
  now_time := local_ts::time;
  dow      := extract(isodow from local_ts)::int;

  if not (dow = any (s.allowed_weekdays))
     or now_time < s.window_start or now_time >= s.window_end then
    return 0;
  end if;

  select nullif(value, '') into track_base
    from private.runtime_config where key = 'track_click_base_url';

  for rule in
    select r.*, t.body as tpl_body, t.buttons as tpl_buttons
      from public.automation_rules r
      join public.message_templates t on t.id = r.template_id and t.status = 'approved'
     where r.active
       and dow = any (r.weekdays)
       and now_time >= r.send_time_start and now_time < r.send_time_end
     order by r.offset_days, r.sort_order
  loop
    for cand in
      select i as inv, c as cust, i.id as invoice_id, c.id as customer_id, c.phone
        from public.invoices i
        join public.customers c on c.id = i.customer_id
       where i.status = 'open'
         and not i.automation_paused
         and i.payment_claimed_at is null
         and (today - i.due_date) between rule.offset_days and rule.offset_days + rule.tolerance_days
         and (rule.min_amount is null or i.amount >= rule.min_amount)
         and (rule.max_amount is null or i.amount <= rule.max_amount)
         and c.whatsapp_opt_in
         and not c.do_not_contact
         and not c.automation_paused
         and c.phone is not null
         -- no modo teste só planeja para os números da whitelist
         and (s.send_mode <> 'test' or c.phone = any (s.test_phone_whitelist))
         -- dedupe: esta etapa ainda não foi planejada para esta cobrança (neste modo)
         and not exists (select 1 from public.messages m
                          where m.dedupe_key = i.id::text || ':' || rule.id::text || ':' || s.send_mode)
         -- não volta atrás: se uma etapa posterior já saiu, não manda a anterior
         and not exists (select 1 from public.messages m
                           join public.automation_rules r2 on r2.id = m.rule_id
                          where m.invoice_id = i.id
                            and m.mode = s.send_mode
                            and r2.offset_days > rule.offset_days
                            and m.status not in ('skipped', 'canceled'))
       order by i.due_date
    loop
      -- condição da régua (abriu? clicou? respondeu?)
      cond_ok := true;
      if rule.condition_type <> 'always' then
        select * into prev from public.messages m
         where m.invoice_id = cand.invoice_id and m.rule_id = rule.depends_on_rule_id
           and m.mode = s.send_mode
           and m.status in ('sent', 'delivered', 'read', 'replied')
         order by m.created_at desc limit 1;

        if prev.id is null or prev.sent_at is null
           or p_now < prev.sent_at + make_interval(hours => rule.wait_hours) then
          cond_ok := false;
        else
          cond_ok := case rule.condition_type
            when 'prev_sent'               then true
            when 'prev_not_delivered'      then prev.delivered_at is null and prev.read_at is null
            when 'prev_delivered_not_read' then (prev.delivered_at is not null) and prev.read_at is null
            when 'prev_not_read'           then prev.read_at is null
            when 'prev_read'               then prev.read_at is not null
            when 'prev_read_no_click'      then prev.read_at is not null and prev.clicked_at is null and prev.replied_at is null
            when 'prev_clicked'            then prev.clicked_at is not null
            when 'prev_not_clicked'        then prev.clicked_at is null
            when 'prev_no_reply'           then prev.replied_at is null
            when 'prev_replied'            then prev.replied_at is not null
            else false
          end;
        end if;
      end if;
      continue when not cond_ok;

      -- limite de mensagens por cliente por dia (bloqueio de excesso)
      select count(*) into sent_today
        from public.messages m
       where m.customer_id = cand.customer_id
         and m.kind = 'reminder'
         and m.mode = s.send_mode
         and m.status not in ('skipped', 'canceled', 'failed')
         and (m.created_at at time zone s.timezone)::date = today;
      continue when sent_today >= s.max_messages_per_customer_day;

      new_id := gen_random_uuid();
      insert into public.messages (id, kind, invoice_id, customer_id, rule_id, template_id,
                                   phone, body, buttons, dedupe_key, mode, scheduled_for)
      values (new_id, 'reminder', cand.invoice_id, cand.customer_id, rule.id, rule.template_id,
              cand.phone, '', '[]'::jsonb,
              cand.invoice_id::text || ':' || rule.id::text || ':' || s.send_mode, s.send_mode, p_now)
      on conflict (dedupe_key) do nothing;
      continue when not found;

      -- link de pagamento rastreado (para saber se o cliente "clicou")
      link := (cand.inv).payment_link;
      if link is not null and track_base is not null then
        select track_base || '?t=' || m.click_token into link
          from public.messages m where m.id = new_id;
      end if;

      update public.messages m
         set body = private.render_text(rule.tpl_body, cand.inv, cand.cust, s, link, today),
             buttons = coalesce((
               select jsonb_agg(
                        jsonb_set(b, '{url}',
                          to_jsonb(private.render_text(b ->> 'url', cand.inv, cand.cust, s, link, today)))
                        - case when b ? 'url' then '' else 'url' end)
                 from jsonb_array_elements(rule.tpl_buttons) b
                where (b ->> 'type') <> 'URL' or coalesce(link, '') <> ''
             ), '[]'::jsonb)
       where m.id = new_id;

      -- bloqueio extra: mesmo texto para o mesmo número nas últimas 24h
      if exists (select 1 from public.messages m2, public.messages m
                  where m.id = new_id and m2.id <> new_id
                    and m2.body_hash = m.body_hash
                    and m2.created_at > p_now - interval '24 hours'
                    and m2.status not in ('skipped', 'canceled', 'failed')) then
        update public.messages set status = 'skipped', status_reason = 'duplicate_content_24h'
         where id = new_id;
        insert into public.message_events (message_id, event_type, detail)
        values (new_id, 'skipped', '{"reason":"duplicate_content_24h"}');
        continue;
      end if;

      insert into public.message_events (message_id, event_type, detail)
      values (new_id, 'queued', jsonb_build_object('rule', rule.name));
      planned := planned + 1;
    end loop;
  end loop;

  return planned;
end;
$$;

-- -----------------------------------------------------------------------------
-- Reserva de mensagens para envio, com revalidação no último instante.
-- Qualquer motivo para não enviar (pago, pausado, opt-out, fora da janela,
-- fora da whitelist no modo teste) cancela/pula a mensagem aqui.
-- -----------------------------------------------------------------------------

create or replace function public.claim_messages_for_sending(
  p_limit int default null, p_live_secret_enabled boolean default false,
  p_only_id uuid default null   -- usado pelo webhook para enviar só a resposta automática
)
returns table (id uuid, phone text, body text, buttons jsonb, mode text, kind text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  s         public.settings;
  local_ts  timestamp;
  m         record;
  reason    text;
  sent_today int;
  lim       int;
  eff_mode  text;
begin
  select * into s from public.settings where id = 1;
  local_ts := now() at time zone s.timezone;
  lim := coalesce(p_limit, s.batch_size);

  -- modo efetivo: 'live' só vale com validação no banco E secret no servidor
  eff_mode := s.send_mode;
  if eff_mode = 'live' and not (s.policy_validated and p_live_secret_enabled) then
    eff_mode := 'blocked_live';
  end if;

  -- mensagens presas em 'sending' (função caiu no meio do envio): não reenvia
  -- para não arriscar duplicidade; marca como falha para revisão manual
  with stuck as (
    update public.messages x set status = 'failed', status_reason = 'unknown_send_state'
     where x.status = 'sending' and x.updated_at < now() - interval '15 minutes'
     returning x.id
  )
  insert into public.message_events (message_id, event_type, detail)
  select stuck.id, 'failed', '{"reason":"unknown_send_state"}'::jsonb from stuck;

  select count(*) into sent_today from public.messages x
   where x.sent_at is not null and (x.sent_at at time zone s.timezone)::date = local_ts::date
     and x.mode = s.send_mode;

  for m in
    select x.*, i.status as inv_status, i.automation_paused as inv_paused,
           i.payment_claimed_at, c.whatsapp_opt_in, c.do_not_contact,
           c.automation_paused as cust_paused, c.phone as cust_phone
      from public.messages x
      left join public.invoices i on i.id = x.invoice_id
      left join public.customers c on c.id = x.customer_id
     where x.status = 'queued' and x.scheduled_for <= now()
       and (p_only_id is null or x.id = p_only_id)
     order by x.scheduled_for
     limit lim
     for update of x skip locked
  loop
    reason := null;
    if m.mode is not null and m.mode <> s.send_mode then
      reason := 'mode_changed';
    elsif m.scheduled_for < now() - interval '12 hours' then
      reason := 'expired';
    elsif m.kind = 'reminder' then
      if s.automations_paused then reason := 'automations_paused';
      elsif m.inv_status is distinct from 'open' then reason := 'invoice_not_open';
      elsif m.inv_paused or m.payment_claimed_at is not null then reason := 'invoice_paused';
      elsif not coalesce(m.whatsapp_opt_in, false) then reason := 'no_opt_in';
      elsif m.do_not_contact then reason := 'do_not_contact';
      elsif m.cust_paused then reason := 'customer_paused';
      elsif m.cust_phone is distinct from m.phone then reason := 'phone_changed';
      elsif not (extract(isodow from local_ts)::int = any (s.allowed_weekdays))
            or local_ts::time < s.window_start or local_ts::time >= s.window_end then
        reason := 'outside_window';
      end if;
    end if;

    if reason is null and eff_mode = 'blocked_live' then
      reason := 'live_not_enabled_on_server';   -- temporário: aguarda o secret
    end if;
    if reason is null and eff_mode = 'test' and not (m.phone = any (s.test_phone_whitelist)) then
      reason := 'not_in_test_whitelist';
    end if;
    if reason is null and sent_today >= s.daily_send_limit then
      reason := 'daily_limit_reached';
    end if;

    if reason in ('automations_paused', 'outside_window', 'daily_limit_reached',
                  'live_not_enabled_on_server') then
      -- motivo temporário: deixa na fila para a próxima janela, sem perder o dedupe
      continue;
    elsif reason in ('mode_changed', 'expired') then
      -- libera a chave de dedupe: a régua pode replanejar se ainda estiver no prazo
      update public.messages set status = 'canceled', status_reason = reason, dedupe_key = null
       where messages.id = m.id;
      insert into public.message_events (message_id, event_type, detail)
      values (m.id, 'canceled', jsonb_build_object('reason', reason));
      continue;
    elsif reason in ('invoice_not_open', 'invoice_paused', 'no_opt_in', 'do_not_contact',
                     'customer_paused', 'phone_changed') then
      update public.messages set status = 'canceled', status_reason = reason where messages.id = m.id;
      insert into public.message_events (message_id, event_type, detail)
      values (m.id, 'canceled', jsonb_build_object('reason', reason));
      continue;
    elsif reason is not null then
      update public.messages set status = 'skipped', status_reason = reason
       where messages.id = m.id;
      insert into public.message_events (message_id, event_type, detail)
      values (m.id, 'skipped', jsonb_build_object('reason', reason, 'mode', s.send_mode));
      continue;
    end if;

    update public.messages
       set status = 'sending', mode = eff_mode, attempts = attempts + 1
     where messages.id = m.id;
    sent_today := sent_today + 1;

    id := m.id; phone := m.phone; body := m.body; buttons := m.buttons;
    mode := eff_mode; kind := m.kind;
    return next;
  end loop;
end;
$$;

-- Resultado do envio (chamado pela Edge Function depois do HTTP para a Z-API)
create or replace function public.record_send_result(
  p_message_id uuid, p_ok boolean, p_provider_message_id text default null,
  p_zaap_id text default null, p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.messages;
begin
  select * into m from public.messages where id = p_message_id for update;
  if m.id is null then return; end if;

  if p_ok then
    update public.messages
       set status = 'sent', sent_at = now(), provider_message_id = p_provider_message_id,
           provider_zaap_id = p_zaap_id, status_reason = null
     where id = p_message_id;
    insert into public.message_events (message_id, event_type, detail)
    values (p_message_id, 'sent', jsonb_build_object('mode', m.mode, 'provider_id', p_provider_message_id));
  else
    -- até 3 tentativas, com espera crescente
    if m.attempts < 3 then
      update public.messages
         set status = 'queued', status_reason = left(p_error, 500),
             scheduled_for = now() + make_interval(mins => 5 * m.attempts)
       where id = p_message_id;
    else
      update public.messages set status = 'failed', status_reason = left(p_error, 500)
       where id = p_message_id;
    end if;
    insert into public.message_events (message_id, event_type, detail)
    values (p_message_id, 'failed', jsonb_build_object('error', left(p_error, 500), 'attempt', m.attempts));
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Status vindos do webhook (entregue / lida) e cliques
-- -----------------------------------------------------------------------------

create or replace function private.status_rank(st text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case st when 'queued' then 0 when 'sending' then 1 when 'sent' then 2
                 when 'delivered' then 3 when 'read' then 4 when 'replied' then 5 else -1 end;
$$;

create or replace function public.register_message_status(
  p_provider_ids text[], p_status text, p_at timestamptz default now(), p_payload jsonb default '{}'::jsonb
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  st  text := lower(p_status);
  m   record;
  n   int := 0;
  new_status text;
begin
  new_status := case
    when st in ('received', 'delivered', 'delivery_ack') then 'delivered'
    when st in ('read', 'played', 'viewed') then 'read'
    when st = 'sent' then 'sent'
    else null end;
  if new_status is null then return 0; end if;

  for m in
    select * from public.messages
     where provider_message_id = any (p_provider_ids) or provider_zaap_id = any (p_provider_ids)
     for update
  loop
    update public.messages set
      delivered_at = case when new_status in ('delivered', 'read') then coalesce(delivered_at, p_at) else delivered_at end,
      read_at      = case when new_status = 'read' then coalesce(read_at, p_at) else read_at end,
      status       = case when private.status_rank(new_status) > private.status_rank(status)
                          then new_status else status end
     where id = m.id;
    insert into public.message_events (message_id, event_type, detail)
    values (m.id, new_status, p_payload);
    n := n + 1;
  end loop;
  return n;
end;
$$;

create or replace function public.register_click(p_token text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  m   public.messages;
  url text;
begin
  if p_token is null or length(p_token) <> 24 then return null; end if;
  select * into m from public.messages where click_token = p_token;
  if m.id is null then return null; end if;

  select payment_link into url from public.invoices where id = m.invoice_id;
  update public.messages set clicked_at = coalesce(clicked_at, now()) where id = m.id;
  insert into public.message_events (message_id, event_type, detail)
  values (m.id, 'clicked', '{}'::jsonb);
  return url;
end;
$$;

-- -----------------------------------------------------------------------------
-- Mensagens recebidas (não é chat: só opt-out, "já paguei" e resposta automática)
-- Retorna o que a Edge Function deve responder (ou null).
-- -----------------------------------------------------------------------------

create or replace function public.register_inbound(
  p_phone text, p_text text, p_button_id text, p_provider_message_id text,
  p_reference_message_id text default null, p_payload jsonb default '{}'::jsonb
)
returns table (reply_message_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  s        public.settings;
  ph       text := public.normalize_phone(p_phone);
  cust     public.customers;
  rel      public.messages;
  txt      text := lower(trim(coalesce(p_text, '')));
  action   text := 'none';
  reply    text;
  reply_kind text;
  inbound_id bigint;
  rid      uuid;
begin
  select * into s from public.settings where id = 1;
  if ph is null then return; end if;

  -- idempotência: o mesmo webhook pode chegar duas vezes
  if p_provider_message_id is not null and exists
     (select 1 from public.inbound_messages where provider_message_id = p_provider_message_id) then
    return;
  end if;

  select * into cust from public.customers where phone = ph order by updated_at desc limit 1;

  if p_reference_message_id is not null then
    select * into rel from public.messages where provider_message_id = p_reference_message_id limit 1;
  end if;
  if rel.id is null then
    select * into rel from public.messages
     where phone = ph and kind = 'reminder' and sent_at is not null
     order by sent_at desc limit 1;
  end if;

  if rel.id is not null then
    update public.messages set
      replied_at = coalesce(replied_at, now()),
      clicked_at = case when p_button_id is not null then coalesce(clicked_at, now()) else clicked_at end,
      button_reply_id = coalesce(p_button_id, button_reply_id),
      status = 'replied'
     where id = rel.id;
    insert into public.message_events (message_id, event_type, detail)
    values (rel.id, 'replied', jsonb_build_object('text', left(p_text, 500), 'button_id', p_button_id));
  end if;

  -- 1) opt-out
  if txt = any (s.opt_out_keywords) or p_button_id = 'sair' then
    action := 'opt_out';
    if cust.id is not null then
      update public.customers
         set whatsapp_opt_in = false, do_not_contact = true,
             do_not_contact_reason = 'Pediu para sair via WhatsApp em ' || to_char(now() at time zone s.timezone, 'DD/MM/YYYY HH24:MI')
       where phone = ph;
    end if;
    reply := s.opt_out_confirmation_text; reply_kind := 'opt_out_confirmation';

  -- 2) "já paguei"
  elsif txt = any (s.paid_keywords) or p_button_id = 'ja_paguei' then
    action := 'paid_claim';
    if rel.invoice_id is not null then
      update public.invoices set payment_claimed_at = now()
       where id = rel.invoice_id and status = 'open' and payment_claimed_at is null;
    end if;
    reply := s.paid_claim_reply_text; reply_kind := 'paid_claim_reply';

  -- 3) qualquer outra coisa: resposta automática com o número humano (máx. 1x a cada 24h)
  elsif s.auto_reply_enabled and not exists (
          select 1 from public.messages
           where phone = ph and kind = 'auto_reply' and created_at > now() - interval '24 hours') then
    action := 'auto_reply';
    reply := s.auto_reply_text; reply_kind := 'auto_reply';
  end if;

  insert into public.inbound_messages (phone, customer_id, related_message_id, text, button_id,
                                       provider_message_id, action_taken, payload)
  values (ph, cust.id, rel.id, left(p_text, 4000), p_button_id, p_provider_message_id, action, p_payload)
  returning id into inbound_id;

  if reply is not null then
    insert into public.messages (kind, customer_id, invoice_id, phone, body, mode, scheduled_for)
    values (reply_kind, cust.id, rel.invoice_id, ph,
            private.render_text(reply, null::public.invoices, cust, s, null, current_date),
            s.send_mode, now())
    returning id into rid;
    insert into public.message_events (message_id, event_type, detail)
    values (rid, 'queued', jsonb_build_object('inbound_id', inbound_id));
    reply_message_id := rid;
    return next;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Simulação de eventos (só para mensagens enviadas em modo simulação):
-- permite testar a régua inteira (abriu? clicou? respondeu?) sem WhatsApp.
-- -----------------------------------------------------------------------------

create or replace function public.simulate_message_event(p_message_id uuid, p_event text, p_text text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.messages;
begin
  if not private.has_role('admin', 'operator') then
    raise exception 'Sem permissão';
  end if;
  select * into m from public.messages where id = p_message_id;
  if m.id is null then raise exception 'Mensagem não encontrada'; end if;
  if m.mode is distinct from 'simulation' then
    raise exception 'Só é possível simular eventos de mensagens do modo simulação';
  end if;
  if m.provider_message_id is null then
    raise exception 'A mensagem ainda não foi "enviada" pela simulação';
  end if;

  if p_event in ('delivered', 'read') then
    perform public.register_message_status(array[m.provider_message_id], p_event, now(),
                                           '{"simulated":true}'::jsonb);
  elsif p_event = 'clicked' then
    perform public.register_click(m.click_token);
  elsif p_event = 'replied' then
    perform public.register_inbound(m.phone, coalesce(p_text, 'Olá'), null,
                                    'sim-in-' || gen_random_uuid()::text, m.provider_message_id,
                                    '{"simulated":true}'::jsonb);
  elsif p_event in ('button_ja_paguei', 'button_sair') then
    perform public.register_inbound(m.phone, null, replace(p_event, 'button_', ''),
                                    'sim-in-' || gen_random_uuid()::text, m.provider_message_id,
                                    '{"simulated":true}'::jsonb);
  else
    raise exception 'Evento inválido: %', p_event;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Importação de planilhas (já parseadas no navegador)
-- Cada linha: {name, phone, document, external_code, email, amount, due_date,
--              description, external_ref, payment_link, status, opt_in}
-- -----------------------------------------------------------------------------

create or replace function public.import_rows(
  p_file_name text, p_rows jsonb, p_opt_in_source text default null
)
returns public.import_batches
language plpgsql
security invoker
set search_path = ''
as $$
declare
  b         public.import_batches;
  r         jsonb;
  idx       int := 0;
  cust_id   uuid;
  inv_id    uuid;
  doc       text;
  code      text;
  ph        text;
  amt       numeric;
  due       date;
  st        text;
  opt       boolean;
  errs      jsonb := '[]'::jsonb;
  c_new int := 0; c_upd int := 0; i_new int := 0; i_upd int := 0;
  rc text; ri text;   -- resultado da linha: só conta se a linha inteira der certo
begin
  if not private.has_role('admin', 'operator') then
    raise exception 'Sem permissão para importar';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'Envie até 5000 linhas por importação';
  end if;

  insert into public.import_batches (file_name, rows_total)
  values (p_file_name, jsonb_array_length(p_rows)) returning * into b;

  for r in select * from jsonb_array_elements(p_rows) loop
    idx := idx + 1;
    rc := null; ri := null;
    begin
      if coalesce(trim(r ->> 'name'), '') = '' then
        raise exception 'nome vazio';
      end if;
      doc  := nullif(regexp_replace(coalesce(r ->> 'document', ''), '\D', '', 'g'), '');
      code := nullif(trim(coalesce(r ->> 'external_code', '')), '');
      ph   := public.normalize_phone(r ->> 'phone');
      if r ->> 'phone' is not null and trim(r ->> 'phone') <> '' and ph is null then
        raise exception 'telefone inválido: %', r ->> 'phone';
      end if;
      opt := coalesce((r ->> 'opt_in')::boolean, p_opt_in_source is not null);

      cust_id := null;
      if doc is not null then select id into cust_id from public.customers where document = doc; end if;
      if cust_id is null and code is not null then select id into cust_id from public.customers where external_code = code; end if;
      if cust_id is null and doc is null and code is null and ph is not null then
        select id into cust_id from public.customers
         where phone = ph and lower(name) = lower(trim(r ->> 'name')) limit 1;
      end if;

      if cust_id is null then
        insert into public.customers (name, document, external_code, email, phone_raw,
                                      whatsapp_opt_in, opt_in_source)
        values (trim(r ->> 'name'), doc, code, nullif(trim(r ->> 'email'), ''), r ->> 'phone',
                opt, case when opt then coalesce(p_opt_in_source, 'planilha: ' || p_file_name) end)
        returning id into cust_id;
        rc := 'new';
      else
        update public.customers set
          name = trim(r ->> 'name'),
          document = coalesce(doc, document),
          external_code = coalesce(code, external_code),
          email = coalesce(nullif(trim(r ->> 'email'), ''), email),
          phone_raw = coalesce(nullif(trim(r ->> 'phone'), ''), phone_raw),
          phone = case when nullif(trim(r ->> 'phone'), '') is not null then null else phone end,
          -- importação nunca revoga nem sobrepõe um bloqueio existente
          whatsapp_opt_in = whatsapp_opt_in or (opt and not do_not_contact),
          opt_in_source = case when not whatsapp_opt_in and opt and not do_not_contact
                               then coalesce(p_opt_in_source, 'planilha: ' || p_file_name)
                               else opt_in_source end
         where id = cust_id;
        rc := 'upd';
      end if;

      -- cobrança (opcional na linha)
      if coalesce(r ->> 'amount', '') <> '' or coalesce(r ->> 'due_date', '') <> '' then
        amt := (r ->> 'amount')::numeric;
        due := (r ->> 'due_date')::date;
        if amt is null or due is null then raise exception 'valor e vencimento são obrigatórios juntos'; end if;
        st := coalesce(nullif(r ->> 'status', ''), 'open');
        if st not in ('open', 'paid', 'canceled', 'renegotiated') then
          raise exception 'status inválido: %', st;
        end if;

        inv_id := null;
        if nullif(trim(r ->> 'external_ref'), '') is not null then
          select id into inv_id from public.invoices where external_ref = trim(r ->> 'external_ref');
        else
          select id into inv_id from public.invoices
           where customer_id = cust_id and due_date = due and amount = amt and external_ref is null
           limit 1;
        end if;

        if inv_id is null then
          insert into public.invoices (customer_id, description, amount, due_date, status,
                                       payment_link, external_ref, import_batch_id)
          values (cust_id, nullif(r ->> 'description', ''), amt, due, st,
                  nullif(r ->> 'payment_link', ''), nullif(trim(r ->> 'external_ref'), ''), b.id);
          ri := 'new';
        else
          update public.invoices set
            customer_id = cust_id,
            description = coalesce(nullif(r ->> 'description', ''), description),
            amount = amt, due_date = due, status = st,
            payment_link = coalesce(nullif(r ->> 'payment_link', ''), payment_link)
           where id = inv_id;
          ri := 'upd';
        end if;
      end if;
      c_new := c_new + (rc = 'new')::int;  c_upd := c_upd + (rc = 'upd')::int;
      i_new := i_new + coalesce((ri = 'new')::int, 0);  i_upd := i_upd + coalesce((ri = 'upd')::int, 0);
    exception when others then
      errs := errs || jsonb_build_object('row', coalesce((r ->> '_row')::int, idx), 'error', sqlerrm);
    end;
  end loop;

  update public.import_batches set
    customers_created = c_new, customers_updated = c_upd,
    invoices_created = i_new, invoices_updated = i_upd,
    rows_error = jsonb_array_length(errs), errors = errs
   where id = b.id
  returning * into b;
  return b;
end;
$$;

-- -----------------------------------------------------------------------------
-- Visões para o dashboard (security_invoker: respeitam RLS)
-- -----------------------------------------------------------------------------

create or replace view public.invoices_overview
with (security_invoker = true) as
select
  i.*,
  c.name  as customer_name,
  c.phone as customer_phone,
  c.whatsapp_opt_in,
  c.do_not_contact,
  case
    when i.status <> 'open' then i.status
    when i.due_date < (now() at time zone (select timezone from public.settings where id = 1))::date then 'overdue'
    else 'open'
  end as display_status,
  ((now() at time zone (select timezone from public.settings where id = 1))::date - i.due_date) as days_from_due,
  (select count(*) from public.messages m where m.invoice_id = i.id and m.sent_at is not null) as messages_sent,
  (select max(m.sent_at) from public.messages m where m.invoice_id = i.id) as last_message_at
from public.invoices i
join public.customers c on c.id = i.customer_id;

create or replace function public.dashboard_summary(p_from date default null, p_to date default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with s as (select timezone from public.settings where id = 1),
  t as (select (now() at time zone (select timezone from s))::date as today),
  rng as (
    select coalesce(p_from, date_trunc('month', (select today from t))::date) as d1,
           coalesce(p_to, (select today from t)) as d2
  ),
  inv as (select * from public.invoices),
  msg as (select * from public.messages
           where kind = 'reminder'
             and (created_at at time zone (select timezone from s))::date
                 between (select d1 from rng) and (select d2 from rng))
  select jsonb_build_object(
    'period', jsonb_build_object('from', (select d1 from rng), 'to', (select d2 from rng)),
    'open_amount',     coalesce((select sum(amount) from inv where status = 'open'), 0),
    'open_count',      (select count(*) from inv where status = 'open'),
    'overdue_amount',  coalesce((select sum(amount) from inv where status = 'open' and due_date < (select today from t)), 0),
    'overdue_count',   (select count(*) from inv where status = 'open' and due_date < (select today from t)),
    'due_7d_amount',   coalesce((select sum(amount) from inv where status = 'open'
                                   and due_date between (select today from t) and (select today from t) + 6), 0),
    'paid_amount',     coalesce((select sum(coalesce(paid_amount, amount)) from inv where status = 'paid'
                                   and (paid_at at time zone (select timezone from s))::date
                                       between (select d1 from rng) and (select d2 from rng)), 0),
    'paid_count',      (select count(*) from inv where status = 'paid'
                                   and (paid_at at time zone (select timezone from s))::date
                                       between (select d1 from rng) and (select d2 from rng)),
    'paid_after_message_count', (select count(*) from inv i where i.status = 'paid'
                                   and (i.paid_at at time zone (select timezone from s))::date
                                       between (select d1 from rng) and (select d2 from rng)
                                   and exists (select 1 from public.messages m where m.invoice_id = i.id
                                                and m.sent_at is not null and m.sent_at < i.paid_at)),
    'messages', jsonb_build_object(
      'queued',    (select count(*) from msg where status = 'queued'),
      'sent',      (select count(*) from msg where sent_at is not null),
      'delivered', (select count(*) from msg where delivered_at is not null),
      'read',      (select count(*) from msg where read_at is not null),
      'clicked',   (select count(*) from msg where clicked_at is not null),
      'replied',   (select count(*) from msg where replied_at is not null),
      'failed',    (select count(*) from msg where status = 'failed'),
      'skipped',   (select count(*) from msg where status in ('skipped', 'canceled'))
    ),
    'aging', (select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'amount', amount, 'count', cnt) order by ord), '[]'::jsonb)
                from (select case
                               when d < 0 then 'A vencer' when d <= 15 then '1-15 dias'
                               when d <= 30 then '16-30 dias' when d <= 60 then '31-60 dias'
                               else '60+ dias' end as bucket,
                             case when d < 0 then 0 when d <= 15 then 1 when d <= 30 then 2
                                  when d <= 60 then 3 else 4 end as ord,
                             sum(amount) as amount, count(*) as cnt
                        from (select amount, (select today from t) - due_date as d
                                from inv where status = 'open') x
                       group by 1, 2) y),
    'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', day, 'paid', paid, 'sent', sent) order by day), '[]'::jsonb)
                from (select g::date as day,
                             coalesce((select sum(coalesce(paid_amount, amount)) from inv
                                        where status = 'paid'
                                          and (paid_at at time zone (select timezone from s))::date = g::date), 0) as paid,
                             (select count(*) from msg where (sent_at at time zone (select timezone from s))::date = g::date) as sent
                        from generate_series((select d1 from rng), (select d2 from rng), interval '1 day') g) z)
  );
$$;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------

alter table public.profiles            enable row level security;
alter table public.settings            enable row level security;
alter table public.customers           enable row level security;
alter table public.contact_consent_log enable row level security;
alter table public.invoices            enable row level security;
alter table public.message_templates   enable row level security;
alter table public.automation_rules    enable row level security;
alter table public.messages            enable row level security;
alter table public.message_events      enable row level security;
alter table public.inbound_messages    enable row level security;
alter table public.import_batches      enable row level security;
alter table public.automation_runs     enable row level security;
alter table private.runtime_config     enable row level security;

-- profiles
create policy "profiles: ver o próprio ou admin vê todos" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.has_role('admin')));
create policy "profiles: admin altera" on public.profiles
  for update to authenticated
  using ((select private.has_role('admin')))
  with check ((select private.has_role('admin')));

-- settings: equipe lê, só admin altera
create policy "settings: equipe lê" on public.settings
  for select to authenticated
  using ((select private.has_role('admin', 'operator', 'viewer')));
create policy "settings: admin altera" on public.settings
  for update to authenticated
  using ((select private.has_role('admin')))
  with check ((select private.has_role('admin')));

-- tabelas de negócio: equipe lê; admin/operador escrevem
do $$
declare
  t text;
begin
  foreach t in array array['customers', 'invoices', 'message_templates'] loop
    execute format('create policy "%1$s: equipe lê" on public.%1$I for select to authenticated
                    using ((select private.has_role(''admin'', ''operator'', ''viewer'')))', t);
    execute format('create policy "%1$s: operador insere" on public.%1$I for insert to authenticated
                    with check ((select private.has_role(''admin'', ''operator'')))', t);
    execute format('create policy "%1$s: operador altera" on public.%1$I for update to authenticated
                    using ((select private.has_role(''admin'', ''operator'')))
                    with check ((select private.has_role(''admin'', ''operator'')))', t);
    execute format('create policy "%1$s: admin exclui" on public.%1$I for delete to authenticated
                    using ((select private.has_role(''admin'')))', t);
  end loop;

  foreach t in array array['contact_consent_log', 'messages', 'message_events',
                           'inbound_messages', 'import_batches', 'automation_runs'] loop
    execute format('create policy "%1$s: equipe lê" on public.%1$I for select to authenticated
                    using ((select private.has_role(''admin'', ''operator'', ''viewer'')))', t);
  end loop;
end $$;

-- régua: só admin altera
create policy "automation_rules: equipe lê" on public.automation_rules
  for select to authenticated using ((select private.has_role('admin', 'operator', 'viewer')));
create policy "automation_rules: admin insere" on public.automation_rules
  for insert to authenticated with check ((select private.has_role('admin')));
create policy "automation_rules: admin altera" on public.automation_rules
  for update to authenticated using ((select private.has_role('admin')))
  with check ((select private.has_role('admin')));
create policy "automation_rules: admin exclui" on public.automation_rules
  for delete to authenticated using ((select private.has_role('admin')));

-- import_batches: inserido pela função import_rows (security invoker)
create policy "import_batches: operador insere" on public.import_batches
  for insert to authenticated with check ((select private.has_role('admin', 'operator')));
create policy "import_batches: operador altera" on public.import_batches
  for update to authenticated using ((select private.has_role('admin', 'operator')))
  with check ((select private.has_role('admin', 'operator')));

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------

revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant all on all tables in schema private to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Funções de motor: só o backend (service_role) executa
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on all functions in schema private to service_role;
grant execute on function private.current_app_role() to authenticated;
grant execute on function private.has_role(text[]) to authenticated;

-- Funções chamadas pelo app (verificam papel por dentro)
grant execute on function public.normalize_phone(text) to authenticated;
grant execute on function public.simulate_message_event(uuid, text, text) to authenticated;
grant execute on function public.import_rows(text, jsonb, text) to authenticated;
grant execute on function public.dashboard_summary(date, date) to authenticated;

-- Funções criadas no futuro não ficam públicas por padrão
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
