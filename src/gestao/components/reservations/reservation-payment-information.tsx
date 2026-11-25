import { receivablePaymentMethods, type ReservationReceivable } from "@/gestao/lib/finance/reservation-receivables";
import styles from "./reservation-ledger.module.css";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const date = (value: string | null) => value ? new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`)) : null;

/** Operational payment notices are not cash movements or financial transactions. */
export function ReservationPaymentInformation({ receivables, available }: {
  receivables: readonly ReservationReceivable[]; available: boolean;
}) {
  return <section className={styles.paymentInformation} aria-labelledby="reservation-payment-information-title">
    <header><div><span>Origem operacional</span><h3 id="reservation-payment-information-title">Pagamentos informados</h3><p>Informações da Stays e registros locais anteriores. Não quitam a reserva nem criam dinheiro em conta.</p></div><b>Somente informação</b></header>
    {!available ? <p role="status" className={styles.notice}>Informações de pagamento indisponíveis. O financeiro da reserva continua separado abaixo.</p>
      : receivables.length ? <ul>{receivables.map(item => {
        const cancelled = item.status === "cancelled" || item.status === "reversed";
        return <li key={item.id}><div><strong>{item.source === "stays" ? "Stays" : "Registro local anterior"}</strong><small>{item.paymentMethod ? receivablePaymentMethods[item.paymentMethod] : "Meio não informado"} · {cancelled ? "Cancelado" : item.platformStatus === "confirmed" ? "Informado como pago" : "Pagamento não confirmado"}{item.platformEventDate ? ` · ${date(item.platformEventDate)}` : ""}</small></div><b>{money(item.grossCents)}</b></li>;
      })}</ul> : <p className={styles.empty}>Nenhum pagamento informado para esta reserva.</p>}
  </section>;
}
