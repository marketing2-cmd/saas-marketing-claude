"use client";
import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, CheckCircle2 } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { Alert, Badge, Empty, Field, Modal, PageHeader } from "@/components/ui";
import { dateTimeBR, previewTemplate, TEMPLATE_VARS } from "@/lib/format";

const STATUS = {
  draft: { label: "Rascunho", cls: "bg-amber-100 text-amber-800" },
  approved: { label: "Aprovado", cls: "bg-emerald-100 text-emerald-800" },
  archived: { label: "Arquivado", cls: "bg-slate-200 text-slate-600" },
};

const SUGGESTED_BUTTONS = [
  { id: "pagar", label: "Pagar agora", type: "URL", url: "{{link_pagamento}}" },
  { id: "ja_paguei", label: "Já paguei", type: "REPLY" },
];

export default function Modelos() {
  const { canEdit, isAdmin, settings } = useApp();
  const sb = supabaseBrowser();
  const [list, setList] = useState([]);
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState(null);
  const ref = useRef(null);

  async function load() {
    const { data } = await sb.from("message_templates").select("*").order("status").order("name");
    setList(data || []);
  }
  useEffect(() => { load(); }, []);

  function insertVar(v) {
    const el = ref.current;
    const start = el?.selectionStart ?? edit.body.length;
    const end = el?.selectionEnd ?? edit.body.length;
    const body = edit.body.slice(0, start) + v + edit.body.slice(end);
    setEdit({ ...edit, body });
    setTimeout(() => { el?.focus(); el?.setSelectionRange(start + v.length, start + v.length); }, 0);
  }

  async function save(e, approve = false) {
    e?.preventDefault();
    setErr(null);
    const unknown = (edit.body.match(/\{\{[^}]+\}\}/g) || []).filter((v) => !TEMPLATE_VARS.some(([k]) => k === v));
    if (unknown.length) return setErr(`Variáveis desconhecidas: ${unknown.join(", ")}`);
    const payload = { name: edit.name, body: edit.body, buttons: edit.buttons || [] };
    if (approve) payload.status = "approved";
    else if (!edit.id) payload.status = "draft";
    const res = edit.id ? await sb.from("message_templates").update(payload).eq("id", edit.id)
                        : await sb.from("message_templates").insert(payload);
    if (res.error) return setErr(res.error.message);
    setEdit(null); load();
  }

  async function setStatus(t, status) {
    const { error } = await sb.from("message_templates").update({ status }).eq("id", t.id);
    if (error) return alert(error.message.includes("foreign key") ? "Modelo em uso pela régua." : error.message);
    load();
  }

  const setButton = (i, patch) => setEdit({ ...edit, buttons: edit.buttons.map((b, j) => (j === i ? { ...b, ...patch } : b)) });

  return (
    <div>
      <PageHeader title="Modelos de mensagem" subtitle="Só modelos aprovados por um administrador são usados pela régua">
        {canEdit && <button className="btn-primary" onClick={() => { setErr(null); setEdit({ name: "", body: "", buttons: [] }); }}><Plus size={16} /> Novo modelo</button>}
      </PageHeader>

      <Alert kind="info">
        Escreva mensagens curtas, com identificação da empresa, valor, vencimento e o número de atendimento humano —
        este número é só de avisos. Editar um modelo aprovado o devolve para rascunho (precisa de nova aprovação).
      </Alert>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {list.map((t) => (
          <div key={t.id} className="card flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="font-medium">{t.name}</div>
              <Badge cls={STATUS[t.status].cls}>{STATUS[t.status].label}</Badge>
            </div>
            <div className="whitespace-pre-wrap rounded-md bg-[#e7ffdb] p-3 text-sm text-slate-800">{previewTemplate(t.body, settings)}</div>
            {!!t.buttons?.length && (
              <div className="flex flex-wrap gap-1">{t.buttons.map((b) => <Badge key={b.id}>{b.type === "URL" ? "🔗" : "↩"} {b.label}</Badge>)}</div>
            )}
            <div className="text-xs text-slate-500">{t.approved_at ? `Aprovado em ${dateTimeBR(t.approved_at)}` : `Atualizado em ${dateTimeBR(t.updated_at)}`}</div>
            <div className="mt-auto flex flex-wrap gap-2">
              {canEdit && <button className="btn-secondary text-xs" onClick={() => { setErr(null); setEdit({ ...t }); }}>Editar</button>}
              {isAdmin && t.status !== "approved" && <button className="btn-primary text-xs" onClick={() => setStatus(t, "approved")}><CheckCircle2 size={14} /> Aprovar</button>}
              {canEdit && t.status !== "archived" && <button className="btn-ghost text-xs" onClick={() => setStatus(t, "archived")}>Arquivar</button>}
              {canEdit && t.status === "archived" && <button className="btn-ghost text-xs" onClick={() => setStatus(t, "draft")}>Reativar como rascunho</button>}
            </div>
          </div>
        ))}
      </div>
      {!list.length && <Empty>Nenhum modelo ainda.</Empty>}

      <Modal open={!!edit} wide title={edit?.id ? "Editar modelo" : "Novo modelo"} onClose={() => setEdit(null)}>
        {edit && (
          <form onSubmit={save} className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3">
              <Field label="Nome interno *"><input className="input" required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="Texto da mensagem *">
                <textarea ref={ref} className="input font-mono" rows={8} required maxLength={4000} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
              </Field>
              <div>
                <span className="label">Inserir variável</span>
                <div className="flex flex-wrap gap-1">
                  {TEMPLATE_VARS.map(([v, d]) => <button type="button" key={v} title={d} className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs hover:bg-slate-200" onClick={() => insertVar(v)}>{v}</button>)}
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <span className="label">Botões (opcional, até 3)</span>
                  {edit.buttons.length < 3 && (
                    <button type="button" className="btn-ghost px-2 py-0.5 text-xs" onClick={() => {
                      const next = SUGGESTED_BUTTONS.find((s) => !edit.buttons.some((b) => b.id === s.id)) || { id: `b${Date.now()}`, label: "Botão", type: "REPLY" };
                      setEdit({ ...edit, buttons: [...edit.buttons, next] });
                    }}><Plus size={12} /> botão</button>
                  )}
                </div>
                {edit.buttons.map((b, i) => (
                  <div key={i} className="mb-2 grid grid-cols-[90px_1fr_auto] gap-1">
                    <select className="input py-1 text-xs" value={b.type} onChange={(e) => setButton(i, { type: e.target.value })}>
                      <option value="URL">Link</option><option value="REPLY">Resposta</option>
                    </select>
                    <input className="input py-1 text-xs" maxLength={20} value={b.label} onChange={(e) => setButton(i, { label: e.target.value })} placeholder="Texto do botão" />
                    <button type="button" className="btn-ghost px-1" onClick={() => setEdit({ ...edit, buttons: edit.buttons.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
                    {b.type === "URL" && <input className="input col-span-3 py-1 text-xs" value={b.url || ""} onChange={(e) => setButton(i, { url: e.target.value })} placeholder="{{link_pagamento}}" />}
                    {b.type === "REPLY" && <input className="input col-span-3 py-1 text-xs" value={b.id} onChange={(e) => setButton(i, { id: e.target.value.replace(/[^a-z0-9_]/gi, "").toLowerCase() })} placeholder="id (ja_paguei, sair…)" />}
                  </div>
                ))}
                <p className="text-xs text-slate-500">
                  IDs especiais: <code>ja_paguei</code> pausa a régua da cobrança; <code>sair</code> faz o opt-out.
                  Botões em API não oficial podem não aparecer em todos os celulares — o link também deve estar no texto.
                  Ative o envio com botões em Configurações.
                </p>
              </div>
            </div>
            <div>
              <span className="label">Pré-visualização (dados de exemplo)</span>
              <div className="rounded-lg bg-[#efeae2] p-3">
                <div className="whitespace-pre-wrap rounded-lg bg-[#e7ffdb] p-3 text-sm shadow-sm">{previewTemplate(edit.body, settings) || "…"}</div>
                {edit.buttons.map((b, i) => <div key={i} className="mt-1 rounded-lg bg-white p-2 text-center text-sm text-sky-700 shadow-sm">{b.label}</div>)}
              </div>
              <p className="mt-2 text-xs text-slate-500">{edit.body.length} caracteres</p>
            </div>
            {err && <p className="text-sm text-red-700 md:col-span-2">{err}</p>}
            <div className="flex justify-end gap-2 md:col-span-2">
              <button type="button" className="btn-secondary" onClick={() => setEdit(null)}>Cancelar</button>
              <button className="btn-secondary">Salvar</button>
              {isAdmin && <button type="button" className="btn-primary" onClick={(e) => save(e, true)}>Salvar e aprovar</button>}
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
