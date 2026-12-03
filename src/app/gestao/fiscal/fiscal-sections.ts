import { gestaoPath } from "@/gestao/lib/base-path";

/**
 * As sete seções da área fiscal, na mesma ordem do menu lateral do sistema (que é a única navegação entre elas;
 * no celular há também o seletor compacto de _ui/section-switcher.tsx). Arquivo sem dependência de servidor:
 * serve para o seletor (cliente), para as páginas e para os testes.
 */
export type FiscalSectionKey = "overview" | "issue" | "issued" | "received" | "products" | "accounting" | "health";
export type FiscalSection = { key: FiscalSectionKey; path: string; label: string; detail: string };

export const fiscalSections: readonly FiscalSection[] = [
  { key: "overview", path: "/fiscal", label: "Visão geral", detail: "O que precisa de atenção" },
  { key: "issue", path: "/fiscal/emissao", label: "Emitir notas", detail: "Reservas com nota pendente" },
  { key: "issued", path: "/fiscal/emitidas", label: "Notas emitidas", detail: "Hospedagem e consumo" },
  { key: "received", path: "/fiscal/recebidas", label: "Notas recebidas", detail: "Compras, fretes e serviços" },
  { key: "products", path: "/fiscal/produtos", label: "Produtos", detail: "Bar e frigobar na nota" },
  { key: "accounting", path: "/fiscal/contabilidade", label: "Contabilidade", detail: "Relatório e XML do mês" },
  { key: "health", path: "/fiscal/situacao", label: "Situação", detail: "Certificado e atualização" },
];

export function fiscalSectionHref(key: FiscalSectionKey): string {
  return gestaoPath(fiscalSections.find(section => section.key === key)!.path);
}

/** Seção marcada na barra: a de endereço mais específico que contém o endereço atual. */
export function activeFiscalSection(pathname: string): FiscalSectionKey | null {
  const clean = pathname.replace(/[?#].*$/, "").replace(/\/+$/, "");
  let best: FiscalSection | null = null;
  for (const section of fiscalSections) {
    const href = gestaoPath(section.path);
    if ((clean === href || clean.startsWith(`${href}/`)) && (!best || section.path.length > best.path.length)) best = section;
  }
  return best?.key ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Endereços antigos: continuam funcionando e levam para o lugar novo do mesmo conteúdo
// ---------------------------------------------------------------------------------------------------------------

export type LegacyFiscalRoute = "notas" | "sieg" | "cobertura";
type Params = Readonly<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const pageNumber = (value: string) => (/^[1-9]\d{0,4}$/.test(value) ? value : "");
const COLLECTION_RESULTS = ["importado", "sem-novos", "parcial", "falha"];

function withQuery(path: string, entries: Array<[string, string]>): string {
  const query = new URLSearchParams(entries.filter(([, value]) => value !== ""));
  return gestaoPath(query.size ? `${path}?${query}` : path);
}

/**
 * Para onde vai cada endereço antigo, preservando filtro e página quando existe equivalente:
 * - /fiscal/notas → Notas emitidas; a consulta ao portal nacional vira "origem=portal"; as recebidas vão para a
 *   aba de notas de serviço; o retorno do botão antigo de busca cai em Situação.
 * - /fiscal/sieg → Notas recebidas, aba "Arquivo histórico" (mesmos filtros).
 * - /fiscal/cobertura → a mesma aba, com a lista de meses importados aberta.
 */
export function legacyFiscalRedirect(route: LegacyFiscalRoute, params: Params = {}): string {
  if (route === "sieg") {
    const model = first(params.modelo);
    const role = first(params.papel);
    const period = first(params.periodo);
    return withQuery("/fiscal/recebidas", [
      ["aba", "arquivo"],
      ["modelo", model === "NFE" || model === "CTE" ? model : ""],
      ["papel", role === "issuer" || role === "recipient" || role === "other" ? role : ""],
      ["mes", /^20\d{2}-(0[1-9]|1[0-2])$/.test(period) ? period : ""],
      ["pagina", pageNumber(first(params.pagina))],
    ]);
  }
  if (route === "cobertura") return withQuery("/fiscal/recebidas", [["aba", "arquivo"], ["meses", "abertos"]]);

  const result = first(params.resultado);
  if (COLLECTION_RESULTS.includes(result)) return withQuery("/fiscal/situacao", [["resultado", result]]);
  const type = first(params.tipo);
  const page = pageNumber(first(params.pagina));
  if (type === "recebidas") return withQuery("/fiscal/recebidas", [["aba", "nfse"], ["pagina", page]]);
  if (type === "eventos") return withQuery("/fiscal/emitidas", [["origem", "portal"], ["tipo", "eventos"], ["pagina", page]]);
  if (type === "emitidas" || first(params.fonte) === "adn") return withQuery("/fiscal/emitidas", [["origem", "portal"], ["pagina", page]]);
  const situation = first(params.situacao);
  return withQuery("/fiscal/emitidas", [
    ["estado", situation === "issued" ? "emitida" : situation === "cancelled" ? "cancelada" : ""],
    ["pagina", page],
  ]);
}
