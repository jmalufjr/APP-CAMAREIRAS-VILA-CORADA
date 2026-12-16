// Telas da area de gestao que aparecem como SUBITENS do item "Gestão" no menu do sistema principal
// (src/components/shared/app-sidebar.tsx). Arquivo sem dependencias: so dados e funcoes puras,
// para poder ser conferido por teste. A area nao tem mais barra lateral propria.

export type GestaoMenuSection = "Hospedagem" | "Financeiro" | "Fiscal";
export type GestaoMenuItem = { href: string; label: string; section: GestaoMenuSection };

export const GESTAO_MENU_LABEL = "Gestão";
export const GESTAO_MENU_PREFIX = "/gestao";
/** Primeira tela da area: para onde /gestao leva. */
export const GESTAO_HOME_PATH = "/gestao/reservas";

export const gestaoMenuItems: readonly GestaoMenuItem[] = [
  { href: "/gestao/reservas", label: "Reservas", section: "Hospedagem" },
  { href: "/gestao/reservas/mapa", label: "Mapa de reservas", section: "Hospedagem" },
  { href: "/gestao/recepcao", label: "Recepção", section: "Hospedagem" },
  { href: "/gestao/clientes", label: "Clientes", section: "Hospedagem" },
  { href: "/gestao/consumo", label: "Consumo", section: "Hospedagem" },
  { href: "/gestao/lotes", label: "Lotes", section: "Hospedagem" },
  { href: "/gestao/financeiro/contas", label: "Contas", section: "Financeiro" },
  { href: "/gestao/financeiro/transacoes", label: "Transações", section: "Financeiro" },
  { href: "/gestao/financeiro/conciliacao", label: "Conciliação bancária", section: "Financeiro" },
  { href: "/gestao/financeiro/relatorio", label: "Relatório financeiro", section: "Financeiro" },
  // Fiscal: as sete secoes da barra interna da area (src/app/gestao/fiscal/fiscal-sections.ts), com os mesmos
  // nomes e na mesma ordem. Assim quem esta fora da area acha "Produtos" e "Situação" pelo menu, e cada tela
  // aberta marca o seu proprio item.
  { href: "/gestao/fiscal", label: "Visão geral", section: "Fiscal" },
  { href: "/gestao/fiscal/emissao", label: "Emitir notas", section: "Fiscal" },
  { href: "/gestao/fiscal/emitidas", label: "Notas emitidas", section: "Fiscal" },
  { href: "/gestao/fiscal/recebidas", label: "Notas recebidas", section: "Fiscal" },
  { href: "/gestao/fiscal/produtos", label: "Produtos", section: "Fiscal" },
  { href: "/gestao/fiscal/contabilidade", label: "Contabilidade", section: "Fiscal" },
  { href: "/gestao/fiscal/situacao", label: "Situação", section: "Fiscal" },
];

/** Com a chave desligada nao existe item nenhum: o menu do sistema principal fica como era antes da area. */
export function gestaoMenuItemsFor(enabled: boolean): readonly GestaoMenuItem[] {
  return enabled ? gestaoMenuItems : [];
}

function pathMatches(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Verdadeiro em /gestao e em qualquer endereco abaixo dele (nunca em /gestao-outra-coisa). */
export function isGestaoArea(pathname: string): boolean {
  return pathMatches(pathname, GESTAO_MENU_PREFIX);
}

/**
 * Qual subitem fica marcado: o de endereco mais especifico que contem o endereco atual.
 * Ex.: /gestao/reservas/mapa marca "Mapa de reservas" (e nao "Reservas"); /gestao/reservas/ABC marca "Reservas".
 * Devolve null quando nenhum subitem corresponde.
 */
export function activeChildHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    if (pathMatches(pathname, href) && (best === null || href.length > best.length)) best = href;
  }
  return best;
}
