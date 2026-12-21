"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { Alert, PageHeader } from "@/components/ui";
import { dateTimeBR } from "@/lib/format";

const ROLES = { pending: "Sem acesso", viewer: "Leitura", operator: "Operador", admin: "Administrador" };

export default function Usuarios() {
  const { profile } = useApp();
  const sb = supabaseBrowser();
  const [list, setList] = useState([]);

  async function load() {
    const { data } = await sb.from("profiles").select("*").order("created_at");
    setList(data || []);
  }
  useEffect(() => { load(); }, []);

  async function setRole(u, role) {
    const { error } = await sb.from("profiles").update({ role }).eq("id", u.id);
    if (error) alert(error.message);
    load();
  }

  return (
    <div>
      <PageHeader title="Usuários" subtitle="Quem acessa o sistema e o que pode fazer" />
      <Alert kind="info">
        <b>Leitura</b>: vê tudo, não altera. <b>Operador</b>: clientes, cobranças, importação e modelos (sem aprovar).
        <b> Administrador</b>: aprova modelos, régua, configurações, pausa geral e usuários. Novos cadastros entram “Sem acesso”.
      </Alert>
      <div className="card mt-4 overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr><th className="th">Nome</th><th className="th">E-mail</th><th className="th">Cadastro</th><th className="th">Papel</th></tr></thead>
          <tbody>
            {list.map((u) => (
              <tr key={u.id}>
                <td className="td">{u.full_name || "—"}</td>
                <td className="td">{u.email}</td>
                <td className="td">{dateTimeBR(u.created_at)}</td>
                <td className="td">
                  <select className="input w-auto py-1" value={u.role} disabled={u.id === profile.id} onChange={(e) => setRole(u, e.target.value)}>
                    {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
