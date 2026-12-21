import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { AppProvider } from "@/components/AppContext";
import Shell from "@/components/Shell";

export default async function AppLayout({ children }) {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) redirect("/login");
  const { data: profile } = await supabase
    .from("profiles").select("id, email, full_name, role").eq("id", data.claims.sub).maybeSingle();
  if (!profile || profile.role === "pending") redirect("/aguardando");
  if (profile.role === "rejected") redirect("/aguardando?recusado=1");

  return (
    <AppProvider profile={profile}>
      <Shell>{children}</Shell>
    </AppProvider>
  );
}
