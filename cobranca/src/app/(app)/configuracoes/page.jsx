"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser, callFunction } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { Alert, Badge, Field, PageHeader } from "@/components/ui";
import { MODE, WEEKDAYS, phoneBR } from "@/lib/format";

const EDITABLE = [
  "company_name", "human_contact_phone", "timezone", "send_mode", "test_phone_whitelist", "policy_validated",
  "window_start", "window_end", "allowed_weekdays", "max_messages_per_customer_day", "daily_send_limit",
  "min_seconds_between_sends", "batch_size", "use_buttons", "auto_reply_enabled", "auto_reply_text",
  "opt_out_keywords", "opt_out_confirmation_text", "paid_keywords", "paid_claim_reply_text",
];

const CHECKLIST = [
  "Todos os clientes que vão receber mensagens têm autorização de contato registrada (origem preenchida).",
  "Os modelos foram revisados (identificação da empresa, valor correto, sem ameaças ou exposição do devedor — CDC art. 42).",
  "A régua foi testada no modo simulação e no modo teste, incluindo leitura, clique, “já paguei” e SAIR.",
  "Horários e limites de envio respeitam as políticas do WhatsApp e da operação (sem envios de madrugada/domingo).",
  "O número de atendimento humano está correto e é divulgado em todas as mensagens.",
  "A equipe sabe que a Z-API não é a API oficial: há risco de bloqueio do número; volume e frequência foram limitados.",
];

export default function Configuracoes() {
  const { settings, reloadSettings, isAdmin } = useApp();
  const [running, setRunning] = useState(false);
  async function runNow() {
    setRunning(true);
    try {
      const r = await callFunction("automation-runner", { source: "manual" });
      alert(`Planejadas: ${r.planned} · Enviadas: ${r.sent} · Falhas: ${r.failed}${r.note ? `\n${r.note}` : ""}`);
    } catch (e) { alert(e.message); }
    setRunning(false);
  }
  const [s, setS] = useState(null);
  const [msg, setMsg] = useState(null);
  const [status, setStatus] = useState(null);
  const [checks, setChecks] = useState([]);
  const [test, setTest] = useState({ phone: "", message: "Teste de integração do sistema de cobrança." });

  useEffect(() => {
    if (settings) setS({ ...settings, test_phone_whitelist: settings.test_phone_whitelist.join("\n"),
      opt_out_keywords: settings.opt_out_keywords.join(", "), paid_keywords: settings.paid_keywords.join(", ") });
  }, [settings]);

  useEffect(() => { if (isAdmin) callFunction("send-test", { action: "status" }).then(setStatus).catch((e) => setStatus({ error: e.message })); }, [isAdmin]);

  if (!s) return null;

  async function save(patch = {}) {
    setMsg(null);
    const p = {};
    for (const k of EDITABLE) p[k] = s[k];
    Object.assign(p, patch);
    if (typeof p.test_phone_whitelist === "string") p.test_phone_whitelist = p.test_phone_whitelist.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
    for (const k of ["opt_out_keywords", "paid_keywords"]) if (typeof p[k] === "string") p[k] = p[k].split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    const { error } = await supabaseBrowser().from("settings").update(p).eq("id", 1);
    if (error) return setMsg({ kind: "error", text: error.message.includes("live_requires_validation") ? "Para o modo Produção, conclua a validação de políticas abaixo." : error.message });
    setMsg({ kind: "ok", text: "Configurações salvas." });
    reloadSettings();
  }

  async function sendTest() {
    setMsg(null);
    try {
      await callFunction("send-test", { action: "send", phone: test.phone, message: test.message });
      setMsg({ kind: "ok", text: "Mensagem de teste enviada. Confira o WhatsApp e o histórico." });
    } catch (e) { setMsg({ kind: "error", text: e.message }); }
  }

  const set = (k) => (e) => setS({ ...s, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  if (!isAdmin) return <div className="card p-6 text-sm text-slate-600">Apenas administradores.</div>;

  return (
    <div className="space-y-4">
      <PageHeader title="Configurações">
        <button className="btn-secondary" disabled={running} onClick={runNow}>{running ? "Executando…" : "Executar automação agora"}</button>
        <button className="btn-primary" onClick={() => save()}>Salvar</button>
      </PageHeader>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <section className="card space-y-3">
        <h2 className="font-semibold">Modo de envio</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {Object.entries(MODE).map(([k, v]) => (
            <label key={k} className={`cursor-pointer rounded-md border p-3 ${s.send_mode === k ? "border-brand-600 ring-2 ring-brand-100" : "border-slate-200"}`}>
              <input type="radio" name="mode" className="mr-2" checked={s.send_mode === k} onChange={() => setS({ ...s, send_mode: k })} />
              <Badge cls={v.cls}>{v.label}</Badge>
              <p className="mt-1 text-xs text-slate-500">{v.hint}</p>
            </label>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          Produção exige <b>duas travas</b>: a validação de políticas abaixo e o secret <code>ZAPI_LIVE_ENABLED=true</code> no servidor
          (Edge Functions). Sem as duas, nada sai para clientes. Ao trocar de modo, mensagens ainda na fila do modo anterior são canceladas.
        </p>
        <Field label="Números de teste (um por linha)" hint="No modo Teste, só estes números recebem mensagens — e só se forem clientes cadastrados com cobranças.">
          <textarea className="input font-mono" rows={3} value={s.test_phone_whitelist} onChange={set("test_phone_whitelist")} />
        </Field>
        {settings.test_phone_whitelist.length > 0 && <p className="text-xs text-slate-500">Normalizados: {settings.test_phone_whitelist.map(phoneBR).join(", ")}</p>}
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Validação de regras e políticas (libera o modo Produção)</h2>
        {settings.policy_validated ? (
          <Alert kind="ok">Validado em {new Date(settings.policy_validated_at).toLocaleString("pt-BR")}.{" "}
            <button className="underline" onClick={() => save({ policy_validated: false, send_mode: settings.send_mode === "live" ? "test" : settings.send_mode })}>Revogar validação</button>
          </Alert>
        ) : (
          <>
            {CHECKLIST.map((c, i) => (
              <label key={i} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={checks.includes(i)} onChange={(e) => setChecks(e.target.checked ? [...checks, i] : checks.filter((x) => x !== i))} /> {c}
              </label>
            ))}
            <button className="btn-secondary" disabled={checks.length !== CHECKLIST.length} onClick={() => save({ policy_validated: true })}>Registrar validação</button>
          </>
        )}
      </section>

      <section className="card grid gap-3 sm:grid-cols-2">
        <h2 className="font-semibold sm:col-span-2">Empresa e atendimento</h2>
        <Field label="Nome da empresa ({{empresa}})"><input className="input" value={s.company_name} onChange={set("company_name")} /></Field>
        <Field label="WhatsApp do atendimento humano ({{numero_atendimento}})" hint="Outro número, onde pessoas conversam com o cliente."><input className="input" value={s.human_contact_phone} onChange={set("human_contact_phone")} /></Field>
        <Field label="Fuso horário"><input className="input" value={s.timezone} onChange={set("timezone")} /></Field>
      </section>

      <section className="card grid gap-3 sm:grid-cols-3">
        <h2 className="font-semibold sm:col-span-3">Horários e limites</h2>
        <Field label="Janela global — início"><input type="time" className="input" value={s.window_start.slice(0, 5)} onChange={set("window_start")} /></Field>
        <Field label="Janela global — fim"><input type="time" className="input" value={s.window_end.slice(0, 5)} onChange={set("window_end")} /></Field>
        <div>
          <span className="label">Dias permitidos</span>
          <div className="flex flex-wrap gap-1">
            {WEEKDAYS.map(([n, l]) => (
              <button type="button" key={n} onClick={() => setS({ ...s, allowed_weekdays: s.allowed_weekdays.includes(n) ? s.allowed_weekdays.filter((x) => x !== n) : [...s.allowed_weekdays, n].sort() })}
                className={`rounded px-2 py-1 text-xs ${s.allowed_weekdays.includes(n) ? "bg-brand-700 text-white" : "bg-slate-100"}`}>{l}</button>
            ))}
          </div>
        </div>
        <Field label="Máx. lembretes por cliente/dia"><input type="number" min={1} max={5} className="input" value={s.max_messages_per_customer_day} onChange={set("max_messages_per_customer_day")} /></Field>
        <Field label="Máx. envios por dia (total)"><input type="number" min={1} className="input" value={s.daily_send_limit} onChange={set("daily_send_limit")} /></Field>
        <Field label="Intervalo mínimo entre envios (s)" hint="Com variação aleatória de até 2x."><input type="number" min={1} max={120} className="input" value={s.min_seconds_between_sends} onChange={set("min_seconds_between_sends")} /></Field>
        <Field label="Mensagens por execução (a cada 5 min)"><input type="number" min={1} max={50} className="input" value={s.batch_size} onChange={set("batch_size")} /></Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={s.use_buttons} onChange={set("use_buttons")} /> Enviar botões quando o modelo tiver (cai para texto se a Z-API recusar)</label>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Mensagens recebidas (o número não conversa)</h2>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.auto_reply_enabled} onChange={set("auto_reply_enabled")} /> Responder automaticamente com o número de atendimento (no máximo 1x a cada 24h por cliente)</label>
        <Field label="Resposta automática"><textarea className="input" rows={3} value={s.auto_reply_text} onChange={set("auto_reply_text")} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Palavras de opt-out (separadas por vírgula)"><input className="input" value={s.opt_out_keywords} onChange={set("opt_out_keywords")} /></Field>
          <Field label="Palavras de “já paguei”"><input className="input" value={s.paid_keywords} onChange={set("paid_keywords")} /></Field>
          <Field label="Confirmação de opt-out"><textarea className="input" rows={3} value={s.opt_out_confirmation_text} onChange={set("opt_out_confirmation_text")} /></Field>
          <Field label="Resposta ao “já paguei”"><textarea className="input" rows={3} value={s.paid_claim_reply_text} onChange={set("paid_claim_reply_text")} /></Field>
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Integração Z-API</h2>
        <p className="text-xs text-slate-500">As credenciais ficam só nos secrets das Edge Functions do Supabase — nunca neste navegador nem no banco.</p>
        {status?.error ? <Alert kind="error">Não foi possível consultar as funções: {status.error}</Alert> : status && (
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge cls={status.zapi_configured ? "bg-brand-100 text-brand-800" : "bg-red-100 text-red-800"}>Credenciais {status.zapi_configured ? "configuradas" : "ausentes"}</Badge>
            <Badge cls={status.zapi_connected ? "bg-brand-100 text-brand-800" : "bg-amber-100 text-amber-800"}>Instância {status.zapi_connected ? "conectada" : "desconectada"}</Badge>
            <Badge cls={status.live_secret_enabled ? "bg-red-100 text-red-800" : "bg-slate-100 text-slate-700"}>Trava de produção no servidor: {status.live_secret_enabled ? "LIBERADA" : "travada"}</Badge>
            <Badge cls={status.cron_secret_configured ? "bg-brand-100 text-brand-800" : "bg-red-100 text-red-800"}>Cron {status.cron_secret_configured ? "ok" : "sem secret"}</Badge>
            <Badge cls={status.webhook_secret_configured ? "bg-brand-100 text-brand-800" : "bg-red-100 text-red-800"}>Webhook {status.webhook_secret_configured ? "ok" : "sem secret"}</Badge>
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-[200px_1fr_auto]">
          <input className="input" placeholder="Número da lista de teste" value={test.phone} onChange={(e) => setTest({ ...test, phone: e.target.value })} />
          <input className="input" value={test.message} onChange={(e) => setTest({ ...test, message: e.target.value })} />
          <button className="btn-secondary" onClick={sendTest}>Enviar teste real</button>
        </div>
      </section>
    </div>
  );
}
