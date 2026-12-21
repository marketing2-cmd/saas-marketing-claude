-- Linhas com "ERROR" na saída são testes NEGATIVOS esperados (permissão negada,
-- trava do modo live etc.). Rode via ./run_local.sh.
\set ON_ERROR_STOP 1
-- usuários
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000000a','admin@x'),('00000000-0000-0000-0000-00000000000b','op@x'),('00000000-0000-0000-0000-00000000000c','view@x'),('00000000-0000-0000-0000-00000000000d','pend@x');
update public.profiles set role='operator' where email='op@x';
update public.profiles set role='viewer' where email='view@x';
select email, role from profiles order by email;

-- admin configura
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
update settings set automations_paused=false, window_start='00:00', window_end='23:59', allowed_weekdays='{1,2,3,4,5,6,7}', human_contact_phone='(11) 4000-0000', company_name='ACME', test_phone_whitelist='{"(11) 98888-0001", "lixo"}', max_messages_per_customer_day=3;
select automations_paused, test_phone_whitelist, send_mode from settings;
insert into message_templates (id,name,body,buttons,status) values
 ('10000000-0000-0000-0000-000000000001','Lembrete','Olá {{primeiro_nome}}, sua fatura de {{valor}} vence em {{vencimento}} ({{dias_para_vencer}} dias). Pague: {{link_pagamento}} — {{empresa}}', '[{"id":"pagar","label":"Pagar","type":"URL","url":"{{link_pagamento}}"},{"id":"ja_paguei","label":"Já paguei","type":"REPLY"}]','approved'),
 ('10000000-0000-0000-0000-000000000002','Atraso','{{nome}}, sua fatura está {{dias_atraso}} dias em atraso. Atendimento: {{numero_atendimento}}','[]','approved');
insert into automation_rules (id,name,active,offset_days,template_id,send_time_start,send_time_end,weekdays,tolerance_days) values
 ('20000000-0000-0000-0000-000000000001','D-3',true,-3,'10000000-0000-0000-0000-000000000001','00:00','23:59','{1,2,3,4,5,6,7}',0),
 ('20000000-0000-0000-0000-000000000002','D0',true,0,'10000000-0000-0000-0000-000000000001','00:00','23:59','{1,2,3,4,5,6,7}',0);
insert into automation_rules (id,name,active,offset_days,template_id,send_time_start,send_time_end,weekdays,condition_type,depends_on_rule_id,wait_hours,tolerance_days) values
 ('20000000-0000-0000-0000-000000000003','D+1 não leu',true,1,'10000000-0000-0000-0000-000000000002','00:00','23:59','{1,2,3,4,5,6,7}','prev_not_read','20000000-0000-0000-0000-000000000002',12,0),
 ('20000000-0000-0000-0000-000000000004','D+1 leu sem clicar',true,1,'10000000-0000-0000-0000-000000000002','00:00','23:59','{1,2,3,4,5,6,7}','prev_read_no_click','20000000-0000-0000-0000-000000000002',12,0);

-- operador cadastra
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
insert into customers (id,name,phone,whatsapp_opt_in,opt_in_source,document) values
 ('30000000-0000-0000-0000-000000000001','Ana Souza','(11) 98888-0001',true,'contrato','123.456.789-00'),
 ('30000000-0000-0000-0000-000000000002','Bruno Lima','11 97777-0002',false,null,null),
 ('30000000-0000-0000-0000-000000000003','Carla Dias','+55 11 96666-0003',true,'contrato',null),
 ('30000000-0000-0000-0000-000000000004','Davi Reis','11966660004',true,'contrato',null);
update customers set do_not_contact=true, do_not_contact_reason='pediu' where id='30000000-0000-0000-0000-000000000003';
select name, phone, document, whatsapp_opt_in, opt_in_at is not null as has_optin_at from customers order by name;
insert into invoices (id,customer_id,amount,due_date,payment_link,description) values
 ('40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',1234.5, current_date+3,'https://pay/1','Mensalidade'),
 ('40000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000002',100, current_date,'https://pay/2',null),
 ('40000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000003',100, current_date,null,null),
 ('40000000-0000-0000-0000-000000000004','30000000-0000-0000-0000-000000000004',99.9, current_date,null,'Plano'),
 ('40000000-0000-0000-0000-000000000005','30000000-0000-0000-0000-000000000004',50, current_date-1,null,'Antiga');

-- operador NÃO pode aprovar modelo
\set ON_ERROR_STOP 0
insert into message_templates (name,body,status) values ('x','y','approved');
update settings set automations_paused=true;
select 'settings paused by operator?' , automations_paused from settings;
\set ON_ERROR_STOP 1
-- viewer não escreve
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
\set ON_ERROR_STOP 0
insert into customers (name) values ('hack');
\set ON_ERROR_STOP 1
select 'viewer vê clientes', count(*) from customers;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000d';
select 'pending vê clientes', count(*) from customers;
select 'pending vê settings', count(*) from settings;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
\set ON_ERROR_STOP 0
select plan_due_messages();
\set ON_ERROR_STOP 1
reset role;

update private.runtime_config set value='https://proj.supabase.co/functions/v1/track-click' where key='track_click_base_url';
select 'planned', plan_due_messages();
select 'planned again (dedupe)', plan_due_messages();
select c.name, r.name rule, m.status, m.mode, m.body, m.buttons from messages m join customers c on c.id=m.customer_id join automation_rules r on r.id=m.rule_id order by c.name, r.offset_days;
