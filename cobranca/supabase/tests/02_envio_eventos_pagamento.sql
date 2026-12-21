-- Linhas com "ERROR" na saída são testes NEGATIVOS esperados (permissão negada,
-- trava do modo live etc.). Rode via ./run_local.sh.
\set ON_ERROR_STOP 1
select 'claimed', id is not null, mode, kind from claim_messages_for_sending(10, false);
select record_send_result(id, true, 'sim-'||id::text, null, null) from messages where status='sending';
select c.name, m.status, m.sent_at is not null sent from messages m join customers c on c.id=m.customer_id order by 1;

-- admin simula "leu" na mensagem D0 de Davi
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select simulate_message_event(m.id, 'read') from messages m where m.rule_id='20000000-0000-0000-0000-000000000002';
reset role;
select 'davi D0', status, delivered_at is not null d, read_at is not null r from messages where rule_id='20000000-0000-0000-0000-000000000002';

-- amanhã (+1 dia, +13h): D0 foi lido sem clique -> deve sair a etapa "leu sem clicar", não a "não leu"
update messages set sent_at = sent_at - interval '13 hours' where rule_id='20000000-0000-0000-0000-000000000002';
select 'planned D+1', plan_due_messages(now() + interval '1 day');
select r.name, m.status, m.body from messages m join automation_rules r on r.id=m.rule_id where m.invoice_id='40000000-0000-0000-0000-000000000004' order by m.created_at;

-- pagamento confirmado -> fila cancelada
update invoices set status='paid' where id='40000000-0000-0000-0000-000000000004';
select 'após pagamento', r.name, m.status, m.status_reason from messages m join automation_rules r on r.id=m.rule_id where m.invoice_id='40000000-0000-0000-0000-000000000004' order by m.created_at;
select 'paid_at set', paid_at is not null, paid_amount from invoices where id='40000000-0000-0000-0000-000000000004';

-- pausar tudo
update settings set automations_paused = true;
select 'plan paused', plan_due_messages(now() + interval '1 day');
update settings set automations_paused = false;

-- cliente responde texto livre -> auto-resposta 1x/24h
select 'reply1', reply_message_id is not null from register_inbound('11988880001','oi tudo bem?',null,'in-1');
select 'reply2 (24h block)', count(*) from register_inbound('11988880001','alô?',null,'in-2');
select 'dup webhook', count(*) from register_inbound('11988880001','alô?',null,'in-2');
select kind, body, mode from messages where kind<>'reminder';
-- Ana clicou "já paguei" -> cobrança pausada e fila cancelada
select 'ja paguei', count(*) from register_inbound('5511988880001',null,'ja_paguei','in-3');
select 'claimed invoice', payment_claimed_at is not null from invoices where id='40000000-0000-0000-0000-000000000001';
-- SAIR -> opt-out
select 'sair', count(*) from register_inbound('5511988880001','SAIR',null,'in-4');
select name, whatsapp_opt_in, do_not_contact, do_not_contact_reason from customers where name='Ana Souza';
select action, source, notes from contact_consent_log where customer_id='30000000-0000-0000-0000-000000000001' order by id;
select phone, text, button_id, action_taken from inbound_messages order by id;

-- clique rastreado
select 'click', register_click(click_token) from messages where rule_id='20000000-0000-0000-0000-000000000001';
select 'click bad token', register_click('xyz');

-- modo teste: cliente fora da whitelist
update invoices set status='open', automation_paused=false where id='40000000-0000-0000-0000-000000000004';
update settings set send_mode='test';
select 'plan test mode', plan_due_messages(now());
-- live sem validação
\set ON_ERROR_STOP 0
update settings set send_mode='live';
\set ON_ERROR_STOP 1
update settings set send_mode='live', policy_validated=true;
insert into messages (kind,phone,body,mode) values ('auto_reply','5511900000000','x','live');
select 'live sem secret', count(*) from claim_messages_for_sending(10, false);
select status, status_reason from messages where phone='5511900000000';
select 'live com secret', count(*) from claim_messages_for_sending(10, true);
update settings set send_mode='simulation', policy_validated=false;
select 'mode changed', count(*) from claim_messages_for_sending(10, true);
select status, status_reason, dedupe_key from messages where phone='5511900000000';

-- dashboard
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select jsonb_pretty(dashboard_summary());
select customer_name, display_status, days_from_due, messages_sent from invoices_overview order by customer_name;
