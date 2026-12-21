"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const sb = supabaseBrowser();
    const { data, error } = mode === "login"
      ? await sb.auth.signInWithPassword({ email, password })
      : await sb.auth.signUp({ email, password, options: { data: { full_name: name } } });
    setBusy(false);
    if (error) return setMsg({ kind: "error", text: error.message });
    if (mode === "signup" && !data.session) {
      return setMsg({ kind: "ok", text: "Conta criada. Confirme o e-mail e aguarde um administrador liberar o acesso." });
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-ink p-4"
      style={{ backgroundImage: "radial-gradient(80% 80% at 100% 0%, rgba(255,90,31,.45), rgba(255,90,31,0) 60%)" }}>
      <form onSubmit={submit} className="card w-full max-w-sm space-y-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">PAGANÓS<span className="text-brand-500">+</span></h1>
          <p className="text-sm text-slate-500">{mode === "login" ? "Entre com sua conta" : "Solicite acesso"}</p>
        </div>
        {mode === "signup" && (
          <input className="input" placeholder="Seu nome" value={name} onChange={(e) => setName(e.target.value)} required />
        )}
        <input className="input" type="email" placeholder="E-mail" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input className="input" type="password" placeholder="Senha" minLength={8}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          value={password} onChange={(e) => setPassword(e.target.value)} required />
        {msg && <div className={`text-sm ${msg.kind === "error" ? "text-red-700" : "text-brand-700"}`}>{msg.text}</div>}
        <button className="btn-primary w-full" disabled={busy}>{mode === "login" ? "Entrar" : "Criar conta"}</button>
        <button type="button" className="btn-ghost w-full text-xs" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setMsg(null); }}>
          {mode === "login" ? "Não tem conta? Solicitar acesso" : "Já tenho conta"}
        </button>
      </form>
    </div>
  );
}
