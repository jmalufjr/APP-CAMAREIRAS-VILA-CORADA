import { isUuid } from "./receipt-distributions";

export type ReclassificationInput = {
  source: "extra" | "consumption"; itemId: string; expectedBookRevision: number;
  expectedChargeRevision: number | null; sourceKey: string; requestId: string;
  description: string; amountCents: number; competenceDate: string; reason: string;
  targetImportedChargeId: string | null; expectedImportedChargeRevision: number | null;
};

export function parseReclassificationInput(value: unknown): ReclassificationInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.source !== "extra" && row.source !== "consumption") return null;
  const targetImportedChargeId = row.targetImportedChargeId ?? null;
  const expectedImportedChargeRevision = row.expectedImportedChargeRevision ?? null;
  if (typeof row.itemId !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(row.itemId)) return null;
  if (!Number.isSafeInteger(row.expectedBookRevision) || Number(row.expectedBookRevision) < 0
    || (row.source === "consumption" && (!isUuid(row.itemId) || !Number.isSafeInteger(row.expectedChargeRevision) || Number(row.expectedChargeRevision) < 0))
    || typeof row.sourceKey !== "string" || row.sourceKey.length > 300 || !isUuid(row.requestId)
    || typeof row.description !== "string" || !row.description.trim() || row.description.trim().length > 200
    || !Number.isSafeInteger(row.amountCents) || Number(row.amountCents) <= 0
    || typeof row.competenceDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.competenceDate)
    || typeof row.reason !== "string" || row.reason.trim().length < 3 || row.reason.trim().length > 300) return null;
  if ((targetImportedChargeId !== null && (row.source !== "extra" || !isUuid(targetImportedChargeId)
    || !Number.isSafeInteger(expectedImportedChargeRevision) || Number(expectedImportedChargeRevision) < 0))
    || (targetImportedChargeId === null && expectedImportedChargeRevision !== null)) return null;
  const date = new Date(`${row.competenceDate}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== row.competenceDate) return null;
  return { source: row.source, itemId: row.itemId, expectedBookRevision: Number(row.expectedBookRevision),
    expectedChargeRevision: row.source === "consumption" ? Number(row.expectedChargeRevision) : null,
    sourceKey: row.sourceKey, requestId: row.requestId, description: row.description.trim(),
    amountCents: Number(row.amountCents), competenceDate: row.competenceDate, reason: row.reason.trim(),
    targetImportedChargeId, expectedImportedChargeRevision: expectedImportedChargeRevision === null ? null : Number(expectedImportedChargeRevision) };
}
