// Funções puras de importação (testadas em tests/import-parse.test.mjs).
// O arquivo é lido no navegador; o banco valida tudo de novo em import_rows().

export const FIELDS = [
  { key: "name", label: "Nome", required: true, aliases: ["nome", "cliente", "razao social", "razão social", "nome do cliente", "name"] },
  { key: "phone", label: "Telefone / WhatsApp", aliases: ["telefone", "celular", "whatsapp", "fone", "tel", "phone", "contato"] },
  { key: "document", label: "CPF/CNPJ", aliases: ["cpf", "cnpj", "cpf/cnpj", "documento", "doc", "cpf_cnpj"] },
  { key: "external_code", label: "Código do cliente", aliases: ["codigo", "código", "cod", "codigo cliente", "código do cliente", "id cliente", "matricula", "matrícula"] },
  { key: "email", label: "E-mail", aliases: ["email", "e-mail", "mail"] },
  { key: "amount", label: "Valor", aliases: ["valor", "valor (r$)", "valor r$", "montante", "total", "amount", "valor da parcela"] },
  { key: "due_date", label: "Vencimento", aliases: ["vencimento", "data vencimento", "data de vencimento", "venc", "due date", "dt vencimento"] },
  { key: "description", label: "Descrição", aliases: ["descricao", "descrição", "referencia", "referência", "historico", "histórico", "produto", "servico", "serviço"] },
  { key: "external_ref", label: "Nº do título/boleto", aliases: ["titulo", "título", "numero", "número", "nº", "documento financeiro", "boleto", "nosso numero", "nosso número", "fatura", "parcela id"] },
  { key: "payment_link", label: "Link de pagamento", aliases: ["link", "link pagamento", "link de pagamento", "url", "boleto url", "pix"] },
  { key: "status", label: "Status", aliases: ["status", "situacao", "situação"] },
  { key: "opt_in", label: "Autoriza WhatsApp", aliases: ["autoriza whatsapp", "opt-in", "optin", "opt in", "autorizacao", "autorização", "aceita whatsapp"] },
];

const strip = (s) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[_\-.:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// Sugere o mapeamento coluna da planilha -> campo do sistema
export function guessMapping(headers) {
  const mapping = {};
  const used = new Set();
  for (const f of FIELDS) {
    const aliases = f.aliases.map(strip);
    let idx = headers.findIndex((h, i) => !used.has(i) && aliases.includes(strip(h)));
    if (idx < 0) idx = headers.findIndex((h, i) => !used.has(i) && aliases.some((a) => a.length > 3 && strip(h).includes(a)));
    if (idx >= 0) {
      mapping[f.key] = idx;
      used.add(idx);
    }
  }
  return mapping;
}

// "R$ 1.234,56" | "1234.56" | 1234.56 | "1,234.56" -> 1234.56
export function parseAmount(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  let s = String(v).replace(/[R$\s]/gi, "").replace(/[^\d,.-]/g, "");
  if (!s) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");      // 1.234,56
  else if (lastDot > lastComma && lastComma >= 0) s = s.replace(/,/g, "");  // 1,234.56
  else if (lastComma < 0 && (s.match(/\./g) || []).length > 1) s = s.replace(/\./g, ""); // 1.234.567
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const pad = (n) => String(n).padStart(2, "0");

// Date | serial do Excel | "dd/mm/aaaa" | "aaaa-mm-dd" | "dd-mm-aa" -> "aaaa-mm-dd"
export function parseDate(v) {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // read-excel-file devolve datas em UTC
    return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  }
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let y, mo, d;
  if (m) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/))) {
    [, d, mo, y] = m;
    if (y.length === 2) y = `20${y}`;
  } else return null;
  y = Number(y); mo = Number(mo); d = Number(d);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

export function parseStatus(v) {
  const s = strip(v);
  if (!s) return null;
  if (["pago", "paga", "quitado", "quitada", "liquidado", "baixado", "paid", "recebido"].includes(s)) return "paid";
  if (["cancelado", "cancelada", "canceled", "cancelled"].includes(s)) return "canceled";
  if (["renegociado", "renegociada", "acordo"].includes(s)) return "renegotiated";
  if (["aberto", "aberta", "em aberto", "pendente", "vencido", "vencida", "a vencer", "open"].includes(s)) return "open";
  return "invalid:" + v;
}

export function parseBool(v) {
  const s = strip(v);
  if (!s) return null;
  if (["sim", "s", "yes", "y", "true", "1", "x", "autoriza", "autorizado"].includes(s)) return true;
  if (["nao", "n", "no", "false", "0"].includes(s)) return false;
  return null;
}

// Telefone no mesmo formato do banco (public.normalize_phone)
export function normalizePhone(v) {
  if (v === null || v === undefined) return null;
  let d = String(typeof v === "number" ? Math.trunc(v) : v).replace(/\D/g, "").replace(/^0+/, "");
  if (!d) return null;
  if (d.length === 10 || d.length === 11) d = "55" + d;
  if (d.length < 12 || d.length > 13) return null;
  return d;
}

const cellText = (v) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v).trim());

// Converte as linhas brutas em objetos para import_rows + lista de problemas por linha
export function buildRows(rows, mapping) {
  const out = [];
  const problems = [];
  rows.forEach((row, i) => {
    const get = (k) => (mapping[k] === undefined || mapping[k] === "" ? undefined : row[mapping[k]]);
    if (row.every((c) => cellText(c) === "")) return; // linha vazia
    const rowNum = i + 2; // +1 cabeçalho, +1 base 1
    const issues = [];

    const name = cellText(get("name"));
    if (!name) issues.push("sem nome");

    const phoneRaw = cellText(get("phone"));
    const phone = phoneRaw ? normalizePhone(get("phone")) : null;
    if (phoneRaw && !phone) issues.push(`telefone inválido (${phoneRaw})`);
    if (!phoneRaw) issues.push("sem telefone (não receberá mensagens)");

    const amountRaw = get("amount");
    const dueRaw = get("due_date");
    const amount = parseAmount(amountRaw);
    const due = parseDate(dueRaw);
    const hasInvoice = cellText(amountRaw) !== "" || cellText(dueRaw) !== "";
    if (hasInvoice && amount === null) issues.push(`valor inválido (${cellText(amountRaw)})`);
    if (hasInvoice && !due) issues.push(`vencimento inválido (${cellText(dueRaw)})`);

    let status = parseStatus(get("status"));
    if (status?.startsWith("invalid:")) {
      issues.push(`status desconhecido (${status.slice(8)})`);
      status = null;
    }

    const blocking = issues.filter((x) => !x.startsWith("sem telefone"));
    const obj = {
      _row: rowNum,
      name,
      phone: phoneRaw || null,
      document: cellText(get("document")) || null,
      external_code: cellText(get("external_code")) || null,
      email: cellText(get("email")) || null,
      amount: hasInvoice && amount !== null ? amount.toFixed(2) : null,
      due_date: hasInvoice ? due : null,
      description: cellText(get("description")) || null,
      external_ref: cellText(get("external_ref")) || null,
      payment_link: cellText(get("payment_link")) || null,
      status,
      opt_in: parseBool(get("opt_in")),
    };
    if (issues.length) problems.push({ row: rowNum, issues, blocking: blocking.length > 0 });
    if (!blocking.length) out.push(obj);
  });
  return { rows: out, problems };
}
