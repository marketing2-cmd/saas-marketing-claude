"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  LayoutDashboard, Users, Receipt, Upload, MessageSquareText, Workflow, History,
  Settings, ShieldCheck, LogOut, Pause, Play, Menu,
} from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "./AppContext";
import { Badge, Modal } from "./ui";
import { MODE } from "@/lib/format";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/cobrancas", label: "Cobranças", icon: Receipt },
  { href: "/importar", label: "Importar planilha", icon: Upload, edit: true },
  { href: "/modelos", label: "Modelos de mensagem", icon: MessageSquareText },
  { href: "/regua", label: "Régua de automação", icon: Workflow },
  { href: "/mensagens", label: "Histórico de mensagens", icon: History },
  { href: "/configuracoes", label: "Configurações", icon: Settings, admin: true },
  { href: "/usuarios", label: "Usuários e acessos", icon: ShieldCheck, admin: true, badge: true },
];

function PauseButton() {
  const { settings, reloadSettings, isAdmin } = useApp();
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (!settings) return null;
  const paused = settings.automations_paused;

  async function toggle(nextPaused) {
    setBusy(true);
    const { error } = await supabaseBrowser().from("settings")
      .update({ automations_paused: nextPaused, paused_reason: nextPaused ? reason || null : null })
      .eq("id", 1);
    setBusy(false);
    if (error) return alert(error.message);
    setConfirm(false); setReason("");
    reloadSettings();
  }

  return (
    <>
      <button
        disabled={!isAdmin || busy}
        title={isAdmin ? "" : "Apenas administradores"}
        onClick={() => (paused ? toggle(false) : setConfirm(true))}
        className={paused ? "btn bg-brand-500 font-semibold text-ink hover:bg-brand-400" : "btn bg-red-700 font-semibold text-white hover:bg-red-800"}
      >
        {paused ? <Play size={16} /> : <Pause size={16} />}
        {paused ? "Retomar automações" : "Pausar todas as automações"}
      </button>
      <Modal open={confirm} title="Pausar todas as automações?" onClose={() => setConfirm(false)}>
        <p className="mb-3 text-sm text-slate-600">
          Nenhum lembrete de cobrança será planejado ou enviado até alguém retomar. Mensagens já na fila ficam
          aguardando (e expiram após 12h).
        </p>
        <input className="input mb-3" placeholder="Motivo (opcional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={() => setConfirm(false)}>Cancelar</button>
          <button className="btn-danger" disabled={busy} onClick={() => toggle(true)}>Pausar agora</button>
        </div>
      </Modal>
    </>
  );
}

export default function Shell({ children }) {
  const { profile, settings, isAdmin, canEdit, pendingCount } = useApp();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const mode = settings ? MODE[settings.send_mode] : null;

  async function logout() {
    await supabaseBrowser().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const items = NAV.filter((n) => (!n.admin || isAdmin) && (!n.edit || canEdit));

  return (
    <div className="flex min-h-screen">
      <aside className={`${open ? "block" : "hidden"} fixed inset-y-0 z-40 w-64 flex-col bg-ink text-white md:static md:flex`}>
        <div className="px-5 pb-3 pt-5 text-xl font-extrabold tracking-tight">
          PAGANÓS<span className="text-brand-500">+</span>
        </div>
        <div className="mx-3 mb-3 rounded-xl bg-gradient-to-r from-brand-500 to-brand-400 px-3 py-2.5 text-ink">
          <div className="truncate text-sm font-bold">{settings?.company_name}</div>
          <div className="text-xs font-medium">{mode ? `Modo ${mode.label.toLowerCase()}` : ""}</div>
        </div>
        <nav className="flex-1 space-y-0.5 p-2">
          {items.map(({ href, label, icon: Icon, badge }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link key={href} href={href} onClick={() => setOpen(false)}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${active ? "bg-brand-500 font-bold text-ink shadow-[0_8px_20px_-10px_rgba(255,90,31,.8)]" : "text-neutral-400 hover:bg-neutral-900 hover:text-white"}`}>
                <Icon size={16} /> {label}
                {badge && pendingCount > 0 && (
                  <span className={`ml-auto rounded-full px-1.5 text-xs font-bold ${active ? "bg-ink text-brand-500" : "bg-brand-500 text-ink"}`}>{pendingCount}</span>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-neutral-800 p-3 text-xs text-neutral-400">
          <div className="truncate font-semibold text-white">{profile?.email}</div>
          <div className="mb-2 capitalize">{{ admin: "Administrador", operator: "Operador", viewer: "Leitura" }[profile?.role]}</div>
          <button className="btn w-full justify-start px-2 text-neutral-400 hover:bg-neutral-900 hover:text-white" onClick={logout}><LogOut size={14} /> Sair</button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-2 backdrop-blur">
          <button className="btn-ghost p-1 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu"><Menu size={20} /></button>
          {mode && <Badge cls={mode.cls} title={mode.hint}>Modo: {mode.label}</Badge>}
          {settings?.automations_paused
            ? <Badge cls="bg-red-100 text-red-800">Automações pausadas{settings.paused_reason ? ` — ${settings.paused_reason}` : ""}</Badge>
            : <Badge cls="bg-brand-100 text-brand-800">Automações ativas</Badge>}
          {isAdmin && pendingCount > 0 && (
            <Link href="/usuarios" className="rounded-full bg-brand-500 px-2.5 py-0.5 text-xs font-bold text-ink hover:bg-brand-400">
              {pendingCount} {pendingCount === 1 ? "pedido de acesso" : "pedidos de acesso"}
            </Link>
          )}
          <div className="ml-auto"><PauseButton /></div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
