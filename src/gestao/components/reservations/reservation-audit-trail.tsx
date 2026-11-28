import type { ReactNode } from "react";
import type { ReceivableHistory } from "@/gestao/lib/finance/reservation-receivables";

const historyLabels: Record<ReceivableHistory["action"], string> = {
  created: "Registro criado",
  updated: "Registro atualizado",
  cancelled: "Registro cancelado",
  reversed: "Movimento revertido",
  reopened: "Conciliação reaberta",
  allocated: "Vínculo financeiro registrado",
  reconciled: "Conciliação concluída",
};

const dateTime = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
});

export function ReservationAuditTrail({ history, items }: { history: readonly ReceivableHistory[]; items: readonly [string, ReactNode][] }) {
  return <div className="reservationAuditGrid">
    <article className="reservationDetailCard reservationRecordCard">
      <p>Identificação operacional</p>
      <h3>Registro da reserva</h3>
      <dl className="reservationKeyValue">{items.map(([term, content]) => <div key={term}><dt>{term}</dt><dd>{content}</dd></div>)}</dl>
    </article>
    <article className="reservationDetailCard reservationHistoryCard">
      <div className="reservationHistoryHeading"><div><p>Eventos preservados</p><h3>Histórico financeiro</h3></div><span>{history.length} evento{history.length === 1 ? "" : "s"}</span></div>
      {history.length ? <ol className="reservationHistoryList">{history.map((entry) => <li key={entry.id}>
        <i aria-hidden="true"/>
        <div><b>{historyLabels[entry.action]}</b><span>{dateTime.format(new Date(entry.occurredAt))}</span>{entry.reason ? <small>{entry.reason}</small> : null}</div>
      </li>)}</ol> : <div className="reservationHistoryEmpty"><b>Nenhum evento financeiro registrado</b><span>Novas criações, edições e conciliações aparecerão aqui.</span></div>}
    </article>
  </div>;
}
