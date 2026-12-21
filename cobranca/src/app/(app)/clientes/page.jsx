"use client";
import { useCallback, useEffect, useState } from "react";
import { Plus, Search, ShieldOff, ShieldCheck, PauseCircle, Upload } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import Link from "next/link";
import { useApp } from "@/components/AppContext";
import { Badge, Empty, Field, Modal, PageHeader } from "@/components/ui";
import { brl, dateBR, dateTimeBR, phoneBR, INVOICE_STATUS } from "@/lib/format";

const EMPTY = {
  name: "", phone: "", document: "", external_code: "", email: "", notes: "",
  whatsapp_opt_in: false, opt_in_source: "", do_not_contact: false, do_not_contact_reason: "", automation_paused: false,
};

function ContactBadge({ c }) {
  if (c.do_not_contact) return <Badge cls="bg-red-100 text-red-800" title={c.do_not_contact_reason || ""}>Não contatar</Badge>;
  if (!c.phone) return <Badge cls="bg-slate-100 text-slate-600">Sem telefone</Badge>;
  if (!c.whatsapp_opt_in) return <Badge cls="bg-amber-100 text-amber-800">Sem autorização</Badge>;
  if (c.automation_paused) return <Badge cls="bg-slate-200 text-slate-700">Pausado</Badge>;
  return <Badge cls="bg-brand-100 text-brand-800">Autorizado</Badge>;
}

export default function Clientes() {
  const { canEdit, isAdmin } = useApp();
  const sb = supabaseBrowser();
  const [list, setList] = useState([]);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const [edit, setEdit] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const load = useCallback(async () => {
    let query = sb.from("customers").select("*").order("name").limit(500);
    if (q.trim()) {
      const t = q.trim().replace(/[,()%]/g, " ");
      const digits = t.replace(/\D/g, "");
      query = query.or([`name.ilike.%${t}%`, `external_code.ilike.%${t}%`, `email.ilike.%${t}%`,
        ...(digits.length >= 3 ? [`phone.ilike.%${digits}%`, `document.ilike.%${digits}%`] : [])].join(","));
    }
    if (filter === "authorized") query = query.eq("whatsapp_opt_in", true).eq("do_not_contact", false);
    if (filter === "no_optin") query = query.eq("whatsapp_opt_in", false);
    if (filter === "blocked") query = query.eq("do_not_contact", true);
    const { data } = await query;
    setList(data || []);
  }, [q, filter]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const payload = { ...edit };
    delete payload.id; delete payload.created_at; delete payload.updated_at; delete payload.opt_in_at; delete payload.phone_raw;
    for (const k of ["document", "external_code", "email", "phone"]) if (payload[k] === "") payload[k] = null;
    if (payload.whatsapp_opt_in && !payload.opt_in_source) { setBusy(false); return setErr("Informe a origem da autorização (ex.: contrato, formulário)."); }
    const res = edit.id
      ? await sb.from("customers").update(payload).eq("id", edit.id)
      : await sb.from("customers").insert(payload);
    setBusy(false);
    if (res.error) return setErr(res.error.message.includes("duplicate") ? "Já existe cliente com esse CPF/CNPJ ou código." : res.error.message);
    setEdit(null); load();
  }

  async function openDetail(c) {
    const [{ data: inv }, { data: log }] = await Promise.all([
      sb.from("invoices_overview").select("*").eq("customer_id", c.id).order("due_date", { ascending: false }),
      sb.from("contact_consent_log").select("*").eq("customer_id", c.id).order("created_at", { ascending: false }),
    ]);
    setDetail({ c, inv: inv || [], log: log || [] });
  }

  async function remove(c) {
    if (!confirm(`Excluir ${c.name} e todas as cobranças dele?`)) return;
    const { error } = await sb.from("customers").delete().eq("id", c.id);
    if (error) return alert(error.message);
    setDetail(null); load();
  }

  return (
    <div>
      <PageHeader title="Clientes">
        {canEdit && <Link href="/importar" className="btn-secondary"><Upload size={16} /> Importar planilha</Link>}
        {canEdit && <button className="btn-primary" onClick={() => { setErr(null); setEdit({ ...EMPTY }); }}><Plus size={16} /> Novo cliente</button>}
      </PageHeader>

      <div className="mb-3 flex flex-wrap gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="absolute left-2.5 top-2.5 text-slate-400" size={16} />
          <input className="input pl-8" placeholder="Buscar por nome, telefone, CPF/CNPJ, código…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input w-auto" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">Todos</option>
          <option value="authorized">Autorizados</option>
          <option value="no_optin">Sem autorização</option>
          <option value="blocked">Não contatar</option>
        </select>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr><th className="th">Nome</th><th className="th">WhatsApp</th><th className="th">CPF/CNPJ</th><th className="th">Código</th><th className="th">Contato</th><th className="th"></th></tr></thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="td font-medium"><button className="text-left hover:underline" onClick={() => openDetail(c)}>{c.name}</button></td>
                <td className="td">{phoneBR(c.phone)}</td>
                <td className="td">{c.document || "—"}</td>
                <td className="td">{c.external_code || "—"}</td>
                <td className="td"><ContactBadge c={c} /></td>
                <td className="td text-right">{canEdit && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => { setErr(null); setEdit({ ...EMPTY, ...c, phone: c.phone_raw || c.phone || "" }); }}>Editar</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <Empty>Nenhum cliente encontrado. Cadastre ou importe uma planilha.</Empty>}
      </div>

      <Modal open={!!edit} wide title={edit?.id ? "Editar cliente" : "Novo cliente"} onClose={() => setEdit(null)}>
        {edit && (
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome *"><input className="input" required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="WhatsApp" hint="Com DDD. O DDI 55 é adicionado automaticamente."><input className="input" value={edit.phone || ""} onChange={(e) => setEdit({ ...edit, phone: e.target.value, phone_raw: undefined })} /></Field>
              <Field label="CPF/CNPJ"><input className="input" value={edit.document || ""} onChange={(e) => setEdit({ ...edit, document: e.target.value })} /></Field>
              <Field label="Código do cliente"><input className="input" value={edit.external_code || ""} onChange={(e) => setEdit({ ...edit, external_code: e.target.value })} /></Field>
              <Field label="E-mail"><input className="input" type="email" value={edit.email || ""} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
            </div>
            <fieldset className="space-y-3 rounded-md border border-slate-200 p-3">
              <legend className="px-1 text-sm font-semibold">Permissão de contato</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={edit.whatsapp_opt_in} onChange={(e) => setEdit({ ...edit, whatsapp_opt_in: e.target.checked })} />
                <span>O cliente <b>autorizou</b> receber avisos de cobrança pelo WhatsApp. Sem isso, nenhuma mensagem é enviada.</span>
              </label>
              {edit.whatsapp_opt_in && (
                <Field label="Origem da autorização *" hint="Onde/como o cliente autorizou (contrato, formulário, gravação…)">
                  <input className="input" value={edit.opt_in_source || ""} onChange={(e) => setEdit({ ...edit, opt_in_source: e.target.value })} />
                </Field>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={edit.do_not_contact} onChange={(e) => setEdit({ ...edit, do_not_contact: e.target.checked })} />
                <span><b>Não contatar</b> (bloqueio — prevalece sobre a autorização)</span>
              </label>
              {edit.do_not_contact && (
                <Field label="Motivo do bloqueio"><input className="input" value={edit.do_not_contact_reason || ""} onChange={(e) => setEdit({ ...edit, do_not_contact_reason: e.target.value })} /></Field>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={edit.automation_paused} onChange={(e) => setEdit({ ...edit, automation_paused: e.target.checked })} />
                <span>Pausar automações só deste cliente</span>
              </label>
            </fieldset>
            <Field label="Observações"><textarea className="input" rows={2} value={edit.notes || ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
            {err && <p className="text-sm text-red-700">{err}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setEdit(null)}>Cancelar</button>
              <button className="btn-primary" disabled={busy}>Salvar</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!detail} wide title={detail?.c.name} onClose={() => setDetail(null)}>
        {detail && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-4">
              <span>WhatsApp: <b>{phoneBR(detail.c.phone)}</b></span>
              <ContactBadge c={detail.c} />
              {detail.c.opt_in_at && <span className="text-slate-500">Autorizado em {dateTimeBR(detail.c.opt_in_at)} ({detail.c.opt_in_source})</span>}
            </div>
            <div>
              <h3 className="mb-1 font-semibold">Cobranças</h3>
              <table className="w-full">
                <thead><tr><th className="th">Vencimento</th><th className="th">Valor</th><th className="th">Descrição</th><th className="th">Status</th><th className="th">Msgs</th></tr></thead>
                <tbody>{detail.inv.map((i) => (
                  <tr key={i.id}><td className="td">{dateBR(i.due_date)}</td><td className="td">{brl(i.amount)}</td><td className="td">{i.description || "—"}</td>
                    <td className="td"><Badge cls={INVOICE_STATUS[i.display_status]?.cls}>{INVOICE_STATUS[i.display_status]?.label}</Badge></td><td className="td">{i.messages_sent}</td></tr>
                ))}</tbody>
              </table>
              {!detail.inv.length && <p className="text-slate-500">Nenhuma cobrança.</p>}
            </div>
            <div>
              <h3 className="mb-1 font-semibold">Histórico de permissões</h3>
              <ul className="space-y-1">
                {detail.log.map((l) => (
                  <li key={l.id} className="flex items-center gap-2">
                    {l.action === "opt_in" || l.action === "unblock" ? <ShieldCheck size={14} className="text-brand-700" /> : l.action === "pause" || l.action === "resume" ? <PauseCircle size={14} /> : <ShieldOff size={14} className="text-red-700" />}
                    <span>{dateTimeBR(l.created_at)}</span>
                    <b>{{ opt_in: "Autorizou", opt_out: "Retirou autorização", block: "Bloqueado", unblock: "Desbloqueado", pause: "Pausado", resume: "Retomado" }[l.action]}</b>
                    <span className="text-slate-500">{l.source || l.notes || ""}</span>
                  </li>
                ))}
                {!detail.log.length && <li className="text-slate-500">Sem registros.</li>}
              </ul>
            </div>
            {isAdmin && <div className="text-right"><button className="btn-danger" onClick={() => remove(detail.c)}>Excluir cliente</button></div>}
          </div>
        )}
      </Modal>
    </div>
  );
}
