import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { listReservationFinancialReceipts } from "@/gestao/lib/finance/financial-receipts.server";
import { listFinancialAccountChoices } from "@/gestao/lib/finance/financial-accounts.server";
import type { StayCharge } from "@/gestao/lib/finance/receipt-distributions";
import { canonicalChannel, type ReservationReceivable } from "@/gestao/lib/finance/reservation-receivables";
import type { reservationFinancialSnapshot } from "@/gestao/lib/finance/reservation-financial-snapshot";
import { reservationSettlementFlow } from "@/gestao/lib/finance/reservation-settlement-flow";
import { reservationEntryCapacityCents } from "@/gestao/lib/finance/reservation-money-summary";
import type { listReservationCommissions } from "@/gestao/lib/finance/reservation-commission.server";
import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import type { UnpaidConsumptionRead } from "@/gestao/lib/integrations/consumos/unpaid-consumption-bills.server";
import { ReservationPricingManager } from "./reservation-pricing-manager";
import { ReservationPaymentInformation } from "./reservation-payment-information";
import { ReservationSettlementFlow } from "./reservation-settlement-flow";
import { FinancialReceiptsManager } from "@/gestao/components/finance/financial-receipts-manager";
import styles from "./reservation-ledger.module.css";
const money = (n: number | null) => n === null ? "A confirmar" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n / 100);
export async function ReservationMoneyWorkspace({ reservation, charges, receivables, financial, paymentsAvailable, commissionStore, pendingConsumption = { state: "ready", bills: [] } }: {
  reservation: StaysReservationCore; charges: readonly StayCharge[]; receivables: readonly ReservationReceivable[];
  financial: ReturnType<typeof reservationFinancialSnapshot>; paymentsAvailable: boolean;
  commissionStore: Awaited<ReturnType<typeof listReservationCommissions>>;
  /** Contas do app das camareiras ainda não pagas e sem cobrança nesta reserva (só informativas). */
  pendingConsumption?: UnpaidConsumptionRead;
}) {
  const identity = getBoundSessionIdentity((await cookies()).getAll());
  const financialAccess = identity?.pageAccess.includes("financial_receipts") ?? false;
  const [receipts, accountStore] = financialAccess ? await Promise.all([listReservationFinancialReceipts(reservation.externalId), listFinancialAccountChoices()]) : [null, null];
  const { book, sourceBook, split, summary, stale, settlement, mode, ready, status, pricesAvailable, chargesAvailable } = financial;
  const channel = canonicalChannel(reservation.originName);
  const flow = reservationSettlementFlow(book, charges, mode, ["booking", "airbnb", "expedia", "decolar"].includes(channel)
    ? channel as "booking" | "airbnb" | "expedia" | "decolar" : null, reservation.commissionCents,
    commissionStore.commissions.get(reservation.externalId), commissionStore.state === "connected");
  const value = (cents: number | null, available = true) => available ? money(cents) : "A conferir";
  const directPendingCents = reservationEntryCapacityCents(charges, mode, summary.remainingCents);
  const expectedVisible = pricesAvailable && chargesAvailable && !stale && reservation.currency === "BRL";
  return <>
    <ReservationPricingManager reference={reservation.reference} book={book} sourceBook={sourceBook} charges={charges} available={pricesAvailable && chargesAvailable && reservation.currency === "BRL"} consumptionAvailable={chargesAvailable} pendingConsumption={pendingConsumption} />
    {pricesAvailable && chargesAvailable && !stale && reservation.currency === "BRL" ? <ReservationSettlementFlow flow={flow} reference={reservation.reference} channel={channel}
      batchId={settlement?.batchId ?? null} batchTitle={settlement?.title ?? null} canManageBatch={identity?.pageAccess.includes("batches") ?? false}
      manualCommission={commissionStore.commissions.get(reservation.externalId) ?? null} commissionAvailable={commissionStore.state === "connected"}/> : <p className={styles.notice}>Memória dos valores indisponível até a composição e as cobranças estarem conferidas.</p>}
    <section className={`${styles.section} ${styles.finance}`} id="financeiro" aria-labelledby="reservation-finance-title">
      <header className={styles.heading}><div><span>Financeiro da reserva</span><h2 id="reservation-finance-title">Entradas e pagamentos informados</h2></div><p>A situação Pendente/Quitada está no cabeçalho. Só entradas financeiras distribuídas quitam a reserva.</p></header>
      {financialAccess ? <><FinancialReceiptsManager receipts={receipts?.receipts ?? []} accounts={accountStore?.accounts ?? []} available={receipts?.state === "connected" && accountStore?.state === "connected" && chargesAvailable && pricesAvailable && !stale && reservation.currency === "BRL"} reservationReference={reservation.reference} collectionMode={mode} totalReceivableCents={flow.expectedCents} directPendingCents={directPendingCents}/>{receipts?.state !== "connected" ? <p role="status">Entradas financeiras indisponíveis. Atualize a página para tentar novamente.</p> : !receipts.receipts.length ? <p className={styles.empty}>Nenhuma entrada financeira distribuída para esta reserva.</p> : null}</> : <p className={styles.notice}>A consulta e a gestão das entradas em conta exigem acesso a Transações.</p>}
      <ReservationPaymentInformation receivables={receivables} available={paymentsAvailable}/>
    </section>
    <section className={styles.section} id="indicadores" aria-labelledby="reservation-indicators-title">
      <header className={styles.heading}><div><span>Conferência final</span><h2 id="reservation-indicators-title">Valores da reserva</h2></div><p>Composição da cobrança e dinheiro em conta, sem somar o pagamento informado pela Stays.</p></header>
      <div className={styles.metricGroup}>
        <h3>O que foi cobrado</h3><div className={styles.metrics}>
          <article><span>Hospedagem</span><strong>{value(split.lodgingCents, pricesAvailable)}</strong><small>{channel === "expedia" ? "Base Stays da hospedagem, já líquida" : "Base de hospedagem da reserva"}</small></article>
          <article><span>Extras</span><strong>{value(split.extrasCents, pricesAvailable)}</strong><small>Stays e lançamentos manuais classificados como extra</small></article>
          <article><span>Consumo</span><strong>{value(summary.consumptionCents, chargesAvailable)}</strong><small>{summary.openConsumptionUnknown ? "Cobranças lançadas; contas do app a conferir" : summary.openConsumptionCents > 0 ? `Cobranças lançadas · mais ${money(summary.openConsumptionCents)} em conta aberta na suíte, a receber` : "Cobranças de consumo lançadas à parte"}</small></article>
          <article className={styles.metricTotal}><span>Total registrado</span><strong>{value(summary.totalCents, pricesAvailable && chargesAvailable)}</strong><small>Hospedagem + extras + consumo</small></article>
        </div>
      </div>
      <div className={styles.metricGroup}>
        <h3>Como chega à conta</h3><div className={`${styles.metrics} ${styles.cashMetrics}`}>
          <article><span>Comissão OTA</span><strong>{mode === "ota" ? value(flow.commissionCents, pricesAvailable) : "Não se aplica"}</strong><small>{mode === "ota" ? flow.commissionOrigin === "batch" ? "Valor definido no lote" : flow.commissionOrigin === "manual" ? "Valor manual salvo na reserva" : flow.staleCommission ? "Revisar após alteração da hospedagem" : "Prévia; confirme no lote" : "Recebimento direto"}</small></article>
          <article><span>Repasse da hospedagem</span><strong>{mode === "ota" ? value(flow.otaNetCents, pricesAvailable) : "Não se aplica"}</strong><small>{mode === "ota" ? settlement ? "Líquido definido no lote" : "Prévia; ainda sem lote" : "Não há repasse de OTA"}</small></article>
          <article><span>Previsto em conta</span><strong>{value(summary.expectedCents, expectedVisible)}</strong><small>{mode === "ota" ? "Repasse líquido + extras + consumo diretos" : "Total da estadia"}</small></article>
          <article><span>Entradas atribuídas</span><strong>{value(summary.receivedCents, chargesAvailable)}</strong><small>Distribuições financeiras desta reserva</small></article>
          <article className={`${styles.metricTotal} ${status.state === "completed" ? styles.metricComplete : styles.metricPending}`}><span>{summary.excessCents && ready ? "Excesso a revisar" : "Falta receber"}</span><strong>{ready ? value(summary.excessCents ? summary.excessCents : summary.remainingCents) : "A definir"}</strong><small>{status.state === "completed" ? "Previsto e recebido coincidem" : status.reason}</small></article>
        </div>
      </div>
      {summary.excessCents && ready ? <p className={styles.notice}>Há {money(summary.excessCents)} distribuídos acima do esperado. Revise os valores e as distribuições.</p> : null}
      {stale ? <p className={styles.notice}>Saldos a confirmar: confira a mudança da Stays na composição acima.</p> : null}
    </section>
  </>;
}
