"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

const Ctx = createContext(null);

export function AppProvider({ profile, children }) {
  const [settings, setSettings] = useState(null);
  const reloadSettings = useCallback(async () => {
    const { data } = await supabaseBrowser().from("settings").select("*").eq("id", 1).single();
    setSettings(data);
    return data;
  }, []);
  useEffect(() => { reloadSettings(); }, [reloadSettings]);

  // pedidos de acesso aguardando aprovação (só admins enxergam outros perfis)
  const [pendingCount, setPendingCount] = useState(0);
  const reloadPending = useCallback(async () => {
    if (profile?.role !== "admin") return;
    const { count } = await supabaseBrowser().from("profiles")
      .select("id", { count: "exact", head: true }).eq("role", "pending");
    setPendingCount(count ?? 0);
  }, [profile?.role]);
  useEffect(() => {
    reloadPending();
    const t = setInterval(reloadPending, 60_000);
    return () => clearInterval(t);
  }, [reloadPending]);

  const role = profile?.role;
  const value = {
    profile, settings, reloadSettings, pendingCount, reloadPending,
    isAdmin: role === "admin",
    canEdit: role === "admin" || role === "operator",
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useApp = () => useContext(Ctx);
