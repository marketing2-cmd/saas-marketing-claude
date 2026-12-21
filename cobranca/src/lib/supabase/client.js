import { createBrowserClient } from "@supabase/ssr";

let client;
// Publishable key + RLS: o navegador só vê o que o papel do usuário permite.
export function supabaseBrowser() {
  if (!client) {
    client = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    );
  }
  return client;
}

// Chama uma Edge Function com o JWT do usuário logado
export async function callFunction(name, body) {
  const sb = supabaseBrowser();
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try {
      const ctx = await error.context?.json?.();
      if (ctx?.error) msg = ctx.error;
    } catch {}
    throw new Error(msg);
  }
  return data;
}
