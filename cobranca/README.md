# PAGANÓS+

Sistema web de gestão financeira com régua de cobrança automática pelo WhatsApp (Z-API),
usando **Supabase** (Postgres, Auth, Edge Functions e Cron), **sem n8n**.

É um **agente de cobrança, não de conversa**: o número só envia avisos. Quando o cliente
escreve, o sistema registra a resposta (para as condições da régua), trata **SAIR** e
**“já paguei”** e responde automaticamente com o número de atendimento humano.

> **Os envios reais começam desligados.** O sistema nasce em **modo simulação**, com as
> automações **pausadas**. Para enviar a clientes é preciso passar pelas duas travas descritas
> em [Modos de envio](#modos-de-envio-e-travas).

## Funcionalidades

| Requisito | Onde |
|---|---|
| Cadastro de clientes | `/clientes`, com busca, filtros e histórico de cada cliente |
| Importação de Excel/CSV | `/importar`: `.xlsx` e `.csv` (`;` ou `,`), mapeamento automático de colunas, pré-visualização, erros por linha e dedupe |
| Valores, vencimentos e status | `/cobrancas`: em aberto/vencida/paga/cancelada/renegociada, confirmar pagamento, pausar |
| Regras e horários de envio | `/regua` (cada etapa) + `/configuracoes` (janela global, dias, limites) |
| Modelos aprovados e personalizáveis | `/modelos`: variáveis `{{nome}}`, `{{valor}}`, `{{vencimento}}`, `{{link_pagamento}}`… Só modelos **aprovados por admin** são usados, e editar um aprovado volta ele para rascunho |
| Integração Z-API | `supabase/functions/_shared/zapi.ts` (só no backend) |
| Histórico enviado/entregue/lido/respondido | `/mensagens`: linha do tempo por mensagem + aba de recebidas |
| Permissões de contato | opt-in obrigatório com origem, bloqueio “não contatar”, opt-out por SAIR, log de auditoria |
| Bloqueio de duplicadas | chave única `cobrança:etapa:modo` + mesmo texto/número em 24h + limite por cliente/dia |
| Parar após pagamento | trigger cancela a fila na hora, e a revalidação no último instante antes de cada envio pega o que sobrar |
| Dashboard financeiro | `/`: a receber, vencido, recebido, aging, funil das mensagens, execuções |
| Pausar todas as automações | botão fixo no topo (admin) |
| Régua com condições | “abriu a mensagem?”, “clicou no link/botão?”, “respondeu?”, com espera em horas |

## Arquitetura

```
Navegador (Next.js) ── publishable key + RLS ──► Postgres (Supabase)
                                                     │  regras, dedupe, fila, triggers
Supabase Cron (pg_cron, a cada 5 min) ── pg_net ──► Edge Function automation-runner
                                                     │  plan_due_messages() → claim → Z-API
Z-API (webhooks) ─────────────────────────────────► Edge Function zapi-webhook
Cliente clica no link ────────────────────────────► Edge Function track-click → link real
Admin (Configurações) ────────────────────────────► Edge Function send-test (status / teste)
```

- **Toda a lógica de negócio fica no banco** (`supabase/migrations/…_schema.sql`): o planejador
  da régua, a revalidação antes do envio, a deduplicação, o cancelamento após pagamento, o
  opt-out e a importação. Assim ela pode ser testada com SQL puro (`supabase/tests/`).
- **As Edge Functions são finas**: só fazem HTTP. As credenciais da Z-API existem **apenas**
  como secrets das funções e nunca chegam ao navegador nem ao banco.
- As funções do motor (`plan_due_messages`, `claim_messages_for_sending`, `register_*`) só
  podem ser executadas pelo `service_role`. O navegador só chama `import_rows`,
  `dashboard_summary` e `simulate_message_event`, e essas funções conferem o papel do usuário.

### Papéis

| Papel | Pode |
|---|---|
| Sem acesso (`pending`) | nada (padrão de todo cadastro novo) |
| Leitura (`viewer`) | ver tudo |
| Operador (`operator`) | clientes, cobranças, importação, editar modelos (sem aprovar), simular eventos |
| Administrador (`admin`) | tudo + aprovar modelos, régua, configurações, pausa geral, usuários |

O **primeiro usuário cadastrado vira admin**. Os demais são liberados em `/usuarios`.

## Como a régua decide

A cada 5 minutos, para cada etapa **ativa** com modelo **aprovado**, dentro da janela de
horário/dia da etapa **e** da janela global, a régua seleciona cobranças que:

1. estão **em aberto**, não pausadas, sem “já paguei” pendente;
2. têm `hoje − vencimento` entre `offset_days` e `offset_days + tolerance_days`
   (ex.: −3 = 3 dias antes; a tolerância recupera etapas que caíram em fim de semana);
3. são de cliente **com autorização**, sem bloqueio, sem pausa e com telefone válido;
4. ainda não receberam esta etapa (neste modo) e nem uma etapa posterior;
5. atendem à **condição** sobre a etapa anterior, avaliada `wait_hours` depois do envio dela;
6. não estouram o limite de mensagens por cliente por dia.

Logo antes de cada envio, tudo é **conferido de novo** (pago? pausado? opt-out? janela?
modo?). Se algo mudou, a mensagem é cancelada ou adiada.

**Sobre as condições:** “leu” depende da confirmação de leitura do cliente (se estiver
desligada, a mensagem nunca aparece como lida). “Clicou” vem do link de pagamento rastreado
(`{{link_pagamento}}` vira um link da função `track-click`; robôs de pré-visualização são
ignorados) ou de um botão respondido.

## Modos de envio e travas

| Modo | O que acontece |
|---|---|
| **Simulação** (padrão) | A régua roda de verdade, mas nada sai para o WhatsApp. Em `/mensagens` dá para simular entregue/leu/clicou/respondeu/“já paguei”/SAIR e ver as próximas etapas reagirem |
| **Teste** | Só envia (de verdade, via Z-API) para números da **lista de teste**. Os outros clientes nem são planejados |
| **Produção** | Envia para clientes. **Exige duas travas:** (1) a checklist de validação de regras e políticas registrada por um admin em Configurações (constraint no banco); (2) o secret `ZAPI_LIVE_ENABLED=true` nas Edge Functions. Sem as duas, as mensagens ficam retidas |

A chave de dedupe inclui o modo: o que foi “enviado” na simulação **não** impede o envio real
depois. Ao trocar de modo, a fila do modo anterior é cancelada.

## Implantação

> Use um **projeto Supabase exclusivo** para este sistema. O schema cria `public.profiles`,
> um trigger em `auth.users` e revoga `EXECUTE` das funções do schema `public`. Isso conflita
> com o Marketing OS da raiz deste repositório se os dois usarem o mesmo projeto.

### 1. Banco

```bash
cd cobranca
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push            # aplica as 2 migrações (schema + cron)
```

Depois, no SQL Editor (sem versionar os valores):

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'cobranca_project_url');
select vault.create_secret('<o mesmo valor de CRON_SECRET>', 'cobranca_cron_secret');
update private.runtime_config
   set value = 'https://<project-ref>.supabase.co/functions/v1/track-click'
 where key = 'track_click_base_url';
```

### 2. Edge Functions e secrets

```bash
cp supabase/functions/.env.example supabase/functions/.env   # preencha (NÃO commitar)
npx supabase secrets set --env-file supabase/functions/.env
npx supabase functions deploy automation-runner zapi-webhook track-click send-test
```

`supabase/config.toml` desliga a verificação de JWT do gateway nessas funções, porque o cron e
a Z-API não mandam JWT do Supabase. Cada função valida o próprio acesso: `x-cron-secret`,
`?secret=`, token aleatório do link ou JWT de admin.

### 3. Webhooks na Z-API

No painel da instância, configure **“Ao receber”**, **“Status da mensagem”** e **“Ao enviar”** com:

```
https://<project-ref>.supabase.co/functions/v1/zapi-webhook?secret=<ZAPI_WEBHOOK_SECRET>
```

### 4. Front-end

```bash
cp .env.example .env.local      # URL + publishable key do projeto
npm install
npm run dev                     # http://localhost:3000
```

Na Vercel, aponte o **Root Directory** para `cobranca/` e configure as duas variáveis
`NEXT_PUBLIC_*`. Configure também `APP_ORIGIN` (secret das funções) com o domínio final.

### 5. Roteiro de validação sugerido

1. Cadastre-se (vira admin), ajuste **Configurações** (empresa, número humano, janela).
2. Crie e **aprove** modelos; monte a régua (ex.: D−3, D0, D+1 “não leu”, D+3 “leu e não clicou”).
3. Importe uma planilha pequena marcando a autorização de contato.
4. **Retome as automações** (botão no topo) ainda em **Simulação** e use “Executar automação agora”.
5. Em `/mensagens`, simule leitura, clique, “já paguei” e SAIR e confira as reações da régua.
6. Mude para **Teste**, cadastre seus números na lista e valide os envios reais e os webhooks
   (entregue/lida/resposta).
7. Só então registre a validação de políticas e, se for o caso, libere `ZAPI_LIVE_ENABLED`.

## Testes

```bash
npm test                                         # parsing de planilhas (node:test)
PGHOST=... PGUSER=postgres supabase/tests/run_local.sh   # regras no Postgres local
```

`run_local.sh` roda a migração num Postgres comum (com um stub mínimo do schema `auth`) e
exercita RLS, planejamento, dedupe, condições, pagamento, pausa, webhook/opt-out, travas do
modo live, dashboard e importação. As linhas `ERROR` da saída são testes negativos esperados.

## Pontos de atenção

- **Z-API é API não oficial**: o número pode ser bloqueado pelo WhatsApp. Por isso os
  envios são espaçados (intervalo com variação), têm limite diário e por cliente, e há
  opt-out. Comece com volume baixo.
- **Confira os endpoints e o formato dos webhooks na documentação atual da Z-API** antes de
  ir para produção. O código usa `send-text`, `send-button-actions`, `status` e os callbacks
  `ReceivedCallback`, `MessageStatusCallback` e `DeliveryCallback`, e tudo isso está
  isolado em `_shared/zapi.ts` e `zapi-webhook/index.ts`.
- **Botões** em API não oficial nem sempre aparecem. Ficam desligados por padrão e, se a Z-API
  recusar, a mensagem é enviada como texto.
- **LGPD / CDC**: o sistema exige registro da origem do consentimento e trata opt-out, mas a
  base legal e o texto das mensagens (CDC art. 42: sem constrangimento ou ameaça) são
  responsabilidade da operação. Revise com o jurídico.
- Mensagens presas em “enviando” por mais de 15 min (queda da função no meio do envio) viram
  **falha** em vez de serem reenviadas, para não arriscar duplicidade.

## Hospedagem no Vercel

- Projeto: `paganos` (time CONTATTOS)
- Root Directory: `cobranca`
- Production Branch: a branch que contém a pasta `cobranca/`
- Variáveis de ambiente (públicas): `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- Depois do primeiro deploy, cadastre a URL do Vercel no Supabase
  (*Authentication → URL Configuration*: Site URL e Redirect URLs com `/**`)
  e no secret `APP_ORIGIN` das Edge Functions.
