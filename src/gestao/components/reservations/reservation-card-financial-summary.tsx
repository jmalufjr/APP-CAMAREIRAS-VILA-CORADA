type Summary = { totalCents: number | null; receivedCents: number | null; remainingCents: number | null; expectedCents: number | null; extrasCents: number | null; consumptionCents: number | null; commissionCents: number | null };

const money = (cents: number | null) => cents === null ? "A conferir" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

export function ReservationCardFinancialSummary({ summary }: {
  summary: Summary;
}) {
  return <div className="reservationCardFinance" aria-label="Valores atuais da estadia e recebimentos financeiros distribuídos">
    <span className="reservationCardFinanceTotal"><small>Total da estadia</small><b>{money(summary.totalCents)}</b><small>Extras {money(summary.extrasCents)} · Consumo {money(summary.consumptionCents)}</small></span>
    <span><small>Recebido em conta</small><b>{money(summary.receivedCents)}</b></span>
    <span><small>Falta receber</small><b>{money(summary.remainingCents)}</b></span>
    <span><small>Líquido previsto</small><b>{money(summary.expectedCents)}</b>{summary.commissionCents!==null && <small>Comissão {money(summary.commissionCents)}</small>}</span>
  </div>;
}
