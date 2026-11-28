import type { MapFinancial } from "./reservation-map";

export type ReceptionPayment = {
  state: "pending" | "partial" | "paid" | "unknown";
  label: string;
  amountCents: number | null;
  amountCaption: string;
  expectedCents: number | null;
  remainingCents: number | null;
  preview: boolean;
  percent: number | null;
};

/** A pre-batch OTA estimate can be shown, but only a confirmed settlement can be marked paid. */
export function receptionPayment(financial: MapFinancial | null): ReceptionPayment {
  const available = !!financial && financial.totalCents !== null;
  const preview = available && financial.expectedCents === null && financial.previewExpectedCents !== null;
  const expectedCents = available ? financial.expectedCents ?? financial.previewExpectedCents : null;
  const receivedCents = financial?.receivedCents ?? null;
  const remainingCents = expectedCents !== null && receivedCents !== null
    ? Math.max(0, expectedCents - receivedCents) : null;
  const percent = expectedCents !== null && expectedCents > 0 && receivedCents !== null
    ? Math.min(100, Math.max(0, Math.round(receivedCents / expectedCents * 100))) : null;
  if (expectedCents === null || receivedCents === null || percent === null) return {
    state: "unknown", label: preview ? "Repasse OTA estimado" : "Valores a conferir", amountCents: expectedCents,
    amountCaption: expectedCents === null ? "saldo indisponível" : preview ? "estimativa · recebido indisponível" : "previsto em conta",
    expectedCents, remainingCents: null, preview, percent: null,
  };
  const paid = financial?.status === "completed" && financial.expectedCents !== null && remainingCents === 0;
  const state = paid ? "paid" : receivedCents > 0 ? "partial" : "pending";
  return {
    state,
    label: paid ? "Quitada em conta" : remainingCents === 0 ? "Quitação a conferir"
      : preview ? "Repasse OTA estimado" : financial?.isOta ? "Repasse OTA pendente" : "Recebimento pendente",
    amountCents: remainingCents,
    amountCaption: remainingCents === 0 && !paid ? "valor coberto · quitação a conferir"
      : preview ? "estimativa a receber · lote não definido" : "falta receber em conta",
    expectedCents, remainingCents, preview, percent,
  };
}
