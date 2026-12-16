import type { ReservationSettlementFlow as Flow } from "@/gestao/lib/finance/reservation-settlement-flow";
import Link from "next/link";
import { gestaoPath } from "@/gestao/lib/base-path";
import { batchHref, otaChannels, type OtaChannel } from "@/gestao/lib/finance/ota-batches";
import { ReservationBatchAction } from "./reservation-batch-action";
import { ReservationCommissionEditor } from "./reservation-commission-editor";
import type { ReservationCommission } from "@/gestao/lib/finance/reservation-commission";
import styles from "./reservation-ledger.module.css";

const money = (cents: number | null) => cents === null ? "A definir" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const signed = (cents: number | null, sign: "+" | "−") => cents === null ? "A definir" : `${sign} ${money(Math.abs(cents))}`;

export function ReservationSettlementFlow({ flow, reference, channel, batchId, batchTitle, canManageBatch = true, manualCommission = null, commissionAvailable = true }: {
  flow: Flow; reference: string; channel: string | null; batchId: string | null; batchTitle: string | null; canManageBatch?: boolean;
  manualCommission?: ReservationCommission | null; commissionAvailable?: boolean;
}) {
  const ota = flow.mode === "ota";
  const expedia = ota && channel === "expedia";
  const batchChannel = Object.hasOwn(otaChannels, channel ?? "") ? channel as OtaChannel : null;
  const commissionAction = canManageBatch && batchChannel && flow.otaEligible && flow.batchStatus !== "received"
    ? batchId
      ? <ReservationBatchAction reference={reference} channel={batchChannel} batchId={batchId}/>
      : commissionAvailable
        ? <ReservationCommissionEditor reference={reference} channel={batchChannel} lodgingCents={flow.lodgingCents} suggestedCents={flow.commissionCents} manual={manualCommission}/>
        : null
    : null;
  return <section className={styles.settlementFlow} aria-labelledby="reservation-settlement-flow-title">
    <header><div><span>Memória dos valores</span><h2 id="reservation-settlement-flow-title">Da venda ao dinheiro em conta</h2></div>{ota && !batchId && canManageBatch && batchChannel && flow.otaEligible && flow.batchStatus !== "received" ? <ReservationBatchAction reference={reference} channel={batchChannel} batchId={batchId}/> : null}</header>
    <dl className={styles.flowRows}>
      <div><dt>{flow.undifferentiatedStaysBase ? "Hospedagem e extras Stays sem discriminação" : "Hospedagem"}{expedia ? <small>calculada a partir do líquido da Stays e da comissão</small> : null}</dt><dd>{money(expedia ? flow.grossCents : flow.lodgingCents)}</dd></div>
      {ota ? <>
        {expedia ? <><div className={styles.commissionRow}><dt>Comissão OTA <small>{flow.commissionOrigin === "manual" ? "valor manual salvo na reserva" : flow.commissionCents === null ? "informe a comissão" : flow.commissionOrigin === "stays" ? "sugestão da Stays" : "valor definido no lote"}</small></dt><dd className={styles.commissionAmount}>{commissionAction}<span>{signed(flow.commissionCents, "−")}</span></dd></div><div><dt>ISS <small>repassado pela Expedia; calculado automaticamente</small></dt><dd>{signed(flow.issCents, "+")}</dd></div></> : <div className={styles.commissionRow}><dt>Comissão da OTA <small>{flow.commissionOrigin === "batch" ? "valor definido no lote" : flow.commissionOrigin === "manual" ? "valor manual salvo na reserva" : flow.commissionOrigin === "stays" ? "sugestão da Stays" : flow.commissionOrigin === "stale" ? "revisar após mudança da hospedagem" : flow.commissionOrigin === "unavailable" ? "leitura indisponível" : "informe a comissão"}</small></dt><dd className={styles.commissionAmount}>{commissionAction}<span>{signed(flow.commissionCents, "−")}</span></dd></div>}
        <div className={styles.flowSubtotal}><dt>Repasse líquido da hospedagem <small>{batchId ? `Lote ${batchTitle ?? "OTA"} · ${flow.batchStatus === "received" ? "recebido" : "a receber"}` : "prévia; ainda não incluído em lote"}</small></dt><dd>{money(flow.otaNetCents)}</dd></div>
      </> : null}
      <div><dt>Extras e ajustes <small>{ota ? "recebidos diretamente; fora do lote" : "já incluídos no total Stays"}</small></dt><dd>{signed(flow.extrasCents, flow.extrasCents < 0 ? "−" : "+")}</dd></div>
      <div><dt>Consumo <small>recebido diretamente pela pousada; fora do lote</small></dt><dd>{signed(flow.consumptionCents, "+")}</dd></div>
      <div className={styles.flowGrandTotal}><dt>{ota ? "Total previsto em conta" : "Total a receber"}</dt><dd>{money(flow.expectedCents)}</dd></div>
    </dl>
    {ota && !canManageBatch ? <p className={styles.subtle}>Editar a comissão e gerir o repasse exige permissão para Lotes.</p> : null}
    {ota && !commissionAvailable && !batchId ? <p role="status" className={styles.notice}>A comissão manual está indisponível. Não use uma sugestão desatualizada para criar lote.</p> : null}
    {flow.staleCommission ? <p role="status" className={styles.notice}>A hospedagem mudou após a última comissão manual. Confira e salve o valor novamente antes de criar o lote.</p> : null}
    {ota && !flow.otaEligible ? <p className={styles.notice}>Separe hospedagem e extras na composição acima antes de criar ou alterar o lote.</p> : null}
    {ota && flow.batchStatus === "received" ? <p className={styles.subtle}>Este lote já foi recebido. Para rever a comissão, desfaça primeiro a baixa {batchId && canManageBatch ? <Link href={gestaoPath(batchHref(batchId))}>no lote</Link> : "em Lotes"}.</p> : null}
    {flow.staleBatch ? <p role="status" className={styles.notice}>O valor da reserva mudou após a composição do lote. Revise o lote antes de registrar o repasse.</p> : ota && !batchId ? <p className={styles.subtle}>Esta conta é uma prévia. A comissão e o líquido só ficam definidos para o financeiro quando a hospedagem entra em um lote. Pagamentos informados pela Stays não viram entradas em conta.</p> : null}
  </section>;
}
