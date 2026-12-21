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
  { href: "/usuarios", label: "Usuários", icon: ShieldCheck, admin: true },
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
        className={paused ? "btn bg-emerald-600 text-white hover:bg-emerald-700" : "btn bg-red-600 text-white hover:bg-red-700"}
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
  const { profile, settings, isAdmin, canEdit } = useApp();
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
      <aside className={`${open ? "block" : "hidden"} fixed inset-y-0 z-40 w-64 flex-col border-r border-slate-200 bg-white md:static md:flex`}>
        <div className="border-b px-4 py-4">
          <div className="font-semibold text-emerald-800">Cobrança WhatsApp</div>
          <div className="truncate text-xs text-slate-500">{settings?.company_name}</div>
        </div>
        <nav className="flex-1 space-y-0.5 p-2">
          {items.map(({ href, label, icon: Icon }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link key={href} href={href} onClick={() => setOpen(false)}
                className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm ${active ? "bg-emerald-50 font-medium text-emerald-800" : "text-slate-600 hover:bg-slate-50"}`}>
                <Icon size={16} /> {label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t p-3 text-xs text-slate-500">
          <div className="truncate">{profile?.email}</div>
          <div className="mb-2 capitalize">{{ admin: "Administrador", operator: "Operador", viewer: "Leitura" }[profile?.role]}</div>
          <button className="btn-ghost w-full justify-start px-2" onClick={logout}><LogOut size={14} /> Sair</button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white/95 px-4 py-2 backdrop-blur">
          <button className="btn-ghost p-1 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu"><Menu size={20} /></button>
          {mode && <Badge cls={mode.cls} title={mode.hint}>Modo: {mode.label}</Badge>}
          {settings?.automations_paused
            ? <Badge cls="bg-red-100 text-red-800">Automações pausadas{settings.paused_reason ? ` — ${settings.paused_reason}` : ""}</Badge>
            : <Badge cls="bg-emerald-100 text-emerald-800">Automações ativas</Badge>}
          <div className="ml-auto"><PauseButton /></div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
