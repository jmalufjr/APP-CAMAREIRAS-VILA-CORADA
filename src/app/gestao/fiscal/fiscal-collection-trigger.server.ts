import "server-only";
import { after } from "next/server";
import { maybeTriggerFiscalCollection } from "@/gestao/lib/integrations/fiscal/dfe/fiscal-collection.server";

/**
 * Atualização oportunista: ao abrir uma página fiscal, pede a coleta de documentos da SEFAZ depois que a
 * resposta já foi enviada. Quem decide se há algo a fazer (65 minutos desde a última checagem, bloqueios,
 * chaves ligadas) é a própria rotina de coleta; aqui só se garante que a página nunca espera nem quebra por ela.
 */
export function triggerFiscalCollection(): void {
  try {
    after(async () => {
      try {
        await maybeTriggerFiscalCollection();
      } catch {
        // A coleta registra o próprio resultado; uma falha aqui não pode afetar a tela.
      }
    });
  } catch {
    // Fora de um pedido (teste, pré-renderização) não há o que agendar.
  }
}
