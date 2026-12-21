"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabaseBrowser, callFunction } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { Alert, PageHeader, Stat } from "@/components/ui";
import { brl, dateBR, dateTimeBR } from "@/lib/format";

// Barras horizontais de uma série só (um tom, sem legenda; valor em texto ao lado)
function HBars({ rows, format = (v) => v }) {
  const max = Math.max(1, ...rows.map((r) => Number(r.value) || 0));
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.label} className="group grid grid-cols-[110px_1fr_auto] items-center gap-2 text-sm" title={`${r.label}: ${format(r.value)}${r.sub ? ` · ${r.sub}` : ""}`}>
          <span className="truncate text-slate-600">{r.label}</span>
          <div className="h-4 rounded bg-slate-100">
            <div className="h-4 rounded bg-emerald-600 transition-all group-hover:bg-emerald-700" style={{ width: `${(Number(r.value) / max) * 100}%` }} />
          </div>
          <span className="w-28 text-right tabular-nums text-slate-800">{format(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

// Colunas diárias com tooltip ao passar o mouse
function DailyColumns({ days }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...days.map((d) => Number(d.paid) || 0));
  return (
    <div>
      <div className="relative flex h-40 items-end gap-[2px] border-b border-slate-200">
        {days.map((d, i) => (
          <div key={d.day} className="flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className={`w-full rounded-t ${hover === i ? "bg-emerald-800" : "bg-emerald-600"}`}
              style={{ height: `${Math.max(Number(d.paid) > 0 ? 2 : 0, (Number(d.paid) / max) * 100)}%` }} />
          </div>
        ))}
        {hover !== null && (
          <div className="pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2 rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow">
            {dateBR(days[hover].day)} · recebido {brl(days[hover].paid)} · {days[hover].sent} mensagens
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between text-xs text-slate-500">
        <span>{dateBR(days[0]?.day)}</span><span>{dateBR(days[days.length - 1]?.day)}</span>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { settings, isAdmin } = useApp();
  const [data, setData] = useState(null);
  const [runs, setRuns] = useState([]);
  const [error, setError] = useState(null);
  const [running, setRunning] = useState(false);

  async function load() {
    const sb = supabaseBrowser();
    const [{ data: d, error: e }, { data: r }] = await Promise.all([
      sb.rpc("dashboard_summary"),
      sb.from("automation_runs").select("*").order("started_at", { ascending: false }).limit(5),
    ]);
    if (e) setError(e.message);
    setData(d); setRuns(r || []);
  }
  useEffect(() => { load(); }, []);

  async function runNow() {
    setRunning(true);
    try {
      const r = await callFunction("automation-runner", { source: "manual" });
      alert(`Planejadas: ${r.planned} · Enviadas: ${r.sent} · Falhas: ${r.failed}${r.note ? `\n${r.note}` : ""}`);
      load();
    } catch (e) { alert(e.message); }
    setRunning(false);
  }

  const m = data?.messages || {};
  const recovery = data && data.paid_count ? Math.round((data.paid_after_message_count / data.paid_count) * 100) : 0;

  return (
    <div className="space-y-5">
      <PageHeader title="Dashboard financeiro" subtitle={data ? `Período: ${dateBR(data.period.from)} a ${dateBR(data.period.to)}` : ""}>
        {isAdmin && <button className="btn-secondary" disabled={running} onClick={runNow}>{running ? "Executando…" : "Executar automação agora"}</button>}
      </PageHeader>

      {error && <Alert kind="error">{error}</Alert>}
      {settings?.send_mode === "simulation" && (
        <Alert kind="warn">
          <b>Modo simulação:</b> a régua roda normalmente, mas nenhuma mensagem é enviada ao WhatsApp. Use o{" "}
          <Link className="underline" href="/mensagens">histórico</Link> para simular leitura, clique e resposta e validar as condições.
        </Alert>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="A receber (em aberto)" value={brl(data?.open_amount)} sub={`${data?.open_count ?? 0} cobranças`} />
        <Stat label="Vencido" tone="red" value={brl(data?.overdue_amount)} sub={`${data?.overdue_count ?? 0} cobranças`} />
        <Stat label="Vence em 7 dias" tone="amber" value={brl(data?.due_7d_amount)} />
        <Stat label="Recebido no período" tone="green" value={brl(data?.paid_amount)}
          sub={`${data?.paid_count ?? 0} pagas · ${recovery}% após lembrete`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Recebimentos por dia</h2>
          {data?.daily?.length ? <DailyColumns days={data.daily} /> : <p className="text-sm text-slate-500">Sem dados.</p>}
        </div>
        <div className="card">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Em aberto por faixa de atraso</h2>
          <HBars format={brl} rows={(data?.aging || []).map((a) => ({ label: a.bucket, value: a.amount, sub: `${a.count} cobranças` }))} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Funil das mensagens de cobrança (período)</h2>
          <HBars rows={[
            { label: "Enviadas", value: m.sent || 0 },
            { label: "Entregues", value: m.delivered || 0 },
            { label: "Lidas", value: m.read || 0 },
            { label: "Clicaram", value: m.clicked || 0 },
            { label: "Responderam", value: m.replied || 0 },
          ]} />
          <p className="mt-3 text-xs text-slate-500">
            Na fila: {m.queued || 0} · Falhas: {m.failed || 0} · Não enviadas/canceladas: {m.skipped || 0}.
            Leitura depende do cliente ter confirmação de leitura ativa no WhatsApp.
          </p>
        </div>
        <div className="card">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Últimas execuções da automação</h2>
          <table className="w-full">
            <thead><tr><th className="th">Início</th><th className="th">Modo</th><th className="th">Plan.</th><th className="th">Env.</th><th className="th">Falhas</th></tr></thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} title={r.note || ""}>
                  <td className="td">{dateTimeBR(r.started_at)}</td><td className="td">{r.mode}</td>
                  <td className="td">{r.planned}</td><td className="td">{r.sent}</td><td className="td">{r.failed}</td>
                </tr>
              ))}
              {!runs.length && <tr><td className="td text-slate-500" colSpan={5}>Nenhuma execução ainda.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
