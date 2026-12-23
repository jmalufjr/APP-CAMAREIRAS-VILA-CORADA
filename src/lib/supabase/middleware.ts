import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  // /api/cron/* e /api/integration/*: chamados sem sessão/cookie nenhum —
  // /api/cron é autenticado por CRON_SECRET, /api/integration/v1/* pela
  // própria rota via validateServiceToken (token de serviço, ver
  // src/lib/integration/auth.ts) — nos dois casos, não pela sessão do
  // Supabase, então precisam escapar do redirecionamento pra /login que
  // aconteceria por falta de `user` aqui.
  const isPublic =
    path === "/" ||
    path === "/login" ||
    path.startsWith("/_next") ||
    path.startsWith("/api/cron") ||
    path.startsWith("/api/integration") ||
    // /sw.js: script que desinstala o antigo aviso push dos aparelhos que o registraram (sem sessão).
    path === "/sw.js" ||
    // Telegram chama esta rota (autenticada por segredo no cabeçalho), sem sessão.
    path === "/api/telegram/webhook" ||
    path === "/api/telegram/open";

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, active")
      .eq("id", user.id)
      .single();

    if (!profile || !profile.active) {
      await supabase.auth.signOut();
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      return NextResponse.redirect(url);
    }

    const roleHome: Record<string, string> = {
      admin: "/dashboard",
      camareira: "/tarefas",
      manutencao: "/manutencao/ocorrencias",
      gerente_operacional: "/dashboard",
    };

    // Já logado: tanto /login quanto a página inicial (/) levam direto à tela inicial do papel
    // (admin e gerente: Resumo executivo).
    if (path === "/login" || path === "/") {
      const url = request.nextUrl.clone();
      url.pathname = roleHome[profile.role] ?? "/tarefas";
      return NextResponse.redirect(url);
    }

    const matchesPrefix = (p: string) => path === p || path.startsWith(p + "/");

    // Gerente operacional: só estas telas (o resto do app é do admin).
    if (profile.role === "gerente_operacional") {
      const exact = [
        "/operacional",
        "/operacional/comissoes",
        "/operacional/escala",
        "/operacional/escala-manutencao",
        "/dashboard",
        "/contabil",
        "/sincronizacao",
        "/planejamento",
        "/frigobar",
        "/chegadas-saidas/gerenciar",
        "/mesas/gerenciar",
        "/checklists",
        "/dashboard/avaliacoes-hospedes",
        "/dashboard/avaliacoes",
        "/dashboard/avaliacoes-medias",
        "/dashboard/avaliacoes-temas",
        "/compras/validade",
        "/compras/baixa",
      ];
      // Módulo gerencial: só Resultado mensal, Rentabilidade de Petiscos e Drinks e Relatório de despesas (somente leitura).
      const prefixes = [
        "/dashboard/servicos-suites",
        "/dashboard/suites-disponiveis",
        "/dashboard/calendario-stays",
        "/dashboard/tarefas",
        "/comanda",
        "/tradutor",
        "/checklists",
        "/contabil/resultado-mensal",
        "/contabil/custo-produtos",
        "/contabil/compras/relatorio",
        "/contabil/contas-a-pagar",
      ];
      // Dentro das Listas operacionais, estes dois menus não são do gerente.
      const gerenteBlocked = ["/checklists/ocorrencias", "/checklists/manutencao-preventiva", "/comanda/novo"];
      if (gerenteBlocked.some(matchesPrefix) || (!exact.includes(path) && !prefixes.some(matchesPrefix))) {
        const url = request.nextUrl.clone();
        url.pathname = "/dashboard";
        return NextResponse.redirect(url);
      }
      return response;
    }

    const adminOnlyPrefixes = [
      "/dashboard",
      "/usuarios",
      "/mesas/gerenciar",
      "/frigobar",
      "/checklists",
      "/historico",
      "/chegadas-saidas/gerenciar",
      "/ocorrencias",
      "/manutencao-preventiva",
      "/questoes-respostas",
      "/operacional",
      "/sincronizacao",
      "/integracao",
      "/compras",
      "/despesas",
      "/ativo-permanente",
      "/contabil",
    ];
    const camareiraOnlyPrefixes = ["/tarefas", "/bar-piscina", "/comanda", "/estoque", "/pedidos-compra", "/escala"];
    const manutencaoOnlyPrefixes = ["/manutencao"];

    if (profile.role !== "admin" && adminOnlyPrefixes.some(matchesPrefix)) {
      const url = request.nextUrl.clone();
      url.pathname = roleHome[profile.role] ?? "/login";
      return NextResponse.redirect(url);
    }

    if (profile.role !== "camareira" && camareiraOnlyPrefixes.some(matchesPrefix)) {
      if (profile.role !== "admin") {
        const url = request.nextUrl.clone();
        url.pathname = roleHome[profile.role] ?? "/login";
        return NextResponse.redirect(url);
      }
      // admin can still view; no redirect needed
    }

    if (profile.role !== "manutencao" && manutencaoOnlyPrefixes.some(matchesPrefix)) {
      if (profile.role !== "admin") {
        const url = request.nextUrl.clone();
        url.pathname = roleHome[profile.role] ?? "/login";
        return NextResponse.redirect(url);
      }
      // admin can still view; no redirect needed
    }
  }

  return response;
}
