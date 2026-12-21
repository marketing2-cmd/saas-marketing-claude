export const brl = (v) =>
  Number(v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const dateBR = (d) => {
  if (!d) return "—";
  const [y, m, day] = String(d).slice(0, 10).split("-");
  return `${day}/${m}/${y}`;
};

export const dateTimeBR = (ts) =>
  ts ? new Date(ts).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—";

export const phoneBR = (p) => {
  if (!p) return "—";
  const m = String(p).match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : p;
};

export const INVOICE_STATUS = {
  open: { label: "Em aberto", cls: "bg-sky-100 text-sky-800" },
  overdue: { label: "Vencida", cls: "bg-red-100 text-red-800" },
  paid: { label: "Paga", cls: "bg-emerald-100 text-emerald-800" },
  canceled: { label: "Cancelada", cls: "bg-slate-200 text-slate-700" },
  renegotiated: { label: "Renegociada", cls: "bg-amber-100 text-amber-800" },
};

export const MESSAGE_STATUS = {
  queued: { label: "Na fila", cls: "bg-slate-100 text-slate-700" },
  sending: { label: "Enviando", cls: "bg-sky-100 text-sky-800" },
  sent: { label: "Enviada", cls: "bg-sky-100 text-sky-800" },
  delivered: { label: "Entregue", cls: "bg-indigo-100 text-indigo-800" },
  read: { label: "Lida", cls: "bg-emerald-100 text-emerald-800" },
  replied: { label: "Respondida", cls: "bg-violet-100 text-violet-800" },
  failed: { label: "Falhou", cls: "bg-red-100 text-red-800" },
  skipped: { label: "Não enviada", cls: "bg-amber-100 text-amber-800" },
  canceled: { label: "Cancelada", cls: "bg-slate-200 text-slate-600" },
};

export const MODE = {
  simulation: { label: "Simulação", cls: "bg-amber-100 text-amber-900", hint: "Nada é enviado ao WhatsApp" },
  test: { label: "Teste", cls: "bg-sky-100 text-sky-900", hint: "Só envia para números de teste" },
  live: { label: "Produção", cls: "bg-red-100 text-red-900", hint: "Envia para clientes" },
};

export const REASONS = {
  invoice_paid: "cobrança paga",
  invoice_canceled: "cobrança cancelada",
  invoice_renegotiated: "cobrança renegociada",
  invoice_paused: "cobrança pausada",
  invoice_not_open: "cobrança não está em aberto",
  payment_claimed: "cliente informou pagamento",
  customer_blocked: "cliente bloqueado",
  customer_opt_out: "cliente sem permissão",
  customer_paused: "cliente pausado",
  phone_changed: "telefone alterado",
  no_opt_in: "sem permissão de contato",
  do_not_contact: "não contatar",
  not_in_test_whitelist: "fora da lista de teste",
  live_not_enabled_on_server: "produção travada no servidor",
  duplicate_content_24h: "mesmo texto nas últimas 24h",
  mode_changed: "modo de envio mudou",
  expired: "expirou na fila",
  unknown_send_state: "estado de envio desconhecido",
  zapi_not_configured: "Z-API não configurada",
};

export const CONDITIONS = {
  always: "Sempre",
  prev_sent: "Etapa anterior foi enviada",
  prev_not_delivered: "Anterior NÃO foi entregue",
  prev_delivered_not_read: "Anterior entregue mas NÃO lida",
  prev_not_read: "NÃO abriu a anterior",
  prev_read: "Abriu (leu) a anterior",
  prev_read_no_click: "Leu mas NÃO clicou/respondeu",
  prev_clicked: "Clicou no link/botão da anterior",
  prev_not_clicked: "NÃO clicou no link/botão",
  prev_no_reply: "NÃO respondeu a anterior",
  prev_replied: "Respondeu a anterior",
};

export const WEEKDAYS = [
  [1, "Seg"], [2, "Ter"], [3, "Qua"], [4, "Qui"], [5, "Sex"], [6, "Sáb"], [7, "Dom"],
];

export const offsetLabel = (d) =>
  d === 0 ? "No vencimento" : d < 0 ? `${-d} dia(s) antes` : `${d} dia(s) após`;

export const TEMPLATE_VARS = [
  ["{{nome}}", "Nome completo"],
  ["{{primeiro_nome}}", "Primeiro nome"],
  ["{{valor}}", "Valor (R$)"],
  ["{{vencimento}}", "Data de vencimento"],
  ["{{dias_atraso}}", "Dias em atraso"],
  ["{{dias_para_vencer}}", "Dias para vencer"],
  ["{{descricao}}", "Descrição da cobrança"],
  ["{{link_pagamento}}", "Link de pagamento (rastreado)"],
  ["{{numero_atendimento}}", "Número do atendimento humano"],
  ["{{empresa}}", "Nome da empresa"],
  ["{{codigo}}", "Código do cliente"],
];

// Pré-visualização no navegador (o texto real é gerado no banco)
export function previewTemplate(body, settings) {
  const sample = {
    "{{nome}}": "Maria da Silva", "{{primeiro_nome}}": "Maria", "{{valor}}": "R$ 1.250,00",
    "{{vencimento}}": "10/01/2027", "{{dias_atraso}}": "3", "{{dias_para_vencer}}": "3",
    "{{descricao}}": "Mensalidade janeiro", "{{link_pagamento}}": "https://pague.exemplo/abc",
    "{{numero_atendimento}}": settings?.human_contact_phone || "(11) 4000-0000",
    "{{empresa}}": settings?.company_name || "Sua Empresa", "{{codigo}}": "C-1020",
  };
  return Object.entries(sample).reduce((t, [k, v]) => t.split(k).join(v), body || "");
}
