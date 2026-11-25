import type { InvoiceParticipants } from "@/gestao/lib/integrations/fiscal/invoice-participants";
import styles from "./fiscal-notes.module.css";

export function InvoiceParties({ participants }: { participants: InvoiceParticipants | null }) {
  return <dl className={styles.invoiceParties}>
    <div><dt>Prestador</dt><dd>{participants ? participants.providerName ?? "Não informado na nota" : "Nome indisponível"}</dd></div>
    <div><dt>Tomador</dt><dd>{participants ? participants.recipientName ?? "Não informado na nota" : "Nome indisponível"}</dd></div>
  </dl>;
}
