import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import styles from "./reservation-stays-extras.module.css";

type Props = { reservation: Pick<StaysReservationCore, "grossCents" | "hostingCents" | "extrasCents" | "extrasBreakdown" | "currency"> };
const labels = { fee: "Taxa", service: "Serviço extra", discount: "Desconto" };

export function ReservationStaysExtras({ reservation }: Props) {
  const { hostingCents, extrasCents, grossCents, extrasBreakdown: breakdown } = reservation;
  const money = (cents: number | null) => cents === null ? "Não informado" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: reservation.currency }).format(cents / 100);
  const compositionMismatch = hostingCents !== null && extrasCents !== null && hostingCents + extrasCents !== grossCents;
  const itemMismatch = breakdown?.differenceCents !== null && breakdown?.differenceCents !== undefined && breakdown.differenceCents !== 0;
  return <section className={styles.section} aria-label="Hospedagem e extras da Stays">
    <header><h3>Composição da reserva</h3><span>Stays</span></header>
    <dl className={styles.totals}>
      <div><dt>Hospedagem</dt><dd>{money(hostingCents)}</dd></div>
      <div><dt>Extras e descontos</dt><dd>{money(extrasCents)}</dd></div>
      <div className={styles.total}><dt>Total na Stays</dt><dd>{money(grossCents)}</dd></div>
    </dl>
    <p className={styles.note}>Os extras já fazem parte do total da Stays. Não são somados novamente.</p>
    {compositionMismatch ? <p className={styles.warning} role="status">A composição não fecha com o total informado pela Stays. Total preservado; confira na origem.</p> : null}
    <details className={styles.details}>
      <summary>Ver extras da Stays</summary>
      {breakdown?.items.length ? <ul className={styles.items}>{breakdown.items.map((item, index) => <li key={`${item.kind}-${item.externalId ?? index}`}>
        <div><span>{labels[item.kind]}{item.quantity !== null ? ` · ${item.quantity} un.` : ""}</span><b>{item.name}</b></div><strong>{money(item.amountCents)}</strong>
      </li>)}</ul> : <p>{breakdown?.state === "available" && !itemMismatch ? "Nenhum extra lançado na Stays." : "O detalhamento dos extras não está disponível nesta consulta."}</p>}
      {breakdown?.state === "partial" ? <p className={styles.warning}>Detalhamento parcial. O total da Stays foi preservado, sem estimar itens ausentes.</p> : null}
      {itemMismatch ? <p className={styles.warning} role="status">Os itens não fecham com o subtotal de extras da Stays. Confira na origem.</p> : null}
    </details>
  </section>;
}
