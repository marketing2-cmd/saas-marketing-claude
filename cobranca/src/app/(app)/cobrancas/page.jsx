"use client";
import { useCallback, useEffect, useState } from "react";
import { Plus, CheckCircle2, PauseCircle, PlayCircle, Upload } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import Link from "next/link";
import { useApp } from "@/components/AppContext";
import { Badge, Empty, Field, Modal, PageHeader } from "@/components/ui";
import { brl, dateBR, dateTimeBR, phoneBR, INVOICE_STATUS } from "@/lib/format";

const EMPTY = { customer_id: "", description: "", amount: "", due_date: "", status: "open", payment_link: "", external_ref: "", notes: "", automation_paused: false };

export default function Cobrancas() {
  const { canEdit, isAdmin } = useApp();
  const sb = supabaseBrowser();
  const [list, setList] = useState([]);
  const [status, setStatus] = useState("open_all");
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    let query = sb.from("invoices_overview").select("*").order("due_date").limit(1000);
    if (status === "open_all") query = query.eq("status", "open");
    else if (status === "overdue") query = query.eq("display_status", "overdue");
    else if (status === "claimed") query = query.not("payment_claimed_at", "is", null).eq("status", "open");
    else if (status !== "all") query = query.eq("status", status);
    if (q.trim()) query = query.ilike("customer_name", `%${q.trim().replace(/[%,()]/g, " ")}%`);
    const { data } = await query;
    setList(data || []);
  }, [status, q]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  async function openEdit(inv) {
    setErr(null);
    if (!customers.length) {
      const { data } = await sb.from("customers").select("id, name, phone").order("name").limit(5000);
      setCustomers(data || []);
    }
    setEdit(inv ? { ...EMPTY, ...inv } : { ...EMPTY });
  }

  async function save(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const p = {
      customer_id: edit.customer_id, description: edit.description || null, amount: Number(String(edit.amount).replace(",", ".")),
      due_date: edit.due_date, status: edit.status, payment_link: edit.payment_link || null,
      external_ref: edit.external_ref || null, notes: edit.notes || null, automation_paused: edit.automation_paused,
    };
    if (p.payment_link && !/^https?:\/\//i.test(p.payment_link)) { setBusy(false); return setErr("O link de pagamento deve começar com http:// ou https://"); }
    const res = edit.id ? await sb.from("invoices").update(p).eq("id", edit.id) : await sb.from("invoices").insert(p);
    setBusy(false);
    if (res.error) return setErr(res.error.message);
    setEdit(null); load();
  }

  async function quick(inv, patch, msg) {
    if (msg && !confirm(msg)) return;
    const { error } = await sb.from("invoices").update(patch).eq("id", inv.id);
    if (error) return alert(error.message);
    load();
  }

  const total = list.reduce((s, i) => s + Number(i.amount), 0);

  return (
    <div>
      <PageHeader title="Cobranças" subtitle={`${list.length} cobranças`}>
        {canEdit && <Link href="/importar" className="btn-secondary"><Upload size={16} /> Importar planilha</Link>}
        {canEdit && <button className="btn-primary" onClick={() => openEdit(null)}><Plus size={16} /> Nova cobrança</button>}
      </PageHeader>

      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="Buscar cliente…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="open_all">Em aberto (todas)</option>
          <option value="overdue">Vencidas</option>
          <option value="claimed">Cliente disse que pagou</option>
          <option value="paid">Pagas</option>
          <option value="canceled">Canceladas</option>
          <option value="renegotiated">Renegociadas</option>
          <option value="all">Todas</option>
        </select>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr>
            <th className="th">Cliente</th><th className="th">Vencimento</th><th className="th">Valor</th><th className="th">Descrição</th>
            <th className="th">Status</th><th className="th">Régua</th><th className="th"></th>
          </tr></thead>
          <tbody>
            {list.map((i) => {
              const st = INVOICE_STATUS[i.display_status] || {};
              return (
                <tr key={i.id} className="hover:bg-slate-50">
                  <td className="td"><div className="font-medium">{i.customer_name}</div><div className="text-xs text-slate-500">{phoneBR(i.customer_phone)}</div></td>
                  <td className="td">{dateBR(i.due_date)}{i.display_status === "overdue" && <div className="text-xs text-red-700">{i.days_from_due} dia(s) de atraso</div>}</td>
                  <td className="td tabular-nums">{brl(i.amount)}</td>
                  <td className="td">{i.description || "—"}{i.external_ref && <div className="text-xs text-slate-500">Nº {i.external_ref}</div>}</td>
                  <td className="td">
                    <Badge cls={st.cls}>{st.label}</Badge>
                    {i.payment_claimed_at && i.status === "open" && <div className="mt-1"><Badge cls="bg-violet-100 text-violet-800" title={dateTimeBR(i.payment_claimed_at)}>Cliente disse que pagou</Badge></div>}
                  </td>
                  <td className="td text-xs text-slate-600">
                    {i.status !== "open" ? "Encerrada" :
                      i.automation_paused || i.payment_claimed_at ? "Pausada" :
                      !i.whatsapp_opt_in || i.do_not_contact || !i.customer_phone ? <span className="text-amber-700">Sem permissão de contato</span> : "Ativa"}
                    <div>{i.messages_sent} enviada(s){i.last_message_at ? ` · última ${dateTimeBR(i.last_message_at)}` : ""}</div>
                  </td>
                  <td className="td whitespace-nowrap text-right">
                    {canEdit && i.status === "open" && (
                      <>
                        <button title="Confirmar pagamento (interrompe a régua)" className="btn-ghost px-2 py-1 text-brand-700"
                          onClick={() => quick(i, { status: "paid", payment_claimed_at: i.payment_claimed_at }, `Confirmar pagamento de ${brl(i.amount)} de ${i.customer_name}? As notificações serão interrompidas.`)}>
                          <CheckCircle2 size={16} />
                        </button>
                        {i.automation_paused || i.payment_claimed_at
                          ? <button title="Retomar régua" className="btn-ghost px-2 py-1" onClick={() => quick(i, { automation_paused: false, payment_claimed_at: null }, i.payment_claimed_at ? "O cliente disse que pagou. Conferiu e NÃO houve pagamento? Retomar lembretes?" : null)}><PlayCircle size={16} /></button>
                          : <button title="Pausar régua desta cobrança" className="btn-ghost px-2 py-1" onClick={() => quick(i, { automation_paused: true })}><PauseCircle size={16} /></button>}
                      </>
                    )}
                    {canEdit && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => openEdit(i)}>Editar</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!list.length && <Empty>Nenhuma cobrança neste filtro.</Empty>}
      </div>

      <Modal open={!!edit} title={edit?.id ? "Editar cobrança" : "Nova cobrança"} onClose={() => setEdit(null)}>
        {edit && (
          <form onSubmit={save} className="space-y-3">
            <Field label="Cliente *">
              <select className="input" required value={edit.customer_id} onChange={(e) => setEdit({ ...edit, customer_id: e.target.value })}>
                <option value="">Selecione…</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name} {c.phone ? `· ${phoneBR(c.phone)}` : ""}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Valor (R$) *"><input className="input" required inputMode="decimal" value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} /></Field>
              <Field label="Vencimento *"><input className="input" type="date" required value={edit.due_date} onChange={(e) => setEdit({ ...edit, due_date: e.target.value })} /></Field>
            </div>
            <Field label="Descrição"><input className="input" value={edit.description || ""} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Status">
                <select className="input" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                  <option value="open">Em aberto</option><option value="paid">Paga</option>
                  <option value="canceled">Cancelada</option><option value="renegotiated">Renegociada</option>
                </select>
              </Field>
              <Field label="Nº do título/boleto"><input className="input" value={edit.external_ref || ""} onChange={(e) => setEdit({ ...edit, external_ref: e.target.value })} /></Field>
            </div>
            <Field label="Link de pagamento" hint="Boleto, Pix ou checkout. Vai rastreado nas mensagens para saber se o cliente clicou.">
              <input className="input" value={edit.payment_link || ""} onChange={(e) => setEdit({ ...edit, payment_link: e.target.value })} />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={edit.automation_paused} onChange={(e) => setEdit({ ...edit, automation_paused: e.target.checked })} /> Pausar régua desta cobrança
            </label>
            {err && <p className="text-sm text-red-700">{err}</p>}
            <div className="flex justify-between gap-2">
              {isAdmin && edit.id ? <button type="button" className="btn-ghost text-red-700" onClick={async () => {
                if (!confirm("Excluir esta cobrança?")) return;
                const { error } = await sb.from("invoices").delete().eq("id", edit.id);
                if (error) return alert(error.message);
                setEdit(null); load();
              }}>Excluir</button> : <span />}
              <div className="flex gap-2">
                <button type="button" className="btn-secondary" onClick={() => setEdit(null)}>Cancelar</button>
                <button className="btn-primary" disabled={busy}>Salvar</button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
