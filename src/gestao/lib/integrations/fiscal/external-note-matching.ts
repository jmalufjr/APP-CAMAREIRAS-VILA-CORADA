/**
 * Casamento das notas de hospedagem emitidas FORA do sistema (marcação "EMITIDA-EXTERNA" na reserva, sem o XML) com a
 * nota verdadeira do acervo do portal nacional. Regra pura, sem banco: quem chama lê o acervo e as reservas.
 *
 * Ordem das regras:
 *  1. "reference": o código da reserva está escrito no texto do serviço da nota (como "da reserva QM01J,").
 *  2. "amount": a nota tem o mesmo valor da marcação (valor do serviço ou valor líquido), foi emitida entre 45 dias
 *     antes e 60 dias depois do check-out, e é a melhor escolha sem empate: primeiro o nome (quem recebe a nota ou o
 *     hóspede escrito nela, comparado com o hóspede da reserva), depois a data mais perto do check-out.
 * Nota cancelada nunca entra pelo valor. Empate de nome e data fica sem vínculo, para uma pessoa decidir.
 */
export type ExternalNoteCandidate = {
  nsu: string;
  accessKey: string;
  number: string;
  issuedAt: string | null;
  /** Valor do serviço (vServ) e valor líquido (vLiq) da nota; qualquer um dos dois pode bater. */
  amountsCents: number[];
  recipientName: string | null;
  guestName: string | null;
  /** Texto do serviço da nota, onde notas antigas escreviam o código da reserva. */
  description: string;
  cancelled: boolean;
};
export type ExternalPlaceholder = {
  invoiceId: string;
  externalId: string;
  reference: string;
  guestName: string | null;
  checkOut: string | null;
  amountCents: number;
};
export type ExternalNoteMatch = { invoiceId: string; note: ExternalNoteCandidate; rule: "reference" | "amount"; nameScore: number; days: number | null };
export type ExternalMatchResult = { matches: ExternalNoteMatch[]; ambiguous: string[] };

/**
 * Vínculo seguro o bastante para gravar sem uma pessoa olhar: código da reserva na nota; ou nome em comum; ou, sem
 * nome, valor quebrado (não termina em R$ 0,00 de dezena), nota emitida até 10 dias do check-out e nenhuma outra
 * reserva sem nota com o mesmo valor. O resto vai para conferência.
 */
export function isSafeExternalMatch(match: ExternalNoteMatch, openAmountsCents: ReadonlySet<number>): boolean {
  if (match.rule === "reference" || match.nameScore > 0) return true;
  const amount = match.note.amountsCents.find(value => value > 0) ?? 0;
  return amount % 1000 !== 0 && match.days !== null && match.days <= 10 && !openAmountsCents.has(amount);
}

const STOP = new Set(["DE", "DA", "DO", "DAS", "DOS", "E", "LTDA", "ME", "SA", "EIRELI"]);
export function nameTokens(value: string | null | undefined): Set<string> {
  const plain = (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ");
  return new Set(plain.split(/\s+/).filter(token => token.length >= 3 && !STOP.has(token)));
}
function overlap(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const token of a) if (b.has(token)) count += 1;
  return count;
}
function dayNumber(value: string | null): number | null {
  if (!value) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!day) return null;
  return Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])) / 86_400_000;
}
/** Dia da emissão em Brasília (a nota traz o horário com fuso). */
function issuedDay(value: string | null): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return dayNumber(value);
  return Math.floor((time - 3 * 3_600_000) / 86_400_000);
}
function referenceIn(description: string, reference: string): boolean {
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(reference)) return false;
  return new RegExp(`(^|[^A-Za-z0-9])${reference}([^A-Za-z0-9]|$)`, "i").test(description);
}

export function matchExternalNotes(notes: readonly ExternalNoteCandidate[], placeholders: readonly ExternalPlaceholder[]): ExternalMatchResult {
  const matches: ExternalNoteMatch[] = [];
  const usedNotes = new Set<string>();
  const usedInvoices = new Set<string>();
  const ambiguous = new Set<string>();

  // 1. Código da reserva escrito na nota: só vale quando exatamente uma nota viva cita a reserva.
  for (const placeholder of placeholders) {
    const citing = notes.filter(note => !note.cancelled && referenceIn(note.description, placeholder.reference));
    if (citing.length === 1 && !usedNotes.has(citing[0].accessKey)) {
      matches.push({ invoiceId: placeholder.invoiceId, note: citing[0], rule: "reference", nameScore: 0, days: null });
      usedNotes.add(citing[0].accessKey); usedInvoices.add(placeholder.invoiceId);
    } else if (citing.length > 1) ambiguous.add(placeholder.invoiceId);
  }

  // 2. Valor + data + nome, sem empate.
  type Pair = { placeholder: ExternalPlaceholder; note: ExternalNoteCandidate; nameScore: number; days: number };
  const pairs: Pair[] = [];
  for (const placeholder of placeholders) {
    if (usedInvoices.has(placeholder.invoiceId) || ambiguous.has(placeholder.invoiceId)) continue;
    const checkOut = dayNumber(placeholder.checkOut);
    const guest = nameTokens(placeholder.guestName);
    for (const note of notes) {
      if (note.cancelled || usedNotes.has(note.accessKey) || !note.amountsCents.includes(placeholder.amountCents)) continue;
      const issued = issuedDay(note.issuedAt);
      if (checkOut === null || issued === null) continue;
      const delta = issued - checkOut;
      if (delta < -45 || delta > 60) continue;
      const nameScore = Math.max(overlap(guest, nameTokens(note.recipientName)), overlap(guest, nameTokens(note.guestName)));
      pairs.push({ placeholder, note, nameScore, days: Math.abs(delta) });
    }
  }
  const better = (a: Pair, b: Pair) => b.nameScore - a.nameScore || a.days - b.days;
  pairs.sort(better);
  for (const pair of pairs) {
    if (usedInvoices.has(pair.placeholder.invoiceId) || usedNotes.has(pair.note.accessKey)) continue;
    // Empate: outra nota igualmente boa para a mesma reserva, ou outra reserva igualmente boa para a mesma nota.
    const tied = pairs.some(other => other !== pair && better(other, pair) === 0
      && !usedInvoices.has(other.placeholder.invoiceId) && !usedNotes.has(other.note.accessKey)
      && (other.placeholder.invoiceId === pair.placeholder.invoiceId || other.note.accessKey === pair.note.accessKey));
    if (tied) { ambiguous.add(pair.placeholder.invoiceId); continue; }
    matches.push({ invoiceId: pair.placeholder.invoiceId, note: pair.note, rule: "amount", nameScore: pair.nameScore, days: pair.days });
    usedInvoices.add(pair.placeholder.invoiceId); usedNotes.add(pair.note.accessKey);
  }
  for (const match of matches) ambiguous.delete(match.invoiceId);
  return { matches, ambiguous: [...ambiguous] };
}

export type StayForDuplicate = { reference: string | null; guestName: string | null; checkIn: string; checkOut: string; amountCents: number };
function brDate(value: string): string | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : null;
}
/**
 * Antes de emitir pelo sistema: a nota da mesma estadia já emitida fora do sistema, no portal nacional (caso da RN06J:
 * NFS-e 277 de 01/12 e 316 de 14/12). Só entram notas vivas, que não são do sistema nem estão ligadas a outra reserva.
 * Vale qualquer uma: o código da reserva escrito na nota; ou check-in e check-out da estadia escritos na nota com o
 * mesmo valor ou o nome do hóspede; ou o mesmo valor com o nome do hóspede, emitida entre 45 dias antes e 60 depois do check-out.
 */
export function findDuplicateExternalNote(notes: readonly ExternalNoteCandidate[], stay: StayForDuplicate): ExternalNoteCandidate | null {
  const guest = nameTokens(stay.guestName);
  const checkIn = brDate(stay.checkIn);
  const checkOut = brDate(stay.checkOut);
  const out = dayNumber(stay.checkOut);
  for (const note of notes) {
    if (note.cancelled) continue;
    if (stay.reference && referenceIn(note.description, stay.reference)) return note;
    const sameAmount = note.amountsCents.includes(stay.amountCents);
    const sameName = Math.max(overlap(guest, nameTokens(note.recipientName)), overlap(guest, nameTokens(note.guestName))) > 0;
    const sameDates = !!checkIn && !!checkOut && note.description.includes(`Check-in: ${checkIn}`) && note.description.includes(`Check-out: ${checkOut}`);
    if (sameDates && (sameAmount || sameName)) return note;
    const issued = issuedDay(note.issuedAt);
    if (sameAmount && sameName && out !== null && issued !== null && issued - out >= -45 && issued - out <= 60) return note;
  }
  return null;
}
