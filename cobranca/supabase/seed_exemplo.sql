-- Modelos e régua de EXEMPLO. Opcional: rode no SQL Editor depois das migrações.
-- Tudo entra como rascunho/inativo — um admin precisa revisar, aprovar e ativar.
insert into public.message_templates (id, name, body, buttons, status) values
('a0000000-0000-0000-0000-000000000001', 'Lembrete antes do vencimento',
 'Olá, {{primeiro_nome}}! Aqui é a {{empresa}}. Lembrete: sua fatura de {{valor}} ({{descricao}}) vence em {{vencimento}}.
Pague por aqui: {{link_pagamento}}
Dúvidas? Fale com nossa equipe no WhatsApp {{numero_atendimento}}. Este número só envia avisos.',
 '[{"id":"pagar","label":"Pagar agora","type":"URL","url":"{{link_pagamento}}"},{"id":"ja_paguei","label":"Já paguei","type":"REPLY"}]', 'draft'),
('a0000000-0000-0000-0000-000000000002', 'Vence hoje',
 'Olá, {{primeiro_nome}}! Sua fatura de {{valor}} com a {{empresa}} vence hoje ({{vencimento}}).
Link para pagamento: {{link_pagamento}}
Se já pagou, desconsidere. Atendimento: {{numero_atendimento}}.',
 '[{"id":"pagar","label":"Pagar agora","type":"URL","url":"{{link_pagamento}}"},{"id":"ja_paguei","label":"Já paguei","type":"REPLY"}]', 'draft'),
('a0000000-0000-0000-0000-000000000003', 'Em atraso',
 'Olá, {{primeiro_nome}}. Não identificamos o pagamento da fatura de {{valor}} da {{empresa}}, vencida em {{vencimento}}.
Para regularizar: {{link_pagamento}}
Precisa negociar? Fale com nossa equipe: {{numero_atendimento}}. Se já pagou, desconsidere.',
 '[]', 'draft')
on conflict (id) do nothing;

insert into public.automation_rules (id, name, active, offset_days, tolerance_days, template_id, condition_type, depends_on_rule_id, wait_hours) values
('b0000000-0000-0000-0000-000000000001', 'D-3 lembrete', false, -3, 1, 'a0000000-0000-0000-0000-000000000001', 'always', null, 0),
('b0000000-0000-0000-0000-000000000002', 'D0 vence hoje', false, 0, 0, 'a0000000-0000-0000-0000-000000000002', 'always', null, 0)
on conflict (id) do nothing;
insert into public.automation_rules (id, name, active, offset_days, tolerance_days, template_id, condition_type, depends_on_rule_id, wait_hours) values
('b0000000-0000-0000-0000-000000000003', 'D+2 não abriu o aviso do dia', false, 2, 2, 'a0000000-0000-0000-0000-000000000003', 'prev_not_read', 'b0000000-0000-0000-0000-000000000002', 24),
('b0000000-0000-0000-0000-000000000004', 'D+2 leu e não clicou', false, 2, 2, 'a0000000-0000-0000-0000-000000000003', 'prev_read_no_click', 'b0000000-0000-0000-0000-000000000002', 24),
('b0000000-0000-0000-0000-000000000005', 'D+7 ainda em atraso', false, 7, 3, 'a0000000-0000-0000-0000-000000000003', 'prev_no_reply', 'b0000000-0000-0000-0000-000000000004', 48)
on conflict (id) do nothing;
