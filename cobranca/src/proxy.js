import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";

const PUBLIC_PATHS = ["/login"];

// Gate de páginas: sem sessão -> /login; papel "pending" ou "rejected" -> /aguardando.
// A segurança real dos dados é o RLS no banco; isto só organiza a navegação.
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

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", claims.sub).maybeSingle();
  const role = profile?.role ?? "pending";

  if (role === "pending") return pathname === "/aguardando" ? response : redirect("/aguardando");
  if (role === "rejected") {
    if (pathname === "/aguardando") return response;
    const url = request.nextUrl.clone();
    url.pathname = "/aguardando";
    url.search = "?recusado=1";
    return NextResponse.redirect(url);
  }
  if (PUBLIC_PATHS.includes(pathname) || pathname === "/aguardando") return redirect("/");
  if (["/usuarios", "/configuracoes"].some((p) => pathname.startsWith(p)) && role !== "admin") {
    return redirect("/");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
