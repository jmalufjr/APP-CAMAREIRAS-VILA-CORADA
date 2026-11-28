import type { ReservationReceivable } from "@/gestao/lib/finance/reservation-receivables";
import { calculateReservationReceivableComposition } from "@/gestao/lib/finance/reservation-financial-composition";

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = (cents: number | null) => cents === null ? "A confirmar" : brl.format(cents / 100);

export function ReservationFinancialComposition({
  contractedGrossCents, staysPaidCents, receivables, available,
}: { contractedGrossCents: number; staysPaidCents: number; receivables: readonly ReservationReceivable[]; available: boolean }) {
  if (!available) return <section className="reservationFinanceComposition reservationFinanceDossier unavailable" aria-label="Composição financeira indisponível">
    <header><div><p>Composição do valor</p><h3>Leitura financeira indisponível</h3><span>O contrato permanece visível sem estimar comissão, repasse ou crédito bancário.</span></div></header>
    <div className="reservationFinanceUnavailableValues"><div><span>Bruto contratado</span><b>{money(contractedGrossCents)}</b></div><div><span>Informado pela Stays</span><b>{money(staysPaidCents)}</b></div></div>
  </section>;

  const composition = calculateReservationReceivableComposition(contractedGrossCents, receivables);
  const {
    activeReceivables, isOta, paymentTotalCents, paymentConfirmedCents, paymentOpenCents, paymentPercent,
    grossReceivableCents, contractDifferenceCents, needsReview,
  } = composition;
  const coverageDifference = contractDifferenceCents === null
    ? "diferença a confirmar"
    : contractDifferenceCents < 0
    ? `excesso de ${money(Math.abs(contractDifferenceCents))}`
    : contractDifferenceCents > 0
      ? `falta cobrir ${money(contractDifferenceCents)}`
      : "sem diferença";
  const paymentState = paymentPercent >= 100 ? "paid" : paymentConfirmedCents > 0 ? "partial" : "pending";
  const paymentStateLabel = paymentState === "paid" ? "Pagamento concluído" : paymentState === "partial" ? "Pagamento parcial" : "Pagamento pendente";
  const destinationLabel = isOta ? "Pago à OTA" : "Pago na reserva";

  return <section className="reservationFinanceComposition reservationFinanceDossier" aria-label="Composição financeira da reserva">
    <header>
      <div><p>Pagamentos informados na reserva</p><h3>{paymentStateLabel}</h3><span>{isOta ? "Valor integral pago pelo hóspede à OTA, sem descontar comissão. Não confirma recebimento em conta." : "Pagamentos registrados na Stays e lançamentos manuais da reserva. A distribuição do dinheiro recebido aparece separadamente abaixo."}</span></div>
      <span className={`reservationPaymentState ${paymentState}`}>{paymentPercent}% pago</span>
    </header>

    <div className={`reservationPaymentOverview ${paymentState}`}>
      <dl>
        <div className="total"><dt>Valor da reserva</dt><dd>{money(paymentTotalCents)}</dd><small>Valor integral cobrado</small></div>
        <div className="received"><dt>{destinationLabel}</dt><dd>{money(paymentConfirmedCents)}</dd><small>{isOta ? "Confirmado pela plataforma" : "Confirmado na reserva"}</small></div>
        <div className="open"><dt>Falta pagar</dt><dd>{money(paymentOpenCents)}</dd><small>{paymentState === "paid" ? "Reserva quitada" : "Saldo do pagamento"}</small></div>
      </dl>
      <div className="reservationPaymentBar"><div><span>{paymentStateLabel}</span><b>{paymentPercent}%</b></div><div role="progressbar" aria-label="Percentual pago da reserva" aria-valuemin={0} aria-valuemax={100} aria-valuenow={paymentPercent}><i style={{ width: `${paymentPercent}%` }}/></div></div>
    </div>


    <details className="reservationFinanceBreakdown">
      <summary><span>Conferir origem dos valores</span><small>Cobertura da Stays e lançamentos da reserva</small></summary>
      <dl className="reservationFinanceChecks reservationPaymentChecks">
        <div><dt>Valor informado na reserva</dt><dd>{money(contractedGrossCents)}</dd></div>
        <div><dt>Cobertura dos lançamentos</dt><dd>{money(grossReceivableCents)}</dd></div>
        <div><dt>Diferença de cobertura</dt><dd>{coverageDifference}</dd></div>
        <div><dt>Resumo pago na Stays</dt><dd>{money(staysPaidCents)}</dd></div>
        <div><dt>Lançamentos ativos</dt><dd>{activeReceivables}</dd></div>
        <div><dt>Conferência</dt><dd>{needsReview ? "Revisar cobertura" : "Cobertura conferida"}</dd></div>
      </dl>
    </details>
  </section>;
}
