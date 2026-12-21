"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Alert, PageHeader, Stat } from "@/components/ui";
import { dateBR } from "@/lib/format";

const PERIODS = [[1, "Hoje"], [7, "7 dias"], [30, "30 dias"]];
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}% das enviadas` : "");

// Colunas por dia: enviadas (laranja) e respostas (preto), com valor ao passar o mouse
function Daily({ days }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...days.map((d) => Math.max(d.sent, d.received)));
  return (
    <div>
      <div className="relative flex h-36 items-end gap-1 border-b border-neutral-200">
        {days.map((d, i) => (
          <div key={d.day} className="flex h-full flex-1 items-end justify-center gap-[2px]"
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <div className="w-full max-w-3 rounded-t bg-brand-500" style={{ height: `${(d.sent / max) * 100}%` }} />
            <div className="w-full max-w-3 rounded-t bg-ink" style={{ height: `${(d.received / max) * 100}%` }} />
          </div>
        ))}
        {hover !== null && (
          <div className="pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-xs text-white">
            {dateBR(days[hover].day)} · {days[hover].sent} enviadas · {days[hover].received} respostas
          </div>
        )}
      </div>
      <div className="mt-2 flex items-center gap-4 text-xs text-neutral-500">
        <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-brand-500" />Enviadas</span>
        <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-ink" />Respostas</span>
        <span className="ml-auto">{dateBR(days[0]?.day)} – {dateBR(days[days.length - 1]?.day)}</span>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [days, setDays] = useState(7);
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    supabaseBrowser().rpc("messages_summary", { p_days: days }).then(({ data, error }) => {
      setError(error?.message || null);
      setD(data);
    });
  }, [days]);

  return (
    <div className="space-y-4">
      <PageHeader title="Painel">
        <div className="flex rounded-lg bg-white/15 p-1">
          {PERIODS.map(([n, label]) => (
            <button key={n} onClick={() => setDays(n)}
              className={`rounded-md px-3 py-1 text-sm font-semibold ${days === n ? "bg-white text-ink" : "text-white hover:bg-white/10"}`}>
              {label}
            </button>
          ))}
        </div>
      </PageHeader>

      {error && <Alert kind="error">{error}</Alert>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Enviadas" value={d?.sent ?? "–"} sub={d?.queued ? `${d.queued} na fila` : ""} />
        <Stat label="Entregues" value={d?.delivered ?? "–"} sub={pct(d?.delivered, d?.sent)} />
        <Stat label="Lidas" value={d?.read ?? "–"} sub={pct(d?.read, d?.sent)} />
        <Stat label="Clicadas" value={d?.clicked ?? "–"} sub={pct(d?.clicked, d?.sent)} />
        <Stat label="Respostas recebidas" value={d?.received ?? "–"} sub={d?.paid_claim ? `${d.paid_claim} disseram “já paguei”` : ""} />
        <Stat label="Pediram para sair" tone="red" value={d?.opt_out ?? "–"} sub="responderam SAIR" />
        <Stat label="Falhas" tone="red" value={d?.failed ?? "–"} />
      </div>

      <div className="card">
        {d?.daily?.length ? <Daily days={d.daily} /> : <p className="text-sm text-neutral-500">Sem dados.</p>}
      </div>
    </div>
  );
}
