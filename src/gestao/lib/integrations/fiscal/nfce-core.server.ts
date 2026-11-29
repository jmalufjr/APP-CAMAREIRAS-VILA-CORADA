import "server-only";
import type { NfceCertificate, NfceCore } from "./nfce/types";

/**
 * O que o serviço usa do núcleo: as 17 funções do contrato e a assinatura do evento de cancelamento, que o núcleo
 * oferece à parte para o evento ASSINADO poder ser gravado antes do envio (o que foi gravado é o que foi enviado).
 */
export type NfceCorePort = NfceCore & {
  /** Assina o <evento> de cancelamento; sendCancelEvent envia o texto assinado exatamente como recebeu. */
  signCancelEvent: (eventXml: string, certificate: NfceCertificate) => string;
};

/**
 * Única porta do serviço para o núcleo da NFC-e (montar, assinar, transmitir, consultar, cancelar e desenhar o
 * DANFE). O núcleo é carregado só na hora de usar, porque traz bibliotecas pesadas (assinatura XML e PDF), e é
 * conferido aqui contra o contrato de ./nfce/types: se uma assinatura mudar, o erro aparece neste arquivo.
 */
export async function loadNfceCore(): Promise<NfceCorePort> {
  const core: NfceCorePort = await import("./nfce/index");
  return core;
}
