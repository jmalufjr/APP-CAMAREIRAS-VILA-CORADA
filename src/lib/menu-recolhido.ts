import { cookies } from "next/headers";
import { MENU_COOKIE, MENU_RECOLHIDO } from "@/lib/menu-cookie";

// Lido no servidor para o menu já nascer do jeito que a pessoa deixou (sem abrir e fechar ao carregar).
export async function menuRecolhido(): Promise<boolean> {
  return (await cookies()).get(MENU_COOKIE)?.value === MENU_RECOLHIDO;
}
