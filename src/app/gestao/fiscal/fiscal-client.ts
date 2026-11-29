import { gestaoPath } from "@/gestao/lib/base-path";

/**
 * Chamada às rotas fiscais a partir da tela. As rotas novas respondem {ok:true,...} ou {ok:false,code,message};
 * as antigas respondem {error}. Aqui tudo vira um resultado único, sempre com mensagem em português simples,
 * e nunca se mostra texto técnico vindo do servidor que não seja a própria "message".
 */
export type FiscalCallResult =
  | { ok: true; status: number; data: Record<string, unknown> }
  | { ok: false; status: number; code: string | null; message: string };

function fallbackMessage(status: number): string {
  if (status === 401) return "Sua sessão terminou. Entre de novo no sistema e repita a ação.";
  if (status === 403) return "Seu acesso não permite esta ação. Ela exige um administrador.";
  if (status === 404) return "Esta função ainda não está disponível no servidor.";
  if (status === 409) return "A situação mudou enquanto você olhava. Atualize a página e confira antes de repetir.";
  if (status === 429) return "Muitas tentativas seguidas. Aguarde um pouco e tente de novo.";
  if (status >= 500) return "O servidor não conseguiu concluir agora. Nada foi enviado em duplicidade; tente de novo em instantes.";
  return "Não foi possível concluir. Atualize a página e tente de novo.";
}

/** Interpreta uma resposta já lida. Separada da rede para poder ser testada. */
export function interpretFiscalResponse(status: number, body: unknown): FiscalCallResult {
  const data = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const succeeded = status >= 200 && status < 300 && data.ok !== false;
  if (succeeded) return { ok: true, status, data };
  const text = (value: unknown) => typeof value === "string" && value.trim().length > 0 && value.length <= 400 ? value.trim() : null;
  return { ok: false, status, code: text(data.code), message: text(data.message) ?? text(data.error) ?? fallbackMessage(status) };
}

export async function callFiscalApi(path: string, options: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal } = {}): Promise<FiscalCallResult> {
  try {
    const response = await fetch(gestaoPath(path), {
      method: options.method ?? "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
      headers: options.body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    let body: unknown = null;
    try { body = await response.json(); } catch { body = null; }
    return interpretFiscalResponse(response.status, body);
  } catch {
    return { ok: false, status: 0, code: null, message: "Sem resposta do servidor. Confira a internet e tente de novo." };
  }
}
