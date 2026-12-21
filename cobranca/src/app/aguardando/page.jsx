"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function Page() {
  return <Suspense><Pending /></Suspense>;
}

function Pending() {
  const router = useRouter();
  const rejected = useSearchParams().get("recusado") === "1";
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card max-w-md space-y-3 text-center">
        <h1 className="text-lg font-semibold">{rejected ? "Acesso não liberado" : "Aguardando liberação"}</h1>
        <p className="text-sm text-slate-600">
          {rejected
            ? "Um administrador não liberou o acesso desta conta. Se achar que é um engano, fale com o responsável pelo sistema."
            : "Sua conta foi criada, mas um administrador precisa aprovar seu acesso antes de você ver os dados financeiros."}
        </p>
        <div className="flex justify-center gap-2">
          <button className="btn-secondary" onClick={() => { router.replace("/"); router.refresh(); }}>Verificar novamente</button>
          <button className="btn-ghost" onClick={async () => { await supabaseBrowser().auth.signOut(); router.replace("/login"); }}>Sair</button>
        </div>
      </div>
    </div>
  );
}
