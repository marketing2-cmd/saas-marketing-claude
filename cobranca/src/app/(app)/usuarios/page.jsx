"use client";
import { useEffect, useState } from "react";
import { Check, X, UserCheck, Clock } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { Alert, Badge, PageHeader } from "@/components/ui";
import { dateTimeBR } from "@/lib/format";

const ROLES = { viewer: "Leitura", operator: "Operador", admin: "Administrador" };
const ROLE_BADGE = {
  pending: ["Aguardando", "bg-amber-100 text-amber-800"],
  rejected: ["Recusado", "bg-red-100 text-red-800"],
  viewer: ["Leitura", "bg-neutral-100 text-neutral-700"],
  operator: ["Operador", "bg-sky-100 text-sky-800"],
  admin: ["Administrador", "bg-brand-100 text-brand-800"],
};

function initials(u) {
  const base = (u.full_name || u.email || "?").trim();
  return base.split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
}

export default function Usuarios() {
  const { profile, reloadPending } = useApp();
  const sb = supabaseBrowser();
  const [list, setList] = useState([]);
  const [chosen, setChosen] = useState({}); // papel escolhido para cada pedido
  const [busy, setBusy] = useState(null);

  async function load() {
    const { data, error } = await sb.from("profiles").select("*").order("created_at", { ascending: false });
    if (error) alert(error.message);
    setList(data || []);
    reloadPending?.();
  }
  useEffect(() => { load(); }, []);

  async function setRole(u, role) {
    if (role === "admin" && !confirm(`Dar acesso de ADMINISTRADOR para ${u.email}? Ele poderá aprovar outros acessos e mudar configurações.`)) return;
    if (role === "rejected" && !confirm(`Recusar o acesso de ${u.email}?`)) return;
    setBusy(u.id);
    const { error } = await sb.from("profiles").update({ role }).eq("id", u.id);
    setBusy(null);
    if (error) return alert(error.message);
    load();
  }

  const byId = Object.fromEntries(list.map((u) => [u.id, u]));
  const pending = list.filter((u) => u.role === "pending").reverse(); // mais antigos primeiro
  const others = list.filter((u) => u.role !== "pending");

  return (
    <div>
      <PageHeader title="Usuários e acessos" subtitle="Aprove quem pode entrar no sistema e defina o que cada pessoa pode fazer" />

      <section className="card mb-5 p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-neutral-100 px-4 py-3">
          <Clock size={18} className="text-brand-600" />
          <h2 className="font-bold">Pedidos de acesso</h2>
          <Badge cls={pending.length ? "bg-brand-500 text-ink" : "bg-neutral-100 text-neutral-600"}>
            {pending.length} {pending.length === 1 ? "pendente" : "pendentes"}
          </Badge>
        </div>

        {pending.length === 0 ? (
          <div className="flex items-center gap-3 px-4 py-6 text-sm text-neutral-500">
            <UserCheck size={20} className="text-neutral-400" />
            Nenhum pedido aguardando. Quando alguém clicar em “Solicitar acesso” na tela de login, ele aparece aqui.
          </div>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {pending.map((u) => {
              const role = chosen[u.id] || "viewer";
              return (
                <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-bold text-brand-500">{initials(u)}</span>
                  <div className="min-w-[200px] flex-1">
                    <div className="font-semibold">{u.full_name || "Sem nome"}</div>
                    <div className="text-sm text-neutral-500">{u.email} · pediu em {dateTimeBR(u.created_at)}</div>
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <span className="text-neutral-500">Liberar como</span>
                    <select className="input w-auto py-1.5" value={role} onChange={(e) => setChosen({ ...chosen, [u.id]: e.target.value })}>
                      {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </label>
                  <button className="btn-primary" disabled={busy === u.id} onClick={() => setRole(u, role)}>
                    <Check size={16} /> Aprovar
                  </button>
                  <button className="btn-secondary text-red-700" disabled={busy === u.id} onClick={() => setRole(u, "rejected")}>
                    <X size={16} /> Recusar
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Alert kind="info">
        <b>Leitura</b>: vê tudo, não altera. <b>Operador</b>: clientes, cobranças, importação e modelos (sem aprovar).
        <b> Administrador</b>: aprova modelos, régua, configurações, pausa geral e acessos. Recusados não entram no sistema,
        mas podem ser liberados depois.
      </Alert>

      <div className="card mt-4 overflow-x-auto p-0">
        <table className="w-full">
          <thead>
            <tr><th className="th">Nome</th><th className="th">E-mail</th><th className="th">Cadastro</th><th className="th">Situação</th><th className="th">Revisado por</th><th className="th">Alterar papel</th></tr>
          </thead>
          <tbody>
            {others.map((u) => {
              const [label, cls] = ROLE_BADGE[u.role] || [u.role, ""];
              const reviewer = u.reviewed_by ? byId[u.reviewed_by] : null;
              return (
                <tr key={u.id}>
                  <td className="td font-medium">{u.full_name || "—"}{u.id === profile.id && <span className="ml-1 text-xs text-neutral-400">(você)</span>}</td>
                  <td className="td">{u.email}</td>
                  <td className="td">{dateTimeBR(u.created_at)}</td>
                  <td className="td"><Badge cls={cls}>{label}</Badge></td>
                  <td className="td text-xs text-neutral-500">
                    {u.reviewed_at ? <>{reviewer?.full_name || reviewer?.email || "—"}<br />{dateTimeBR(u.reviewed_at)}</> : "—"}
                  </td>
                  <td className="td">
                    <select className="input w-auto py-1" value={u.role} disabled={u.id === profile.id || busy === u.id}
                      title={u.id === profile.id ? "Você não pode alterar o próprio papel" : ""}
                      onChange={(e) => setRole(u, e.target.value)}>
                      {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      <option value="rejected">Recusado (sem acesso)</option>
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
