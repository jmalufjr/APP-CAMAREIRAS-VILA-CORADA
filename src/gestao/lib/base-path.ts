export const GESTAO_BASE = "/gestao";
/** caminho interno ("/reservas") -> URL real ("/gestao/reservas"); "/" -> "/gestao" */
export function gestaoPath(internal: string): string {
  if (internal === "/" || internal === "") return GESTAO_BASE;
  return internal.startsWith("/") ? `${GESTAO_BASE}${internal}` : `${GESTAO_BASE}/${internal}`;
}
/**
 * Desfaz uma vez a codificacao %XX dos caracteres ASCII, para que "/%67estao" e "/gestao%2Fx" sejam
 * reconhecidos como a area e passem pelo controle de acesso dela. Nunca lanca erro.
 */
function decodeAscii(pathname: string): string {
  return pathname.replace(/%([0-7][0-9a-f])/gi, (_match, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
/** URL real -> caminho interno; "/gestao" -> "/" */
export function stripGestaoPath(pathname: string): string {
  const decoded = decodeAscii(pathname);
  if (decoded === GESTAO_BASE) return "/";
  return decoded.startsWith(`${GESTAO_BASE}/`) ? decoded.slice(GESTAO_BASE.length) : pathname;
}
/** verdadeiro para "/gestao" e "/gestao/..."; falso para "/gestaoX" */
export function isGestaoPath(pathname: string): boolean {
  const decoded = decodeAscii(pathname);
  return decoded === GESTAO_BASE || decoded.startsWith(`${GESTAO_BASE}/`);
}
