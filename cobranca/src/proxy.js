import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";

const PUBLIC_PATHS = ["/login"];

// Só confere a sessão (sem consultar o banco, para a navegação ficar rápida).
// Papel pendente/recusado é tratado em (app)/layout.jsx; os dados são protegidos pelo RLS.
export async function proxy(request) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(list) {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    }
  );

  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const { pathname } = request.nextUrl;
  const redirect = (p) => {
    const url = request.nextUrl.clone();
    url.pathname = p;
    url.search = "";
    return NextResponse.redirect(url);
  };

  if (!claims) return PUBLIC_PATHS.includes(pathname) ? response : redirect("/login");

  if (PUBLIC_PATHS.includes(pathname)) return redirect("/");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
