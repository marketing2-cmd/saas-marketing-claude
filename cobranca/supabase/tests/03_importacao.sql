-- Linhas com "ERROR" na saída são testes NEGATIVOS esperados (permissão negada,
-- trava do modo live etc.). Rode via ./run_local.sh.
\set ON_ERROR_STOP 1
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select customers_created, customers_updated, invoices_created, invoices_updated, rows_error, errors
from import_rows('planilha.xlsx', '[
 {"name":"Ana Souza","document":"12345678900","phone":"11988880001","amount":"200.00","due_date":"2027-01-10","external_ref":"T-1","opt_in":true},
 {"name":"Eva Nova","phone":"21 99999-1111","amount":"80.5","due_date":"2027-01-05","external_code":"C-9"},
 {"name":"Eva Nova","phone":"21 99999-1111","amount":"80.5","due_date":"2027-01-05","external_code":"C-9"},
 {"name":"","phone":"1"},
 {"name":"Fulano","phone":"123"},
 {"name":"Gil","amount":"10"},
 {"name":"Hugo","phone":"31988887777","amount":"abc","due_date":"2027-01-01"}
]'::jsonb, 'Contrato assinado - cláusula 9');
select name, phone, whatsapp_opt_in, do_not_contact, opt_in_source, external_code from customers order by name;
select c.name, i.amount, i.due_date, i.external_ref from invoices i join customers c on c.id=i.customer_id where i.import_batch_id is not null;
\set ON_ERROR_STOP 0
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select import_rows('x','[]'::jsonb);
