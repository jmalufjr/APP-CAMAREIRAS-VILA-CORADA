import "server-only";

/**
 * Ponto único de configuração da Stays para a área de gestão.
 *
 * A área usa a MESMA conexão do sistema principal (src/lib/stays/client.ts):
 * mesma API externa (https://<conta>.stays.net/external/v1/...), mesmo
 * Basic auth (login:senha da tela "Chaves da API"). Por isso as variáveis
 * do sistema principal têm prioridade:
 *
 *   1. STAYS_BASE_URL + STAYS_CLIENT_ID + STAYS_CLIENT_SECRET (sistema principal)
 *   2. STAYS_ACCOUNT_URL + STAYS_LOGIN + STAYS_PASSWORD (antigas da área),
 *      usadas só quando NENHUMA das três variáveis do sistema principal existe
 *      (ambiente antigo da área, fora do sistema principal).
 *
 * Os dois trios nunca são misturados. Se o trio do sistema principal existir
 * pela metade, a área NÃO troca em silêncio para as credenciais antigas (que
 * podem ser de outra conta): ela para e diz qual variável falta. A integração fica ligada sempre que
 * há credencial; STAYS_INTEGRATION_ENABLED="false" é a chave de emergência
 * que desliga. Nenhum valor de credencial aparece em mensagem de estado.
 *
 * A área só faz leitura (GET) na Stays; este arquivo não faz chamada nenhuma.
 */

export type StaysEnvironment = Readonly<Record<string, string | undefined>>;

export type StaysConnectionSource = "sistema-principal" | "area-antiga";

export type StaysConnection =
  | {
    state: "ready";
    source: StaysConnectionSource;
    baseUrl: string;
    login: string;
    password: string;
    /** Identifica a conta em caches e no retrato durável (endereço + login, sem senha). */
    accountKey: string;
    /** Nome do servidor da conta, para chaves de cache sem credencial. */
    accountScope: string;
  }
  | { state: "disabled"; code: "STAYS_DISABLED"; reason: string }
  | { state: "missing"; code: "STAYS_CONFIG_MISSING"; reason: string; missing: readonly string[] }
  | { state: "invalid"; code: "STAYS_CONFIG_INVALID"; reason: string; variable: string };

const PRIMARY = { url: "STAYS_BASE_URL", login: "STAYS_CLIENT_ID", password: "STAYS_CLIENT_SECRET" } as const;
const LEGACY = { url: "STAYS_ACCOUNT_URL", login: "STAYS_LOGIN", password: "STAYS_PASSWORD" } as const;

export const STAYS_DISABLED_REASON =
  "Integração com a Stays desligada pela chave de emergência (STAYS_INTEGRATION_ENABLED=false).";

const read = (environment: StaysEnvironment, name: string) => environment[name]?.trim() || undefined;

function normalizedBaseUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".stays.net")) return null;
    return { baseUrl: url.origin, hostname: url.hostname };
  } catch {
    return null;
  }
}

export function resolveStaysConnection(environment: StaysEnvironment = process.env): StaysConnection {
  if (read(environment, "STAYS_INTEGRATION_ENABLED")?.toLowerCase() === "false") {
    return { state: "disabled", code: "STAYS_DISABLED", reason: STAYS_DISABLED_REASON };
  }

  const complete = (names: typeof PRIMARY | typeof LEGACY) =>
    Boolean(read(environment, names.url) && read(environment, names.login) && read(environment, names.password));
  const primaryStarted = Object.values(PRIMARY).some((name) => read(environment, name));
  const chosen = complete(PRIMARY)
    ? { names: PRIMARY, source: "sistema-principal" as const }
    : !primaryStarted && complete(LEGACY)
      ? { names: LEGACY, source: "area-antiga" as const }
      : null;

  if (!chosen) {
    const missing = Object.values(PRIMARY).filter((name) => !read(environment, name));
    return {
      state: "missing",
      code: "STAYS_CONFIG_MISSING",
      missing,
      reason: `Credenciais da Stays ausentes. Falta configurar: ${missing.join(", ")} (as mesmas do sistema principal).`,
    };
  }

  const address = normalizedBaseUrl(read(environment, chosen.names.url)!);
  if (!address) {
    return {
      state: "invalid",
      code: "STAYS_CONFIG_INVALID",
      variable: chosen.names.url,
      reason: `Endereço da Stays inválido em ${chosen.names.url}. Use o endereço da conta, no formato https://sua-conta.stays.net.`,
    };
  }

  const login = read(environment, chosen.names.login)!;
  return {
    state: "ready",
    source: chosen.source,
    baseUrl: address.baseUrl,
    login,
    password: read(environment, chosen.names.password)!,
    accountKey: `${address.baseUrl}:${login}`,
    accountScope: address.hostname,
  };
}

/** Trecho de chave de cache que muda quando a conexão muda; nunca contém credencial. */
export function staysConnectionCacheScope(environment: StaysEnvironment = process.env) {
  const connection = resolveStaysConnection(environment);
  return connection.state === "ready" ? `ready:${connection.accountScope}` : connection.state;
}

const REASON_MESSAGES: Readonly<Record<string, string>> = {
  STAYS_TIMEOUT: "A Stays demorou demais para responder. Tente novamente em instantes.",
  STAYS_NETWORK_ERROR: "Não foi possível alcançar a Stays (falha de rede). Tente novamente em instantes.",
  STAYS_HTTP_ERROR: "A Stays recusou a consulta. Se persistir, confira as credenciais da Stays no sistema principal.",
  STAYS_PAGINATION_ERROR: "A Stays devolveu uma lista inconsistente. Nenhum dado parcial é exibido.",
  STAYS_COVERAGE_PARTIAL: "A Stays devolveu mais registros do que o limite seguro. Nenhum dado parcial é exibido.",
  STAYS_INVALID_RESPONSE: "A Stays respondeu em formato inesperado. Nenhum dado parcial é exibido.",
  STAYS_UNAVAILABLE: "A Stays está indisponível no momento.",
};

/** Texto simples para a tela a partir do motivo técnico; mantém o código entre parênteses. */
export function describeStaysReason(reason: string) {
  const message = REASON_MESSAGES[reason];
  return message ? `${message} (${reason})` : reason;
}
