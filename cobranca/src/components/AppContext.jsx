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

  const role = profile?.role;
  const value = {
    profile, settings, reloadSettings,
    isAdmin: role === "admin",
    canEdit: role === "admin" || role === "operator",
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useApp = () => useContext(Ctx);
