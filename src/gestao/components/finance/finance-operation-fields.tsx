"use client";

import { receivablePaymentMethods } from "@/gestao/lib/finance/reservation-receivables";
import type { ReceivableFormDraft } from "@/gestao/lib/finance/receivable-form";
export type { ReceivableFormDraft } from "@/gestao/lib/finance/receivable-form";

export function ReceivableFormFields({ draft, setDraft, autoFocus = false }: {
  draft: ReceivableFormDraft;
  setDraft: (draft: ReceivableFormDraft) => void;
  autoFocus?: boolean;
}) {
  return <div className="financeOperationBody">
    <div className="canonicalFormGrid">
      <label><span>Valor da transação</span><input autoFocus={autoFocus} inputMode="decimal" required type="number" min="0.01" step="0.01" value={draft.gross} onChange={event => setDraft({ ...draft, gross: event.target.value })}/></label>
      <label><span>Meio de pagamento</span><select value={draft.paymentMethod} onChange={event => setDraft({ ...draft, paymentMethod: event.target.value as ReceivableFormDraft["paymentMethod"] })}><option value="">Não informado</option>{Object.entries(receivablePaymentMethods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label><span>Data de pagamento</span><input type="date" value={draft.platformEventDate} onChange={event => setDraft({ ...draft, platformEventDate: event.target.value })}/></label>
      <label><span>Data de competência</span><input required type="date" value={draft.competenceDate} onChange={event => setDraft({ ...draft, competenceDate: event.target.value })}/></label>
    </div>
  </div>;
}
