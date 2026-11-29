import "server-only";
import type { NfceCore } from "./nfce/types";

/**
 * Única porta do serviço para o núcleo da NFC-e (montar, assinar, transmitir, consultar, cancelar e desenhar o
 * DANFE). O núcleo é carregado só na hora de usar, porque traz bibliotecas pesadas (assinatura XML e PDF), e é
 * conferido aqui contra o contrato de ./nfce/types: se uma assinatura mudar, o erro aparece neste arquivo.
 */
export async function loadNfceCore(): Promise<NfceCore> {
  const core: NfceCore = await import("./nfce/index");
  return core;
}
