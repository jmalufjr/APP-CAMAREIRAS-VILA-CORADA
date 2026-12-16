import type { InvoiceSummary } from "@/gestao/lib/integrations/fiscal/invoice";
import type { InvoiceArchiveEntry } from "@/gestao/lib/integrations/fiscal/invoice-archive";
import {
  lodgingNoteState, nfceRejectionCheckPending, type NfceDocumentSummary, type NfceEnvironment, type NoteState,
} from "@/gestao/lib/integrations/fiscal/notes-contract";
import { NOTE_PAYMENT_LABELS, type NotePayment, type NotePaymentState } from "@/gestao/lib/finance/note-payment-state";
import { dayKey, daysAgoKey, isMonthKey, normalizeText } from "../fiscal-format";
import { noteStateLabel, type FiscalNoteState } from "../fiscal-note-state";

/**
 * Tabela única de "Notas emitidas": junta as notas de hospedagem (NFS-e) e as de consumo (NFC-e) numa lista só,
 * com os mesmos campos. Só funções puras; quem busca os dados é a página.
 * Nota de consumo emitida em ambiente de teste não tem valor fiscal: fica numa aba própria ("Notas de teste"),
 * nunca aparece como "Emitida" e nunca entra nos totais.
 */
export type IssuedNoteKind = "nfse" | "nfce";
export const ISSUED_KIND_LABELS: Record<IssuedNoteKind, string> = { nfse: "Hospedagem", nfce: "Consumo" };
export const ISSUED_KIND_CODES: Record<IssuedNoteKind, string> = { nfse: "NFS-e", nfce: "NFC-e" };

export type IssuedNoteRow = {
  key: string;
  kind: IssuedNoteKind;
  /** id de reservation_invoices (NFS-e) ou de nfce_documents (NFC-e). */
  id: string;
  number: string | null;
  series: number | null;
  /** Data e hora do registro mostrado (emissão, cancelamento ou última tentativa). */
  date: string;
  reservationReference: string | null;
  reservationExternalId: string | null;
  amountCents: number;
  /** Situação real do documento na SEFAZ ou no portal. Para nota de teste, a tela mostra "Teste" (ver issuedRowView). */
  state: NoteState;
  /** Motivo curto da recusa ou do cancelamento, quando houver. */
  detail: string | null;
  /** false para nota antiga da mesma reserva, já substituída por outra. */
  current: boolean;
  accessKey: string | null;
  /** Nota de consumo emitida no ambiente de teste, sem valor fiscal. */
  test: boolean;
  /** Nota de consumo: o cliente foi identificado na nota (por CPF ou por CNPJ). null na nota de hospedagem. */
  consumerIdentified: boolean | null;
  /**
   * Nota de consumo recusada depois de enviada, cujo número ainda está preso: vale conferir a recusa na SEFAZ,
   * para o número voltar a ficar livre. false nas demais.
   */
  checkPending: boolean;
  /** Registro do arquivo que guarda esta nota de hospedagem (para ler a quem ela foi emitida). null nas demais. */
  archiveEventId: number | null;
  /** Nota de consumo: a conta (ou a cobrança lançada à mão) que ela cobre. */
  accountId?: string | null;
  /** Nota de hospedagem antiga que saiu levando o consumo dentro. */
  includesConsumption?: boolean;
  /** O dinheiro desta nota já entrou e já está conciliado? null = não se aplica (ver hasPayment); ausente = não deu para ler. */
  payment?: NotePayment | null;
  /** Hóspede da reserva e pessoa ou empresa para quem a nota saiu; a página preenche antes de buscar e de mostrar. */
  guestName?: string | null;
  recipientName?: string | null;
};

/** Notas de hospedagem: uma linha por nota emitida ou cancelada, mais as que estão recusadas ou sem resposta. */
export function lodgingRows(
  entries: readonly InvoiceArchiveEntry[],
  invoices: readonly InvoiceSummary[],
  references: ReadonlyMap<string, string>,
): IssuedNoteRow[] {
  const byId = new Map(invoices.map(invoice => [invoice.id, invoice]));
  const externalId = (invoiceId: string) => byId.get(invoiceId)?.reservation_external_id ?? null;
  const reference = (id: string | null) => id ? references.get(id) ?? null : null;
  const archived: IssuedNoteRow[] = entries.map(entry => ({
    key: `nfse:${entry.invoice_id}:${entry.dps_number}`, kind: "nfse", id: entry.invoice_id, number: entry.number, series: null,
    date: entry.created_at, reservationReference: reference(externalId(entry.invoice_id)), reservationExternalId: externalId(entry.invoice_id),
    amountCents: Number(entry.amount_cents), state: entry.status, detail: null, current: entry.current, accessKey: null,
    test: false, consumerIdentified: null, checkPending: false, archiveEventId: entry.id, includesConsumption: byId.get(entry.invoice_id)?.scope === "total",
  }));
  const open: IssuedNoteRow[] = invoices
    .filter(invoice => invoice.status === "rejected" || invoice.status === "submitting" || invoice.status === "unknown")
    .map(invoice => ({
      key: `nfse:${invoice.id}:aberta`, kind: "nfse", id: invoice.id, number: null, series: null, date: invoice.updated_at,
      reservationReference: reference(invoice.reservation_external_id), reservationExternalId: invoice.reservation_external_id,
      amountCents: Number(invoice.amount_cents), state: lodgingNoteState(invoice.status), detail: null, current: true, accessKey: null,
      test: false, consumerIdentified: null, checkPending: false, archiveEventId: null,
    }));
  return [...archived, ...open];
}

/**
 * Situação REAL de uma nota de consumo na SEFAZ, a partir do que está gravado (document.status). O documento lido do
 * banco traz state "test" para nota de teste emitida; aqui a linha precisa da situação de verdade (emitida,
 * cancelada...) para oferecer PDF, XML, consulta e cancelamento. Quem mostra "Teste" é o campo test (issuedRowView).
 */
export function nfceRowState(document: Pick<NfceDocumentSummary, "status">): NoteState {
  return document.status === "submitting" || document.status === "unknown" ? "processing" : document.status;
}

/** Notas de consumo: uma linha por tentativa de emissão guardada. O ambiente gravado no documento decide se é teste. */
export function consumptionRows(documents: readonly NfceDocumentSummary[]): IssuedNoteRow[] {
  return documents.map(document => ({
    key: `nfce:${document.id}`, kind: "nfce", id: document.id, number: String(document.number), series: document.series,
    date: document.cancelledAt ?? document.issuedAt ?? document.createdAt, reservationReference: document.reservationReference || null,
    reservationExternalId: document.reservationExternalId || null,
    amountCents: document.amountCents, state: nfceRowState(document),
    detail: document.status === "rejected" ? document.rejectionMessage : document.status === "cancelled" ? document.cancellationReason : null,
    current: true, accessKey: document.accessKey,
    // Fechado por padrão: só é nota de verdade o que está gravado como produção.
    test: document.environment !== "production", consumerIdentified: document.consumerIdentified,
    // Recusa por causa do próprio número não tem o que liberar: aí não se oferece a conferência.
    checkPending: nfceRejectionCheckPending(document),
    archiveEventId: null, accountId: document.accountId,
  }));
}

/** Só a nota valendo tem pagamento a mostrar: cancelada, substituída, recusada, sem resposta e de teste não. */
export function hasPayment(row: Pick<IssuedNoteRow, "state" | "current" | "test" | "reservationExternalId">): boolean {
  return row.state === "issued" && row.current && !row.test && !!row.reservationExternalId;
}

/**
 * O que a linha de uma nota de consumo oferece além de ver e baixar o arquivo.
 *  - query: perguntar à SEFAZ como a nota está (nunca envia nem reenvia). "answer" = nota enviada sem resposta;
 *    "rejection" = nota recusada com o número ainda preso; "confirm" = nota emitida (serve para tirar a dúvida
 *    quando um cancelamento ficou sem resposta).
 *  - cancel: "allowed" só quando a emissão está ligada no MESMO ambiente em que a nota foi emitida. Em outro
 *    ambiente ("other_environment") ou com a emissão desligada ("off") não há botão, e a linha diz o motivo.
 * Fechado por padrão: sem saber o ambiente ligado, não se oferece cancelamento.
 */
export type NfceRowActions = { query: "answer" | "rejection" | "confirm" | null; cancel: "allowed" | "other_environment" | "off" | null };
export function nfceRowActions(
  row: Pick<IssuedNoteRow, "state" | "test" | "checkPending">,
  issuing: { enabled: boolean; environment: NfceEnvironment | null },
): NfceRowActions {
  const on = issuing.enabled && issuing.environment !== null;
  const sameEnvironment = on && (issuing.environment === "production") === !row.test;
  return {
    query: row.state === "processing" ? "answer" : row.state === "rejected" && row.checkPending ? "rejection"
      : row.state === "issued" && on ? "confirm" : null,
    cancel: row.state !== "issued" ? null : !on ? "off" : sameEnvironment ? "allowed" : "other_environment",
  };
}

/** Frase da linha quando a nota está emitida mas não pode ser cancelada agora. null = pode, ou não se aplica. */
export function cancelBlockedText(cancel: NfceRowActions["cancel"], test: boolean): string | null {
  if (cancel === "off") return "Cancelamento indisponível: a emissão de notas de consumo está desligada.";
  if (cancel === "other_environment") return test
    ? "Cancelamento indisponível: esta nota é de teste e o sistema está emitindo de verdade."
    : "Cancelamento indisponível: o sistema está em ambiente de teste e esta nota tem valor fiscal.";
  return null;
}

/**
 * O que a linha mostra na coluna "Situação". Nota de teste aparece sempre como "Teste" (nunca verde, nunca
 * "Emitida"); a situação dela na SEFAZ vai escrita por extenso ao lado.
 */
export function issuedRowView(row: Pick<IssuedNoteRow, "state" | "test" | "detail">): { state: FiscalNoteState; detail: string | null } {
  if (!row.test) return { state: row.state, detail: row.detail };
  const situation = row.state === "issued" ? "Autorizada no ambiente de teste, sem valor fiscal"
    : row.state === "cancelled" ? "Cancelada no ambiente de teste"
    : row.state === "rejected" ? "Não foi aceita no ambiente de teste"
    : row.state === "processing" ? "Enviada ao ambiente de teste, aguardando resposta"
    : "Nota de teste, sem valor fiscal";
  return { state: "test", detail: row.detail ? `${situation} · ${row.detail}` : situation };
}

/**
 * Nome do hóspede de uma reserva: o primeiro que aparecer, na ordem das fontes dadas (o retrato da Stays que a área
 * já guarda, os nomes gravados nas cobranças, os que outra tela já buscou na Stays). Nome em branco não conta.
 * null = nenhuma fonte tem o nome; a tela então diz "Hóspede não informado".
 */
export function guestNameFrom(externalId: string | null, sources: readonly ReadonlyMap<string, string>[]): string | null {
  if (!externalId) return null;
  for (const source of sources) {
    const name = source.get(externalId)?.replace(/\s+/g, " ").trim();
    if (name) return name;
  }
  return null;
}

/** Para quem a nota saiu, em palavras. Nunca mostra CPF nem CNPJ: só o nome ou se houve identificação. */
export function recipientText(row: Pick<IssuedNoteRow, "kind" | "consumerIdentified" | "recipientName" | "archiveEventId">): string {
  // A nota de consumo aceita CPF ou CNPJ: a lista não sabe qual (nem o número), então diz só que houve identificação.
  if (row.kind === "nfce") return row.consumerIdentified ? "Cliente identificado na nota" : "Consumidor sem identificação";
  if (row.archiveEventId === null) return "—";
  return row.recipientName === undefined ? "Nome indisponível agora" : row.recipientName ?? "Sem identificação de quem recebe";
}

export type IssuedStateFilter = "" | "emitida" | "cancelada" | "rejeitada" | "processando";
const STATE_FILTER_KEYS: ReadonlyArray<{ key: Exclude<IssuedStateFilter, "">; state: NoteState }> = [
  { key: "emitida", state: "issued" }, { key: "cancelada", state: "cancelled" },
  { key: "rejeitada", state: "rejected" }, { key: "processando", state: "processing" },
];
/** As opções do filtro usam o mesmo nome que o selo da linha mostra: quem filtra por um nome vê esse nome. */
export const ISSUED_STATE_FILTERS: ReadonlyArray<{ key: IssuedStateFilter; label: string; state: NoteState | null }> = [
  { key: "", label: "Todas as situações", state: null },
  ...STATE_FILTER_KEYS.map(item => ({ key: item.key, label: noteStateLabel(item.state), state: item.state })),
];
/** Filtro de pagamento: cada opção tem o mesmo nome do selo da linha. */
export type IssuedPaymentFilter = "" | "conciliado" | "parte" | "a-conciliar" | "sem-recebimento";
export const ISSUED_PAYMENT_FILTERS: ReadonlyArray<{ key: IssuedPaymentFilter; label: string; state: NotePaymentState | null }> = [
  { key: "", label: "Todos os pagamentos", state: null },
  ...([["conciliado", "reconciled"], ["parte", "partial"], ["a-conciliar", "pending"], ["sem-recebimento", "none"]] as const)
    .map(([key, state]) => ({ key, state, label: NOTE_PAYMENT_LABELS[state] })),
];
export type IssuedFilters = {
  kind: IssuedNoteKind | ""; state: IssuedStateFilter; payment?: IssuedPaymentFilter; search: string; from: string | null; to: string | null;
  /** true = aba "Notas de teste" (só notas de consumo do ambiente de teste); false = notas de verdade. */
  test: boolean;
};

/**
 * Período pedido na URL: "" = últimos 90 dias, "AAAA-MM" = um mês, "tudo" = sem limite.
 * Devolve dias de calendário no horário da pousada (to inclusivo).
 */
export function issuedPeriod(value: string | undefined, now: Date = new Date()): { key: string; from: string | null; to: string | null } {
  if (value === "tudo") return { key: "tudo", from: null, to: null };
  if (isMonthKey(value)) {
    const [year, month] = value.split("-").map(Number);
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return { key: value, from: `${value}-01`, to: `${value}-${String(last).padStart(2, "0")}` };
  }
  return { key: "", from: daysAgoKey(90, now), to: null };
}

export function parseIssuedFilters(params: { tipo?: string; estado?: string; pagamento?: string; q?: string; ambiente?: string }, period: { from: string | null; to: string | null }): IssuedFilters {
  const test = params.ambiente === "teste";
  return {
    // Só existe nota de teste de consumo: a aba de teste ignora o filtro de tipo.
    kind: test ? "nfce" : params.tipo === "nfse" || params.tipo === "nfce" ? params.tipo : "",
    state: ISSUED_STATE_FILTERS.some(item => item.key === params.estado) ? params.estado as IssuedStateFilter : "",
    payment: !test && ISSUED_PAYMENT_FILTERS.some(item => item.key === params.pagamento) ? params.pagamento as IssuedPaymentFilter : "",
    search: normalizeText(params.q),
    from: period.from,
    to: period.to,
    test,
  };
}

/**
 * Abas da lista: as três primeiras são notas de verdade (todas, só hospedagem, só consumo); a última é a das notas
 * de teste, que nunca se misturam com as outras.
 */
export type IssuedTab = "todas" | IssuedNoteKind | "teste";
export const ISSUED_TABS: ReadonlyArray<{ key: IssuedTab; label: string }> = [
  { key: "todas", label: "Todas" }, { key: "nfse", label: ISSUED_KIND_LABELS.nfse }, { key: "nfce", label: ISSUED_KIND_LABELS.nfce },
  { key: "teste", label: "Notas de teste" },
];

export function issuedTab(filters: Pick<IssuedFilters, "test" | "kind">): IssuedTab {
  return filters.test ? "teste" : filters.kind || "todas";
}

/**
 * Parte do endereço depois de "?" para uma aba. Trocar de aba leva junto a situação, a busca e o período escolhidos
 * (a página volta para a primeira); a paginação passa a página em "page".
 */
export function issuedQuery(tab: IssuedTab, keep: { state?: string; payment?: string; q?: string; period?: string; page?: number } = {}): string {
  return new URLSearchParams({
    ...(tab === "teste" ? { ambiente: "teste" } : tab !== "todas" ? { tipo: tab } : {}),
    ...(keep.state ? { estado: keep.state } : {}), ...(keep.payment && tab !== "teste" ? { pagamento: keep.payment } : {}), ...(keep.q ? { q: keep.q } : {}), ...(keep.period ? { periodo: keep.period } : {}),
    ...(keep.page && keep.page > 1 ? { pagina: String(keep.page) } : {}),
  }).toString();
}

/** Contadores das abas: quantas linhas de uma seleção (período, situação e busca já aplicados) há em cada tipo. */
export function issuedTabCounts(rows: readonly IssuedNoteRow[]): { todas: number; nfse: number; nfce: number } {
  const nfse = rows.filter(row => row.kind === "nfse").length;
  return { todas: rows.length, nfse, nfce: rows.length - nfse };
}

/** true quando a busca tem letras: aí ela também procura no nome do hóspede e de quem recebeu a nota. */
export function searchesNames(search: string): boolean {
  return /[a-z]/.test(search);
}

export function filterIssuedNotes(rows: readonly IssuedNoteRow[], filters: IssuedFilters): IssuedNoteRow[] {
  const state = ISSUED_STATE_FILTERS.find(item => item.key === filters.state)?.state ?? null;
  const payment = ISSUED_PAYMENT_FILTERS.find(item => item.key === filters.payment)?.state ?? null;
  const digits = filters.search.replace(/\D/g, "");
  return rows.filter(row => {
    if (row.test !== filters.test) return false;
    if (filters.kind && row.kind !== filters.kind) return false;
    if (state && row.state !== state) return false;
    if (payment && row.payment?.state !== payment) return false;
    const day = dayKey(row.date);
    if (filters.from && day < filters.from) return false;
    if (filters.to && day > filters.to) return false;
    if (!filters.search) return true;
    return normalizeText(`${row.reservationReference ?? ""} ${row.guestName ?? ""} ${row.recipientName ?? ""}`).includes(filters.search)
      || (digits.length > 0 && ((row.number ?? "").includes(digits) || (digits.length >= 4 && (row.accessKey ?? "").includes(digits))));
  }).sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
}

export type IssuedTotals = Record<IssuedNoteKind, { issued: number; issuedCents: number; cancelled: number; attention: number }>
  & { /** Notas de teste na seleção: contadas à parte, fora de qualquer total. */ test: number };

/** Totais por tipo: emitidas válidas (quantidade e valor), canceladas e as que pedem atenção. Teste nunca soma. */
export function issuedTotals(rows: readonly IssuedNoteRow[]): IssuedTotals {
  const totals: IssuedTotals = {
    nfse: { issued: 0, issuedCents: 0, cancelled: 0, attention: 0 },
    nfce: { issued: 0, issuedCents: 0, cancelled: 0, attention: 0 },
    test: 0,
  };
  for (const row of rows) {
    if (row.test) { totals.test += 1; continue; }
    const bucket = totals[row.kind];
    if (row.state === "issued") { bucket.issued += 1; bucket.issuedCents += row.amountCents; }
    else if (row.state === "cancelled") bucket.cancelled += 1;
    else if (row.state === "rejected" || row.state === "processing") bucket.attention += 1;
  }
  return totals;
}
