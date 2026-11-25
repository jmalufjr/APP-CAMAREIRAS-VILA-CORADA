export const GESTAO_BASE = "/gestao";
/** caminho interno ("/reservas") -> URL real ("/gestao/reservas"); "/" -> "/gestao" */
export function gestaoPath(internal: string): string {
  if (internal === "/" || internal === "") return GESTAO_BASE;
  return internal.startsWith("/") ? `${GESTAO_BASE}${internal}` : `${GESTAO_BASE}/${internal}`;
}
/** URL real -> caminho interno; "/gestao" -> "/" */
export function stripGestaoPath(pathname: string): string {
  if (pathname === GESTAO_BASE) return "/";
  return pathname.startsWith(`${GESTAO_BASE}/`) ? pathname.slice(GESTAO_BASE.length) : pathname;
}
/** verdadeiro para "/gestao" e "/gestao/..."; falso para "/gestaoX" */
export function isGestaoPath(pathname: string): boolean {
  return pathname === GESTAO_BASE || pathname.startsWith(`${GESTAO_BASE}/`);
}
