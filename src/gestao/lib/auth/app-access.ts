// Historical keys remain recognizable, but only operational pages grant access.
const pageCatalog = [
  { key: "overview", label: "Visão geral", href: "/", group: "Operação" },
  { key: "users", label: "Usuários", href: "/usuarios", group: "Operação" },
  { key: "integrations", label: "Integrações", href: "/integracoes", group: "Operação" },
  { key: "reservations", label: "Reservas", href: "/reservas", group: "Hospedagem" },
  { key: "reception", label: "Recepção", href: "/recepcao", group: "Hospedagem" },
  { key: "consumption", label: "Consumo", href: "/consumo", group: "Hospedagem" },
  { key: "lodging_revenue", label: "Receita de Hospedagem", href: "/hospedagem/receita", group: "Hospedagem" },
  { key: "lodging_expenses", label: "Despesas", href: "/hospedagem/despesas", group: "Hospedagem" },
  { key: "lodging_indices", label: "Índices", href: "/hospedagem/indices", group: "Hospedagem" },
  { key: "financial_accounts", label: "Contas", href: "/financeiro/contas", group: "Financeiro" },
  { key: "financial_receipts", label: "Transações", href: "/financeiro/transacoes", group: "Financeiro" },
  { key: "batches", label: "Lotes", href: "/lotes", group: "Hospedagem" },
  { key: "fiscal_documents", label: "Notas fiscais", href: "/fiscal/emissao", group: "Fiscal" },
  { key: "bar_hub", label: "Central do Bar", href: "/bar", group: "Bar" },
  { key: "bar_pdv", label: "PDV", href: "/bar/pdv", group: "Bar" },
  { key: "bar_revenue", label: "Receita", href: "/bar/receita", group: "Bar" },
  { key: "bar_expenses", label: "Despesas", href: "/bar/despesas", group: "Bar" },
  { key: "bar_inventory", label: "Estoque", href: "/bar/estoque", group: "Bar" },
  { key: "bar_indices", label: "Índices financeiros", href: "/bar/indices", group: "Bar" },
  { key: "dashboard_lodging", label: "Hospedagem", href: "/dashboard/hospedagem", group: "Dashboards" },
  { key: "dashboard_bar", label: "Bar", href: "/dashboard/bar", group: "Dashboards" },
  { key: "dashboard_consolidated", label: "Consolidado", href: "/dashboard/consolidado", group: "Dashboards" },
] as const;

export type AppPageKey = typeof pageCatalog[number]["key"];
export const appPages: readonly (typeof pageCatalog[number])[] = pageCatalog.filter((page) =>
  page.key === "reservations" || page.key === "reception" || page.key === "consumption" || page.key === "financial_receipts" || page.key === "financial_accounts" || page.key === "batches" || page.key === "fiscal_documents",
);
export const allPageKeys = appPages.map((page) => page.key) as AppPageKey[];

const legacyPageAccess: Readonly<Record<string, readonly AppPageKey[]>> = {
  dashboards: ["dashboard_lodging", "dashboard_bar", "dashboard_consolidated"],
};

export function normalizePageAccess(values: readonly string[]) {
  const normalized = values.flatMap((value) => {
    if (isAppPageKey(value)) return [value];
    return (legacyPageAccess[value] ?? []).filter(isAppPageKey);
  });
  // Até existir uma política própria, a consulta de consumos acompanha Reservas.
  if (normalized.includes("reservations")) normalized.push("consumption");
  return [...new Set(normalized)];
}

export function effectivePageAccess(role: "administrator" | "operator" | "viewer", values: readonly string[]) {
  return role === "administrator" ? [...allPageKeys] : normalizePageAccess(values);
}

export function firstAccessiblePath(pageAccess: readonly AppPageKey[]) {
  return appPages.find((page) => pageAccess.includes(page.key))?.href ?? "/";
}

export function isAppPageKey(value: string): value is AppPageKey {
  return allPageKeys.includes(value as AppPageKey);
}

export function isSharedAssetPath(pathname: string) {
  return ["/icon.svg", "/banks/banco-do-brasil-logo.svg", "/banks/banco-do-brasil-symbol.svg", "/ota/airbnb.ico", "/ota/decolar.svg", "/ota/expedia.svg"].includes(pathname);
}

export function pagesForPath(pathname: string): readonly AppPageKey[] {
  if (pathname.startsWith("/usuarios") || pathname.startsWith("/api/users")) return ["users"];
  if (pathname.startsWith("/integracoes")) return ["integrations"];
  if (pathname.startsWith("/reservas") || pathname.startsWith("/api/reservas")) return ["reservations"];
  if (pathname === "/recepcao" || pathname.startsWith("/recepcao/")) return ["reception"];
  if (pathname === "/consumo" || pathname.startsWith("/consumo/") || pathname.startsWith("/api/consumo/")) return ["consumption"];
  if (pathname === "/api/reservations/listings") return ["lodging_revenue"];
  if (pathname === "/api/reservations/options") return ["financial_receipts"];
  if (/^\/api\/reservations\/invoices\/[^/]+\/pdf$/.test(pathname)) return ["reservations","fiscal_documents"];
  if (pathname.startsWith("/api/reservations/")) return ["reservations"];
  if (pathname === "/lotes" || pathname.startsWith("/lotes/") || pathname === "/api/lotes" || pathname.startsWith("/api/lotes/")) return ["batches"];
  // Vínculo da nota ao cliente: só quem emite notas.
  if (pathname === "/api/clientes/notas") return ["fiscal_documents"];
  // Clientes: quem vê reservas ou emite notas (a confirmação da nota busca e cadastra clientes).
  if (pathname === "/clientes" || pathname.startsWith("/clientes/") || pathname === "/api/clientes" || pathname.startsWith("/api/clientes/")) return ["reservations", "fiscal_documents"];
  if (pathname === "/fiscal" || pathname.startsWith("/fiscal/") || pathname.startsWith("/api/fiscal/")) return ["fiscal_documents"];
  if (pathname.startsWith("/hospedagem/receita") || pathname.startsWith("/api/hospedagem/receita")) return ["lodging_revenue"];
  if (pathname.startsWith("/hospedagem/despesas")) return ["lodging_expenses"];
  if (pathname.startsWith("/hospedagem/indices")) return ["lodging_indices"];
  if (pathname.startsWith("/financeiro/transacoes") || pathname.startsWith("/financeiro/conciliacao") || pathname.startsWith("/financeiro/relatorio") || pathname.startsWith("/financeiro/contas-a-receber") || pathname.startsWith("/api/financeiro/recebimentos") || pathname.startsWith("/api/financeiro/extratos")) return ["financial_receipts"];
  if (pathname.startsWith("/financeiro/contas") || pathname.startsWith("/api/financeiro/contas")) return ["financial_accounts"];
  if (pathname.startsWith("/bar/pdv")) return ["bar_pdv"];
  if (pathname.startsWith("/bar/receita")) return ["bar_revenue"];
  if (pathname.startsWith("/bar/despesas")) return ["bar_expenses"];
  if (pathname.startsWith("/bar/estoque")) return ["bar_inventory"];
  if (pathname.startsWith("/bar/indices")) return ["bar_indices"];
  if (pathname.startsWith("/bar")) return ["bar_hub"];
  if (pathname.startsWith("/dashboard/hospedagem")) return ["dashboard_lodging"];
  if (pathname.startsWith("/dashboard/bar")) return ["dashboard_bar"];
  if (pathname.startsWith("/dashboard")) return ["dashboard_consolidated"];
  if (pathname.startsWith("/api/observability/performance")) return [];
  if (isSharedAssetPath(pathname)) return [];
  return ["overview"];
}

export function canAccessPath(pageAccess: readonly AppPageKey[], pathname: string) {
  const requiredPages = pagesForPath(pathname);
  return requiredPages.length === 0 || requiredPages.some((page) => isAppPageKey(page) && pageAccess.includes(page));
}

export function pageForPath(pathname: string): AppPageKey {
  return pagesForPath(pathname)[0] ?? "overview";
}
