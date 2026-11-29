import type { NoteTone } from "@/gestao/lib/integrations/fiscal/notes-contract";

/**
 * Tons do kit fiscal. São os mesmos nomes que a área já usava (ok, warn, bad, neutral), mais "info".
 * Os tons dos selos de nota (notes-contract.ts: success, pending, danger) também são aceitos e viram os do kit,
 * para ninguém precisar converter na página.
 */
export type KitTone = "neutral" | "info" | "ok" | "warn" | "bad";
export type AnyTone = KitTone | NoteTone;

const ALIASES: Record<string, KitTone> = { success: "ok", pending: "warn", danger: "bad" };
const KIT_TONES: readonly string[] = ["neutral", "info", "ok", "warn", "bad"];

/** Tom do kit para qualquer tom conhecido; o que não for conhecido vira neutro (nunca verde por engano). */
export function kitTone(tone: AnyTone | string | null | undefined): KitTone {
  if (!tone) return "neutral";
  if (KIT_TONES.includes(tone)) return tone as KitTone;
  return ALIASES[tone] ?? "neutral";
}

/** Junta classes, ignorando as vazias. */
export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}
