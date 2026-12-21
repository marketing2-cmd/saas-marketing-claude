"use client";
import { useMemo, useState } from "react";
import Papa from "papaparse";
import { FileSpreadsheet, Upload } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { Alert, Field, PageHeader } from "@/components/ui";
import { FIELDS, guessMapping, buildRows } from "@/lib/import-parse";

const MAX_ROWS = 5000;
const CHUNK = 500;

async function readFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    const text = await file.text();
    const res = Papa.parse(text, { skipEmptyLines: "greedy" }); // detecta ; ou ,
    return res.data;
  }
  if (name.endsWith(".xlsx")) {
    const { readSheet } = await import("read-excel-file/browser");
    return await readSheet(file);
  }
  throw new Error("Formato não suportado. Use .xlsx ou .csv (arquivos .xls antigos: salve como .xlsx no Excel).");
}

export default function Importar() {
  const { canEdit } = useApp();
  const [file, setFile] = useState(null);
  const [table, setTable] = useState(null);       // { headers, rows }
  const [mapping, setMapping] = useState({});
  const [consent, setConsent] = useState(false);
  const [consentSource, setConsentSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState(null);

  async function onFile(f) {
    setErr(null); setResult(null); setTable(null);
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) return setErr("Arquivo maior que 10 MB.");
    try {
      const data = await readFile(f);
      if (!data?.length || data.length < 2) throw new Error("A planilha precisa ter cabeçalho e pelo menos uma linha.");
      const headers = data[0].map((h) => String(h ?? "").trim());
      const rows = data.slice(1);
      if (rows.length > MAX_ROWS) throw new Error(`Máximo de ${MAX_ROWS} linhas por importação (o arquivo tem ${rows.length}).`);
      setFile(f);
      setTable({ headers, rows });
      setMapping(guessMapping(headers));
    } catch (e) {
      setErr(e.message);
    }
  }

  const built = useMemo(() => (table ? buildRows(table.rows, mapping) : null), [table, mapping]);

  async function doImport() {
    if (!built?.rows.length) return;
    if (consent && !consentSource.trim()) return setErr("Informe a origem da autorização de contato.");
    setBusy(true); setErr(null);
    const sb = supabaseBrowser();
    const totals = { customers_created: 0, customers_updated: 0, invoices_created: 0, invoices_updated: 0, rows_error: 0, errors: [] };
    try {
      for (let i = 0; i < built.rows.length; i += CHUNK) {
        const part = built.rows.slice(i, i + CHUNK);
        const { data, error } = await sb.rpc("import_rows", {
          p_file_name: file.name, p_rows: part, p_opt_in_source: consent ? consentSource.trim() : null,
        });
        if (error) throw new Error(error.message);
        for (const k of ["customers_created", "customers_updated", "invoices_created", "invoices_updated", "rows_error"]) totals[k] += data[k];
        totals.errors.push(...(data.errors || []));
      }
      setResult(totals);
      setTable(null);
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  }

  if (!canEdit) return <Alert kind="warn">Seu perfil não pode importar planilhas.</Alert>;

  return (
    <div className="space-y-4">
      <PageHeader title="Importar planilha" subtitle="Excel (.xlsx) ou CSV com clientes e, opcionalmente, cobranças" />

      <div className="card">
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-slate-300 p-8 text-center hover:bg-slate-50">
          <FileSpreadsheet size={32} className="text-emerald-700" />
          <span className="text-sm">{file ? file.name : "Clique para escolher o arquivo"}</span>
          <span className="text-xs text-slate-500">
            Uma linha por cobrança (ou por cliente). Colunas reconhecidas: nome, telefone/celular, CPF/CNPJ, código, e-mail,
            valor, vencimento, descrição, nº do título, link de pagamento, status, autoriza WhatsApp.
          </span>
          <input type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
        <p className="mt-2 text-xs text-slate-500">
          Clientes já existentes são atualizados (pelo CPF/CNPJ, código, ou telefone + nome). Cobranças com o mesmo nº de título — ou
          mesmo cliente, valor e vencimento — são atualizadas em vez de duplicadas. Cobranças importadas como “pago” interrompem a régua.
        </p>
      </div>

      {err && <Alert kind="error">{err}</Alert>}

      {table && built && (
        <>
          <div className="card space-y-3">
            <h2 className="font-semibold">1. Confira o mapeamento das colunas</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {FIELDS.map((f) => (
                <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                  <select className="input" value={mapping[f.key] ?? ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value === "" ? undefined : Number(e.target.value) })}>
                    <option value="">— não importar —</option>
                    {table.headers.map((h, i) => <option key={i} value={i}>{h || `Coluna ${i + 1}`}</option>)}
                  </select>
                </Field>
              ))}
            </div>
          </div>

          <div className="card space-y-2">
            <h2 className="font-semibold">2. Permissão de contato</h2>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>
                Confirmo que <b>todos</b> os clientes desta planilha autorizaram receber avisos de cobrança por WhatsApp.
                Sem marcar, só recebem mensagens as linhas com a coluna “Autoriza WhatsApp” = sim. Clientes bloqueados continuam bloqueados.
              </span>
            </label>
            {consent && <input className="input" placeholder="Origem da autorização (ex.: cláusula 9 do contrato de adesão)" value={consentSource} onChange={(e) => setConsentSource(e.target.value)} />}
          </div>

          <div className="card space-y-3">
            <h2 className="font-semibold">3. Pré-visualização</h2>
            <p className="text-sm">
              <b>{built.rows.length}</b> linha(s) prontas para importar ·{" "}
              <span className={built.problems.some((p) => p.blocking) ? "text-red-700" : ""}>{built.problems.filter((p) => p.blocking).length} com erro (serão ignoradas)</span> ·{" "}
              <span className="text-amber-700">{built.problems.filter((p) => !p.blocking).length} com aviso</span>
            </p>
            {!!built.problems.length && (
              <div className="max-h-40 overflow-y-auto rounded border border-slate-200 p-2 text-xs">
                {built.problems.slice(0, 200).map((p) => (
                  <div key={p.row} className={p.blocking ? "text-red-700" : "text-amber-700"}>Linha {p.row}: {p.issues.join("; ")}</div>
                ))}
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr>{["Nome", "Telefone", "CPF/CNPJ", "Valor", "Vencimento", "Descrição", "Nº título", "Status", "Autoriza"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody>
                  {built.rows.slice(0, 15).map((r, i) => (
                    <tr key={i}>
                      <td className="td">{r.name}</td><td className="td">{r.phone || "—"}</td><td className="td">{r.document || "—"}</td>
                      <td className="td">{r.amount ?? "—"}</td><td className="td">{r.due_date ?? "—"}</td><td className="td">{r.description || "—"}</td>
                      <td className="td">{r.external_ref || "—"}</td><td className="td">{r.status || "open"}</td>
                      <td className="td">{r.opt_in === null ? (consent ? "sim" : "—") : r.opt_in ? "sim" : "não"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {built.rows.length > 15 && <p className="mt-1 text-xs text-slate-500">… e mais {built.rows.length - 15} linha(s).</p>}
            </div>
            <div className="flex justify-end">
              <button className="btn-primary" disabled={busy || !built.rows.length || mapping.name === undefined} onClick={doImport}>
                <Upload size={16} /> {busy ? "Importando…" : `Importar ${built.rows.length} linha(s)`}
              </button>
            </div>
          </div>
        </>
      )}

      {result && (
        <Alert kind={result.rows_error ? "warn" : "ok"}>
          <div className="font-medium">Importação concluída</div>
          <div>Clientes: {result.customers_created} novos, {result.customers_updated} atualizados · Cobranças: {result.invoices_created} novas, {result.invoices_updated} atualizadas · Erros: {result.rows_error}</div>
          {result.errors.slice(0, 50).map((e) => <div key={e.row} className="text-xs">Linha {e.row} da planilha: {e.error}</div>)}
        </Alert>
      )}
    </div>
  );
}
