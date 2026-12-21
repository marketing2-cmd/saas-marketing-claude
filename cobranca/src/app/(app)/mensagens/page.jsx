"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { Badge, Empty, Modal, PageHeader } from "@/components/ui";
import { dateTimeBR, phoneBR, MESSAGE_STATUS, MODE, REASONS } from "@/lib/format";

const KIND = { reminder: "Lembrete", auto_reply: "Resposta automática", opt_out_confirmation: "Confirmação de saída", paid_claim_reply: "Resposta “já paguei”", test: "Teste manual" };
const ACTION = { opt_out: "Opt-out (SAIR)", paid_claim: "Informou pagamento", auto_reply: "Resposta automática enviada", none: "Nenhuma (já respondido nas últimas 24h)" };
const PAGE = 100;

function Check({ at, label }) {
  return <span className={`text-xs ${at ? "text-emerald-700" : "text-slate-300"}`} title={at ? `${label}: ${dateTimeBR(at)}` : label}>{at ? "✓" : "·"} {label}</span>;
}

export default function Mensagens() {
  const { canEdit } = useApp();
  const sb = supabaseBrowser();
  const [tab, setTab] = useState("out");
  const [list, setList] = useState([]);
  const [inbound, setInbound] = useState([]);
  const [f, setF] = useState({ status: "", mode: "", kind: "", q: "" });
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState(null);

  const load = useCallback(async () => {
    if (tab === "out") {
      let query = sb.from("messages")
        .select("*, customers(name), automation_rules(name), invoices(due_date, amount)")
        .order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
      if (f.status) query = query.eq("status", f.status);
      if (f.mode) query = query.eq("mode", f.mode);
      if (f.kind) query = query.eq("kind", f.kind);
      if (f.q.replace(/\D/g, "").length >= 4) query = query.ilike("phone", `%${f.q.replace(/\D/g, "")}%`);
      const { data } = await query;
      setList(data || []);
    } else {
      const { data } = await sb.from("inbound_messages").select("*, customers(name)")
        .order("received_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
      setInbound(data || []);
    }
  }, [tab, f, page]);
  useEffect(() => { load(); }, [load]);

  async function openDetail(m) {
    const { data } = await sb.from("message_events").select("*").eq("message_id", m.id).order("created_at");
    setDetail({ m, events: data || [] });
  }

  async function simulate(ev) {
    const text = ev === "replied" ? prompt("Texto da resposta do cliente:", "Oi, recebi") : null;
    if (ev === "replied" && text === null) return;
    const { error } = await sb.rpc("simulate_message_event", { p_message_id: detail.m.id, p_event: ev, p_text: text });
    if (error) return alert(error.message);
    const { data: m } = await sb.from("messages").select("*, customers(name), automation_rules(name), invoices(due_date, amount)").eq("id", detail.m.id).single();
    await openDetail(m);
    load();
  }

  return (
    <div>
      <PageHeader title="Histórico de mensagens" subtitle="Enviadas, entregues, lidas, clicadas e respondidas (quando o WhatsApp informa)" />

      <div className="mb-3 flex gap-1 border-b">
        {[["out", "Enviadas pelo sistema"], ["in", "Recebidas dos clientes"]].map(([k, l]) => (
          <button key={k} onClick={() => { setTab(k); setPage(0); }} className={`px-3 py-2 text-sm ${tab === k ? "border-b-2 border-emerald-700 font-medium text-emerald-800" : "text-slate-500"}`}>{l}</button>
        ))}
      </div>

      {tab === "out" && (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <input className="input max-w-[200px]" placeholder="Telefone…" value={f.q} onChange={(e) => { setF({ ...f, q: e.target.value }); setPage(0); }} />
            <select className="input w-auto" value={f.status} onChange={(e) => { setF({ ...f, status: e.target.value }); setPage(0); }}>
              <option value="">Todos os status</option>
              {Object.entries(MESSAGE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <select className="input w-auto" value={f.mode} onChange={(e) => { setF({ ...f, mode: e.target.value }); setPage(0); }}>
              <option value="">Todos os modos</option>
              {Object.entries(MODE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
            <select className="input w-auto" value={f.kind} onChange={(e) => { setF({ ...f, kind: e.target.value }); setPage(0); }}>
              <option value="">Todos os tipos</option>
              {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="w-full">
              <thead><tr><th className="th">Criada</th><th className="th">Cliente</th><th className="th">Etapa / tipo</th><th className="th">Modo</th><th className="th">Status</th><th className="th">Rastreamento</th></tr></thead>
              <tbody>
                {list.map((m) => (
                  <tr key={m.id} className="cursor-pointer hover:bg-slate-50" onClick={() => openDetail(m)}>
                    <td className="td whitespace-nowrap">{dateTimeBR(m.created_at)}</td>
                    <td className="td"><div className="font-medium">{m.customers?.name || "—"}</div><div className="text-xs text-slate-500">{phoneBR(m.phone)}</div></td>
                    <td className="td">{m.automation_rules?.name || KIND[m.kind]}</td>
                    <td className="td">{m.mode ? <Badge cls={MODE[m.mode]?.cls}>{MODE[m.mode]?.label}</Badge> : "—"}</td>
                    <td className="td">
                      <Badge cls={MESSAGE_STATUS[m.status]?.cls}>{MESSAGE_STATUS[m.status]?.label}</Badge>
                      {m.status_reason && <div className="mt-1 max-w-[220px] truncate text-xs text-slate-500" title={m.status_reason}>{REASONS[m.status_reason] || m.status_reason}</div>}
                    </td>
                    <td className="td whitespace-nowrap">
                      <div className="flex gap-2"><Check at={m.sent_at} label="Enviada" /><Check at={m.delivered_at} label="Entregue" /><Check at={m.read_at} label="Lida" /></div>
                      <div className="flex gap-2"><Check at={m.clicked_at} label="Clicou" /><Check at={m.replied_at} label="Respondeu" /></div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!list.length && <Empty>Nenhuma mensagem.</Empty>}
          </div>
        </>
      )}

      {tab === "in" && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full">
            <thead><tr><th className="th">Recebida</th><th className="th">De</th><th className="th">Mensagem</th><th className="th">Ação do sistema</th></tr></thead>
            <tbody>
              {inbound.map((i) => (
                <tr key={i.id}>
                  <td className="td whitespace-nowrap">{dateTimeBR(i.received_at)}</td>
                  <td className="td"><div className="font-medium">{i.customers?.name || "Desconhecido"}</div><div className="text-xs text-slate-500">{phoneBR(i.phone)}</div></td>
                  <td className="td">{i.text || "—"}{i.button_id && <Badge cls="ml-1 bg-violet-100 text-violet-800">botão: {i.button_id}</Badge>}</td>
                  <td className="td text-sm">{ACTION[i.action_taken] || i.action_taken}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!inbound.length && <Empty>Nenhuma mensagem recebida.</Empty>}
        </div>
      )}

      <div className="mt-3 flex justify-end gap-2">
        <button className="btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button>
        <button className="btn-secondary" disabled={(tab === "out" ? list : inbound).length < PAGE} onClick={() => setPage(page + 1)}>Próxima</button>
      </div>

      <Modal open={!!detail} wide title="Detalhes da mensagem" onClose={() => setDetail(null)}>
        {detail && (
          <div className="space-y-3 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge cls={MESSAGE_STATUS[detail.m.status]?.cls}>{MESSAGE_STATUS[detail.m.status]?.label}</Badge>
              {detail.m.mode && <Badge cls={MODE[detail.m.mode]?.cls}>{MODE[detail.m.mode]?.label}</Badge>}
              <span>{detail.m.customers?.name} · {phoneBR(detail.m.phone)}</span>
            </div>
            <div className="whitespace-pre-wrap rounded-md bg-[#e7ffdb] p-3">{detail.m.body}</div>
            {!!detail.m.buttons?.length && <div className="flex gap-1">{detail.m.buttons.map((b) => <Badge key={b.id}>{b.label}</Badge>)}</div>}
            <div>
              <h3 className="mb-1 font-semibold">Linha do tempo</h3>
              <ul className="space-y-1">
                {detail.events.map((e) => (
                  <li key={e.id} className="flex gap-2">
                    <span className="w-32 shrink-0 text-slate-500">{dateTimeBR(e.created_at)}</span>
                    <b>{e.event_type}</b>
                    <span className="truncate text-slate-500">{e.detail?.reason ? REASONS[e.detail.reason] || e.detail.reason : e.detail?.error || e.detail?.text || (e.detail?.simulated ? "(simulado)" : "")}</span>
                  </li>
                ))}
              </ul>
            </div>
            {canEdit && detail.m.mode === "simulation" && detail.m.provider_message_id && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
                <div className="mb-2 font-medium text-amber-900">Simular comportamento do cliente (testar a régua)</div>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-secondary text-xs" onClick={() => simulate("delivered")}>Entregue</button>
                  <button className="btn-secondary text-xs" onClick={() => simulate("read")}>Leu</button>
                  <button className="btn-secondary text-xs" onClick={() => simulate("clicked")}>Clicou no link</button>
                  <button className="btn-secondary text-xs" onClick={() => simulate("replied")}>Respondeu texto</button>
                  <button className="btn-secondary text-xs" onClick={() => simulate("button_ja_paguei")}>Botão “Já paguei”</button>
                  <button className="btn-secondary text-xs" onClick={() => simulate("button_sair")}>Pediu para sair</button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
