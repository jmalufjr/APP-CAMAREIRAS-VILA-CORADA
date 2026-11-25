import type { ReceivableChannel, ReceivableCreateInput, ReservationReceivable } from "./reservation-receivables";

export type ReceivableFormDraft = {
  channel: ReceivableChannel;
  paymentMethod: NonNullable<ReservationReceivable["paymentMethod"]> | "";
  gross: string;
  commission: string;
  deduction: string;
  adjustment: string;
  competenceDate: string;
  expectedPaymentDate: string;
  expectedPaymentWindowEnd: string;
  platformEventDate: string;
  platformStatus: ReservationReceivable["platformStatus"];
  status: ReservationReceivable["status"];
};

const toInput = (cents: number | null) => cents === null ? "" : (cents / 100).toFixed(2);
const cents = (value: string) => Math.round(Number(value.replace(",", ".")) * 100);

export function newReceivableDraft(channel: ReceivableChannel, competenceDate: string): ReceivableFormDraft {
  return {
    channel, paymentMethod: "", gross: "", commission: ["direct", "site"].includes(channel) ? "0.00" : "",
    deduction: "0.00", adjustment: "0.00", competenceDate,
    expectedPaymentDate: "", expectedPaymentWindowEnd: "", platformEventDate: "",
    platformStatus: "pending", status: "awaiting_event",
  };
}

export function editReceivableDraft(item: Pick<ReservationReceivable,
  "channel" | "paymentMethod" | "grossCents" | "commissionCents" | "deductionCents" | "adjustmentCents"
  | "competenceDate" | "expectedPaymentDate" | "expectedPaymentWindowEnd" | "platformEventDate" | "platformStatus" | "status"
>): ReceivableFormDraft {
  return {
    channel: item.channel, paymentMethod: item.paymentMethod ?? "", gross: toInput(item.grossCents), commission: toInput(item.commissionCents),
    deduction: toInput(item.deductionCents), adjustment: toInput(item.adjustmentCents), competenceDate: item.competenceDate,
    expectedPaymentDate: item.expectedPaymentDate ?? "", expectedPaymentWindowEnd: item.expectedPaymentWindowEnd ?? "",
    platformEventDate: item.platformEventDate ?? "", platformStatus: item.platformStatus, status: item.status,
  };
}

// Hidden fields keep their original values. Audit remains automatic.
export function receivableFormPayload(draft: ReceivableFormDraft, action: "create" | "edit"): ReceivableCreateInput {
  return {
    channel: draft.channel, paymentMethod: draft.paymentMethod || null, grossCents: cents(draft.gross),
    commissionCents: draft.commission.trim() ? cents(draft.commission) : null,
    deductionCents: cents(draft.deduction), adjustmentCents: cents(draft.adjustment),
    competenceDate: draft.competenceDate, expectedPaymentDate: draft.expectedPaymentDate || null,
    expectedPaymentWindowEnd: draft.expectedPaymentWindowEnd || null, platformEventDate: draft.platformEventDate || null,
    platformStatus: draft.platformStatus, status: draft.status,
    reason: action === "create" ? "Criação de receita pelo formulário simplificado." : "Edição de valor, datas ou meio de pagamento pelo formulário simplificado.",
  };
}
