/**
 * Quando a reserva tem mais de uma conta de consumo, a linha de "Emitir notas" pergunta ao servidor quais contas
 * estão prontas para receber nota (GET /gestao/api/reservations/[reference]/notes, a mesma leitura do painel da
 * reserva) e deixa a pessoa escolher. Aqui fica só a leitura dessa resposta: pura, tolerante e fechada por
 * padrão (conta que o servidor não liberou nunca vira opção).
 */
export type AccountChoice = { accountId: string; label: string; amountCents: number | null };
export type AccountChoices = {
  /** Contas que o servidor liberou para emitir agora. */
  ready: AccountChoice[];
  /** Frase do servidor explicando por que não há conta pronta, quando ele mandou. */
  reason: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Raw = Record<string, unknown>;
const isRecord = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const phrase = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return clean && clean.length <= max ? clean : null;
};
const firstMessage = (list: unknown): string | null => {
  if (!Array.isArray(list)) return null;
  for (const entry of list) {
    const message = isRecord(entry) ? phrase(entry.message, 240) : null;
    if (message) return message;
  }
  return null;
};

export function accountChoices(data: unknown): AccountChoices {
  const consumption = isRecord(data) && isRecord(data.consumption) ? data.consumption : null;
  const list = consumption && Array.isArray(consumption.accounts) ? consumption.accounts : isRecord(data) && Array.isArray(data.accounts) ? data.accounts : [];
  const ready: AccountChoice[] = [];
  let reason: string | null = firstMessage(consumption?.blocks);
  const seen = new Map<string, number>();
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const preview = isRecord(entry.preview) ? entry.preview : null;
    const actions = isRecord(entry.actions) ? entry.actions : null;
    const accountId = typeof entry.accountId === "string" && UUID.test(entry.accountId) ? entry.accountId.toLowerCase() : null;
    // Só entra a conta que o servidor disse, com todas as letras, que pode emitir.
    const allowed = actions ? actions.issue === true : preview?.canIssue === true;
    if (!accountId || !allowed || (preview && preview.canIssue === false)) {
      reason ??= firstMessage(preview?.blocks) ?? (isRecord(entry.previewError) ? phrase(entry.previewError.message, 240) : null);
      continue;
    }
    const base = phrase(entry.label, 80) ?? phrase(entry.suiteLabel, 80) ?? phrase(preview?.suiteLabel, 80) ?? "Conta de consumo";
    const position = (seen.get(base) ?? 0) + 1;
    seen.set(base, position);
    const amount = preview && typeof preview.amountCents === "number" && Number.isSafeInteger(preview.amountCents) && preview.amountCents >= 0 ? preview.amountCents : null;
    ready.push({ accountId, label: position > 1 ? `${base} · conta ${position}` : base, amountCents: amount });
  }
  return { ready, reason };
}
