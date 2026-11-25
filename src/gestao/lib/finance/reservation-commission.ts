import { isUuid } from "./receipt-distributions";
import type { OtaChannel } from "./ota-batches";

export type ReservationCommission = {
  commissionCents: number;
  lodgingCents: number;
  channel: OtaChannel;
  revision: number;
};

export type CommissionInput = {
  commissionCents: number;
  expectedRevision: number;
  requestId: string;
  reason?: string;
};

export function commissionAuditReason(input: CommissionInput) {
  return input.reason ?? (input.expectedRevision === 0 ? "Comissão definida na reserva" : "Comissão atualizada na reserva");
}

export function parseCommissionInput(value: unknown): CommissionInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!Number.isSafeInteger(row.commissionCents) || Number(row.commissionCents) < 0
    || !Number.isSafeInteger(row.expectedRevision) || Number(row.expectedRevision) < 0
    || !isUuid(row.requestId)
    || row.reason !== undefined && (typeof row.reason !== "string" || row.reason.trim().length < 3 || row.reason.trim().length > 300)) return null;
  return { commissionCents: Number(row.commissionCents), expectedRevision: Number(row.expectedRevision),
    requestId: row.requestId, ...(typeof row.reason === "string" ? { reason: row.reason.trim() } : {}) };
}
