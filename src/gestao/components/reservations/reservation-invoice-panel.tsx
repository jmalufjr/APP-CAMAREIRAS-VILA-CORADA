import Link from "next/link";
import { listInvoices } from "@/gestao/lib/integrations/fiscal/invoice.server";
import { invoiceLabel } from "@/gestao/lib/integrations/fiscal/invoice";
import styles from "@/app/gestao/fiscal/emissao/issuance.module.css";
import { ReservationInvoicePdf } from "./reservation-invoice-pdf";
import { gestaoPath } from "@/gestao/lib/base-path";
export async function ReservationInvoicePanel({id,reference,totalCents}:{id:string;reference:string;totalCents:number}) {
  const store = await listInvoices([id]); const invoice=store.invoices.get(id);
  return <section className={`${styles.panel} ${styles.reservationPanel}`} aria-label="Nota fiscal da reserva">
    <div><h2>Nota fiscal</h2><span className={`${styles.badge} ${invoice?.status === "issued" ? styles.issued : ""}`}>{invoiceLabel(invoice,store.available,totalCents)}</span>
      <p>Hospedagem + extras + consumo. Emissão após o check-out, com sua autorização na página fiscal.</p></div>
    <div className={styles.actions}>
      {invoice && ["issued","cancelled"].includes(invoice.status) && <ReservationInvoicePdf id={invoice.id} number={invoice.number} cancelled={invoice.status==="cancelled"}/>}
      <Link className={invoice?.status==="issued"?styles.secondary:styles.button} href={gestaoPath(`/fiscal/emissao?reserva=${encodeURIComponent(reference)}`)}>{invoice?.status === "issued" ? "Detalhes fiscais" : "Gerar nota fiscal"}</Link>
    </div>
  </section>;
}
