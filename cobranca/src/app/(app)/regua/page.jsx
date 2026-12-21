"use client";
import { useEffect, useState } from "react";
import { Plus, GitBranch, Clock, CalendarDays } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { Alert, Badge, Empty, Field, Modal, PageHeader } from "@/components/ui";
import { CONDITIONS, WEEKDAYS, offsetLabel, previewTemplate } from "@/lib/format";

const EMPTY = {
  name: "", active: false, sort_order: 0, offset_days: -3, tolerance_days: 2, template_id: "",
  send_time_start: "09:00", send_time_end: "18:00", weekdays: [1, 2, 3, 4, 5],
  condition_type: "always", depends_on_rule_id: null, wait_hours: 0, min_amount: null, max_amount: null,
};

export default function Regua() {
  const { isAdmin, settings } = useApp();
  const sb = supabaseBrowser();
  const [rules, setRules] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState(null);

  async function load() {
    const [{ data: r }, { data: t }] = await Promise.all([
      sb.from("automation_rules").select("*").order("offset_days").order("sort_order"),
      sb.from("message_templates").select("id, name, status, body").neq("status", "archived").order("name"),
    ]);
    setRules(r || []); setTemplates(t || []);
  }
  useEffect(() => { load(); }, []);

  const tpl = (id) => templates.find((t) => t.id === id);
  const ruleName = (id) => rules.find((r) => r.id === id)?.name || "—";

  async function save(e) {
    e.preventDefault();
    setErr(null);
    const p = { ...edit };
    delete p.id; delete p.created_at; delete p.updated_at;
    p.offset_days = Number(p.offset_days); p.tolerance_days = Number(p.tolerance_days); p.wait_hours = Number(p.wait_hours);
    p.min_amount = p.min_amount === "" || p.min_amount === null ? null : Number(p.min_amount);
    p.max_amount = p.max_amount === "" || p.max_amount === null ? null : Number(p.max_amount);
    if (p.condition_type === "always") { p.depends_on_rule_id = null; p.wait_hours = 0; }
    if (p.condition_type !== "always" && !p.depends_on_rule_id) return setErr("Escolha a etapa anterior para a condição.");
    if (!p.weekdays.length) return setErr("Escolha ao menos um dia da semana.");
    if (p.active && tpl(p.template_id)?.status !== "approved") return setErr("Só é possível ativar etapas com modelo APROVADO.");
    const res = edit.id ? await sb.from("automation_rules").update(p).eq("id", edit.id) : await sb.from("automation_rules").insert(p);
    if (res.error) return setErr(res.error.message);
    setEdit(null); load();
  }

  async function toggle(r) {
    if (!r.active && tpl(r.template_id)?.status !== "approved") return alert("O modelo desta etapa precisa estar aprovado.");
    const { error } = await sb.from("automation_rules").update({ active: !r.active }).eq("id", r.id);
    if (error) return alert(error.message);
    load();
  }

  async function remove(r) {
    if (!confirm(`Excluir a etapa "${r.name}"? O histórico de mensagens é mantido.`)) return;
    const { error } = await sb.from("automation_rules").delete().eq("id", r.id);
    if (error) return alert(error.code === "23503" ? "Outra etapa depende desta (condição). Altere ou exclua a etapa dependente primeiro." : error.message);
    setEdit(null); load();
  }

  // agrupa por dia relativo para o desenho da régua
  const byDay = rules.reduce((acc, r) => ((acc[r.offset_days] ||= []).push(r), acc), {});

  return (
    <div>
      <PageHeader title="Régua de automação" subtitle="Quando, o quê e sob qual condição cada lembrete é enviado">
        {isAdmin && <button className="btn-primary" onClick={() => { setErr(null); setEdit({ ...EMPTY, template_id: templates.find((t) => t.status === "approved")?.id || "" }); }}><Plus size={16} /> Nova etapa</button>}
      </PageHeader>

      <div className="mb-4 space-y-2">
        <Alert kind="info">
          Cada etapa dispara no máximo <b>uma vez por cobrança</b>. A régua só considera cobranças <b>em aberto</b> de clientes com
          <b> permissão de contato</b>, e para sozinha quando a cobrança é paga, cancelada, pausada ou o cliente responde “já paguei”.
          Janela global: {settings?.window_start?.slice(0, 5)}–{settings?.window_end?.slice(0, 5)}, máx. {settings?.max_messages_per_customer_day} msg/cliente/dia.
        </Alert>
        <Alert kind="warn">
          “Abriu” depende da confirmação de leitura do cliente (se desativada, a mensagem nunca aparece como lida). “Clicou” vem do
          link de pagamento rastreado ou de um botão respondido.
        </Alert>
      </div>

      {!rules.length && <Empty>Nenhuma etapa. Crie a primeira — por exemplo “3 dias antes do vencimento”.</Empty>}

      <ol className="relative ml-3 border-l-2 border-emerald-200">
        {Object.keys(byDay).map(Number).sort((a, b) => a - b).map((day) => (
          <li key={day} className="mb-6 ml-6">
            <span className={`absolute -left-[9px] mt-1 h-4 w-4 rounded-full border-2 border-white ${day < 0 ? "bg-sky-500" : day === 0 ? "bg-amber-500" : "bg-red-500"}`} />
            <div className="mb-2 text-sm font-semibold text-slate-700">D{day >= 0 ? "+" : ""}{day} · {offsetLabel(day)}</div>
            <div className="grid gap-2 md:grid-cols-2">
              {byDay[day].map((r) => {
                const t = tpl(r.template_id);
                return (
                  <div key={r.id} className={`card ${r.active ? "" : "opacity-60"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium">{r.name}</div>
                        <div className="text-xs text-slate-500">Modelo: {t?.name || "?"} {t && t.status !== "approved" && <Badge cls="bg-amber-100 text-amber-800">não aprovado</Badge>}</div>
                      </div>
                      <label className="flex cursor-pointer items-center gap-1 text-xs">
                        <input type="checkbox" disabled={!isAdmin} checked={r.active} onChange={() => toggle(r)} /> {r.active ? "Ativa" : "Inativa"}
                      </label>
                    </div>
                    {r.condition_type !== "always" && (
                      <div className="mt-2 flex items-center gap-1 rounded bg-violet-50 px-2 py-1 text-xs text-violet-900">
                        <GitBranch size={12} /> Se “{ruleName(r.depends_on_rule_id)}”: <b>{CONDITIONS[r.condition_type]}</b>
                        {r.wait_hours > 0 && <> · após {r.wait_hours}h</>}
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
                      <span className="flex items-center gap-1"><Clock size={12} /> {r.send_time_start.slice(0, 5)}–{r.send_time_end.slice(0, 5)}</span>
                      <span className="flex items-center gap-1"><CalendarDays size={12} /> {WEEKDAYS.filter(([n]) => r.weekdays.includes(n)).map(([, l]) => l).join(", ")}</span>
                      {r.tolerance_days > 0 && <span>recupera até {r.tolerance_days} dia(s)</span>}
                      {(r.min_amount || r.max_amount) && <span>valor {r.min_amount ? `≥ ${r.min_amount}` : ""} {r.max_amount ? `≤ ${r.max_amount}` : ""}</span>}
                    </div>
                    {isAdmin && <button className="btn-ghost mt-2 px-2 py-1 text-xs" onClick={() => { setErr(null); setEdit({ ...EMPTY, ...r }); }}>Editar</button>}
                  </div>
                );
              })}
            </div>
          </li>
        ))}
      </ol>

      <Modal open={!!edit} wide title={edit?.id ? "Editar etapa" : "Nova etapa"} onClose={() => setEdit(null)}>
        {edit && (
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome da etapa *"><input className="input" required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ex.: Lembrete 3 dias antes" /></Field>
              <Field label="Modelo de mensagem *">
                <select className="input" required value={edit.template_id} onChange={(e) => setEdit({ ...edit, template_id: e.target.value })}>
                  <option value="">Selecione…</option>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.status !== "approved" ? " (rascunho)" : ""}</option>)}
                </select>
              </Field>
            </div>

            <fieldset className="grid gap-3 rounded-md border border-slate-200 p-3 sm:grid-cols-3">
              <legend className="px-1 text-sm font-semibold">Quando</legend>
              <Field label="Momento">
                <select className="input" value={Math.sign(edit.offset_days)} onChange={(e) => {
                  const s = Number(e.target.value); const n = Math.abs(edit.offset_days) || 1;
                  setEdit({ ...edit, offset_days: s === 0 ? 0 : s * n });
                }}>
                  <option value={-1}>Antes do vencimento</option><option value={0}>No dia do vencimento</option><option value={1}>Após o vencimento</option>
                </select>
              </Field>
              {edit.offset_days !== 0 && (
                <Field label="Dias">
                  <input className="input" type="number" min={1} max={365} value={Math.abs(edit.offset_days)}
                    onChange={(e) => setEdit({ ...edit, offset_days: Math.sign(edit.offset_days) * Math.max(1, Number(e.target.value)) })} />
                </Field>
              )}
              <Field label="Recuperar até (dias)" hint="Se o dia certo caiu fora da janela (fim de semana, pausa), envia nos dias seguintes.">
                <input className="input" type="number" min={0} max={30} value={edit.tolerance_days} onChange={(e) => setEdit({ ...edit, tolerance_days: e.target.value })} />
              </Field>
              <Field label="Das"><input className="input" type="time" value={edit.send_time_start.slice(0, 5)} onChange={(e) => setEdit({ ...edit, send_time_start: e.target.value })} /></Field>
              <Field label="Até"><input className="input" type="time" value={edit.send_time_end.slice(0, 5)} onChange={(e) => setEdit({ ...edit, send_time_end: e.target.value })} /></Field>
              <div>
                <span className="label">Dias da semana</span>
                <div className="flex flex-wrap gap-1">
                  {WEEKDAYS.map(([n, l]) => (
                    <button type="button" key={n} onClick={() => setEdit({ ...edit, weekdays: edit.weekdays.includes(n) ? edit.weekdays.filter((x) => x !== n) : [...edit.weekdays, n].sort() })}
                      className={`rounded px-2 py-1 text-xs ${edit.weekdays.includes(n) ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>{l}</button>
                  ))}
                </div>
              </div>
            </fieldset>

            <fieldset className="grid gap-3 rounded-md border border-slate-200 p-3 sm:grid-cols-3">
              <legend className="px-1 text-sm font-semibold">Condição</legend>
              <Field label="Enviar quando">
                <select className="input" value={edit.condition_type} onChange={(e) => setEdit({ ...edit, condition_type: e.target.value })}>
                  {Object.entries(CONDITIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              {edit.condition_type !== "always" && (
                <>
                  <Field label="Etapa anterior">
                    <select className="input" value={edit.depends_on_rule_id || ""} onChange={(e) => setEdit({ ...edit, depends_on_rule_id: e.target.value || null })}>
                      <option value="">Selecione…</option>
                      {rules.filter((r) => r.id !== edit.id && r.offset_days <= edit.offset_days).map((r) => <option key={r.id} value={r.id}>{r.name} (D{r.offset_days >= 0 ? "+" : ""}{r.offset_days})</option>)}
                    </select>
                  </Field>
                  <Field label="Aguardar (horas) após a anterior" hint="Tempo para o cliente ler/clicar antes de avaliar.">
                    <input className="input" type="number" min={0} max={720} value={edit.wait_hours} onChange={(e) => setEdit({ ...edit, wait_hours: e.target.value })} />
                  </Field>
                </>
              )}
              <Field label="Valor mínimo (opcional)"><input className="input" type="number" step="0.01" value={edit.min_amount ?? ""} onChange={(e) => setEdit({ ...edit, min_amount: e.target.value })} /></Field>
              <Field label="Valor máximo (opcional)"><input className="input" type="number" step="0.01" value={edit.max_amount ?? ""} onChange={(e) => setEdit({ ...edit, max_amount: e.target.value })} /></Field>
            </fieldset>

            {edit.template_id && (
              <div className="whitespace-pre-wrap rounded-md bg-[#e7ffdb] p-3 text-sm">{previewTemplate(tpl(edit.template_id)?.body, settings)}</div>
            )}

            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Etapa ativa
            </label>
            {err && <p className="text-sm text-red-700">{err}</p>}
            <div className="flex justify-between">
              {edit.id ? <button type="button" className="btn-ghost text-red-700" onClick={() => remove(edit)}>Excluir</button> : <span />}
              <div className="flex gap-2">
                <button type="button" className="btn-secondary" onClick={() => setEdit(null)}>Cancelar</button>
                <button className="btn-primary">Salvar</button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
