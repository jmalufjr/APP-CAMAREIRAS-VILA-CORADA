// Conferência da data lida pela IA numa nota que chegou pelo WhatsApp. As notas são brasileiras (dia/mês/ano), mas a IA
// às vezes inverte dia e mês quando o dia vai até 12 (02/12 vira 12/02). A data da mensagem do WhatsApp (sempre certa)
// serve de referência: a nota é do dia da mensagem ou de pouco antes. Função pura, só calendário "YYYY-MM-DD".

export const RECEIPT_MAX_DAYS_BEFORE_MESSAGE = 60;

function daysBetween(a: string, b: string): number {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
}

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

// Data plausível: no máximo 1 dia depois da mensagem (fuso, nota emitida à noite) e até 60 dias antes dela.
function plausible(date: string, messageDate: string): boolean {
  const diff = daysBetween(date, messageDate);
  return diff >= -1 && diff <= RECEIPT_MAX_DAYS_BEFORE_MESSAGE;
}

// Dia e mês trocados (só quando a troca é uma data válida e diferente).
export function swapDayMonth(date: string): string | null {
  const [y, m, d] = date.split("-").map(Number);
  if (d === m) return null;
  return validDate(y, d, m);
}

// uncertain = a data lida não fazia sentido nem com dia/mês trocados (usou a da mensagem): precisa de conferência humana.
export type ReconciledDate = { date: string; note: string | null; changed: boolean; uncertain: boolean };

export function reconcileReceiptDate(aiDate: string | null | undefined, messageDate: string): ReconciledDate {
  if (!aiDate || !/^\d{4}-\d{2}-\d{2}$/.test(aiDate)) return { date: messageDate, note: null, changed: false, uncertain: false };
  if (plausible(aiDate, messageDate)) return { date: aiDate, note: null, changed: false, uncertain: false };
  const swapped = swapDayMonth(aiDate);
  const dmy = (d: string) => d.split("-").reverse().join("/");
  if (swapped && plausible(swapped, messageDate)) {
    return { date: swapped, note: `A IA leu ${dmy(aiDate)}; o sistema corrigiu para ${dmy(swapped)} (dia e mês estavam invertidos). Confira na foto.`, changed: true, uncertain: false };
  }
  return {
    date: messageDate,
    note: `A IA leu ${dmy(aiDate)}, longe da data da mensagem; o sistema usou a data da mensagem (${dmy(messageDate)}). Confira a data na foto.`,
    changed: true,
    uncertain: true,
  };
}
