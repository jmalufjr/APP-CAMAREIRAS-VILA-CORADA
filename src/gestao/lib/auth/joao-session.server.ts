import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";

/**
 * Leitura da sessao do sistema principal (Supabase Auth + public.profiles), do mesmo jeito que
 * src/lib/supabase/middleware.ts. So e carregado pelo proxy da area por `await import`, depois da chave
 * GESTAO_ENABLED e apenas quando nao ha cookie valido da area: com a area desligada este arquivo nem e importado.
 *
 * Nunca chama signOut e nunca escreve em banco: so consulta.
 */

type CookieToSet = { name: string; value: string; options?: Parameters<NextResponse["cookies"]["set"]>[2] };

export type JoaoSession =
  /** ninguem logado no sistema principal */
  | { status: "anonymous"; cookies: CookieToSet[] }
  /** logado, mas sem perfil, inativo ou com papel diferente de admin */
  | { status: "forbidden"; cookies: CookieToSet[] }
  /** administrador ativo */
  | { status: "admin"; username: string; cookies: CookieToSet[] };

/** Nome fixo por usuario, de 1 a 100 caracteres. O ":" nao existe em gestao.app_users, entao nunca coincide com um usuario de la. */
export function joaoUsername(user: { id: string; email?: string | null }) {
  const base = (user.email ?? "").trim().toLowerCase() || user.id;
  return `joao:${base}`.slice(0, 100);
}

export async function readJoaoSession(request: NextRequest): Promise<JoaoSession> {
  // O Supabase pode renovar o token durante getUser(). Os cookies novos sao guardados aqui e o proxy
  // os devolve em TODA resposta; se fossem descartados, o navegador ficaria com um token ja trocado
  // e o usuario seria deslogado do sistema principal pouco depois.
  const cookies: CookieToSet[] = [];
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value, options } of cookiesToSet) {
            request.cookies.set(name, value);
            cookies.push({ name, value, options });
          }
        },
      },
    },
  );

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { status: "anonymous", cookies };

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, active")
    .eq("id", user.id)
    .single();
  if (!profile || profile.active !== true || profile.role !== "admin") return { status: "forbidden", cookies };

  return { status: "admin", username: joaoUsername(user), cookies };
}
