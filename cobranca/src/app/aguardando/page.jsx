"use client";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function Pending() {
  const router = useRouter();
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card max-w-md space-y-3 text-center">
        <h1 className="text-lg font-semibold">Aguardando liberação</h1>
        <p className="text-sm text-slate-600">
          Sua conta foi criada, mas um administrador precisa definir seu nível de acesso antes de você ver os dados
          financeiros.
        </p>
        <div className="flex justify-center gap-2">
          <button className="btn-secondary" onClick={() => router.refresh()}>Verificar novamente</button>
          <button className="btn-ghost" onClick={async () => { await supabaseBrowser().auth.signOut(); router.replace("/login"); }}>Sair</button>
        </div>
      </div>
    </div>
  );
}
