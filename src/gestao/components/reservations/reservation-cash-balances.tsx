import type { StaysReservationCore } from "@/gestao/lib/integrations/stays/stays-contract";
import Link from "next/link";
import { chargeBalance, staysCollectionMode, type StayCharge } from "@/gestao/lib/finance/receipt-distributions";
import { batchHref } from "@/gestao/lib/finance/ota-batches";
import styles from "@/gestao/components/finance/receipt-distribution.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
export function ReservationCashBalances({ reservation, charges, available }: { reservation: StaysReservationCore; charges: readonly StayCharge[]; available: boolean }) {
  const lodging = charges.find(charge => charge.kind === "lodging" && charge.source === "stays" && charge.status === "active");
  const consumption = charges.filter(charge => charge.kind === "consumption" && charge.status === "active");
  const direct = staysCollectionMode(reservation.originName) === "direct";
  const lodgingPaid = lodging?.distributedCents ?? 0;
  const consumptionTotal = consumption.reduce((sum, item) => sum + item.amountCents, 0);
  const consumptionPaid = consumption.reduce((sum, item) => sum + item.distributedCents, 0);
  const settlement = lodging?.settlement;
  const settlementNetKnown = settlement && (settlement.commissionConfirmed !== false || settlement.channel === "expedia");
  const changed = lodging && (lodging.amountCents !== reservation.grossCents || (settlement && settlement.sourceCents !== reservation.grossCents));
  const status = chargeBalance({ amountCents: reservation.grossCents, distributedCents: lodgingPaid, collectionMode: direct ? "direct" : "ota" }).status;
  return <section className={styles.panel} aria-label="Recebimentos distribuídos nesta reserva"><header><div><h3>Dinheiro recebido nesta reserva</h3><p>Somente valores de entradas financeiras distribuídos para esta estadia.</p></div></header>
    {!available ? <p role="status">Distribuições indisponíveis. A atualização do banco precisa estar concluída para consultar estes saldos.</p> : <>
      <table className={styles.table}><thead><tr><th scope="col">Cobrança</th><th scope="col">Valor</th><th scope="col">Recebido</th><th scope="col">Saldo</th></tr></thead><tbody>
        <tr><td>Hospedagem<small>{settlement ? "Líquido do repasse OTA" : "Inclui extras Stays"}</small></td><td>{settlement && !settlementNetKnown ? "A conferir" : money(settlement?.netCents ?? reservation.grossCents)}</td><td>{money(lodgingPaid)}</td><td>{changed ? "Revisar valor" : settlement && !settlementNetKnown ? "A conferir" : settlement ? money(Math.max(0, settlement.netCents - lodgingPaid)) : direct ? money(reservation.grossCents - lodgingPaid) : "Repasse a definir"}</td></tr>
        <tr><td>Consumo<small>Lançamentos manuais</small></td><td>{money(consumptionTotal)}</td><td>{money(consumptionPaid)}</td><td>{money(consumptionTotal - consumptionPaid)}</td></tr>
      </tbody></table>
      {settlement ? <p className={styles.hint}>{settlement.commissionConfirmed === false
        ? `Comissão a conferir. ${settlement.channel === "expedia" ? `Líquido informado: ${money(settlement.netCents)}.` : "Líquido ainda indefinido."}`
        : `Bruto ${money(settlement.grossCents)} − comissão ${money(settlement.commissionCents)}${settlement.issCents ? ` + ISS ${money(settlement.issCents)}` : ""} = líquido ${money(settlement.netCents)}.`} <Link href={gestaoPath(batchHref(settlement.batchId))}>Lote: {settlement.title}</Link> · {settlement.status === "received" ? "Repasse recebido" : "A receber"}. A comissão não é dinheiro recebido nem dívida do hóspede.</p> : null}
      <p className={styles.hint}>{changed ? "O valor da reserva mudou na Stays. Revise a composição do lote ou as distribuições anteriores antes de continuar." : settlement ? "Composição e baixa gerenciadas em Lotes. A conferência bancária é feita em Transações." : status === "paid" ? "Hospedagem coberta pelos recebimentos distribuídos." : status === "partial" ? "Hospedagem parcialmente recebida." : direct ? "Nenhum recebimento foi distribuído para a hospedagem." : "O pagamento do hóspede à OTA não confirma dinheiro em conta. Organize o repasse e a comissão em Lotes."}</p>
    </>}
  </section>;
}
