/**
 * Passos da emissão de uma nota a partir da confirmação (a mesma para o painel da reserva e para a seção
 * "Emitir notas"): o que a pessoa viu vai junto no pedido, e a nota só sai se o servidor for emitir exatamente isso.
 * Sem React e sem fetch direto: a rede entra pelo "transport", para a regra poder ser testada.
 *
 * Regra do valor confirmado (nota de hospedagem):
 *   1. "prepare" grava o rascunho com o valor de agora e leva expectedAmountCents (o valor da confirmação);
 *   2. o painel relê a reserva e compara o valor preparado com o valor confirmado. Diferente = para aqui, nada é
 *      enviado, e a confirmação reabre com o valor novo;
 *   3. "authorize" leva de novo expectedAmountCents: se o servidor recalcular outro valor, responde 409
 *      AMOUNT_CHANGED com amountCents, e a confirmação reabre com ele.
 * Nota de consumo: o pedido leva o valor e a identificação do conteúdo da prévia (expectedAmountCents,
 * expectedItemsHash e a versão da conta); conta que mudou = nada enviado e confirmação reaberta.
 */
import type { Recipient } from "@/gestao/lib/integrations/fiscal/invoice";
import {
  UNCERTAIN_MESSAGE, UNREAD_FEEDBACK, accountActionFeedback, amountChangeFromResult, amountChangedMessage, consumptionAccountActions, consumptionCoveredByLodging,
  COVERED_BY_LODGING_MESSAGE, feedbackForState, isOpenNoteState, isTestEnvironment, lodgingActions, lodgingBlocks, newRequestId, normalizeNoteDocument, previewBlocks,
  type ConsumptionAccountPanel, type FiscalPostResult, type LodgingBreakdown, type NoteBlock, type NoteFeedback, type ReservationNotesPanelData,
} from "@/gestao/components/reservations/reservation-notes-model";
import { AWAITING_PAYMENT_STATE, INCLUDED_IN_LODGING_STATE, TEST_NOTE_STATE, noteStateDescription } from "./note-state-display";
import type { TaxIdLookup } from "./note-recipient";
import type { ClientsTransport } from "./note-client";

export type NoteIssueKind = "lodging" | "consumption";

export type IssueTransport = {
  /** Lê as notas da reserva agora. Rejeita quando a leitura falha. */
  load: (reference: string) => Promise<ReservationNotesPanelData>;
  post: (path: string, payload: unknown, fallback: string) => Promise<FiscalPostResult>;
  /** Consulta do CPF ou CNPJ digitado (opcional: sem ela, a pessoa só digita o nome). null = não deu para consultar. */
  lookup?: (digits: string, reference: string | null, signal: AbortSignal) => Promise<TaxIdLookup | null>;
  /** Cadastro de clientes (opcional: sem ele, a confirmação não oferece cliente cadastrado e nada é vinculado). */
  clients?: ClientsTransport;
};

export type IssueResult =
  /** O pedido foi até o fim: a nota ficou emitida, em processamento ou recusada (ver feedback). */
  | { kind: "done"; issued: boolean; feedback: NoteFeedback; data: ReservationNotesPanelData | null }
  /** O valor (ou a conta) mudou depois da confirmação. Nada foi enviado: confirmar de novo com o valor novo. */
  | { kind: "changed"; amountCents: number | null; message: string; data: ReservationNotesPanelData | null }
  /** Não foi emitida. certain=false: sem resposta do servidor, não dá para saber; conferir antes de tentar de novo. */
  | { kind: "failed"; certain: boolean; message: string; data: ReservationNotesPanelData | null };

const ISSUANCE = "/api/fiscal/issuance";
const NFCE_ISSUE = "/api/fiscal/nfce/issue";
const safeLoad = (transport: IssueTransport, reference: string) => transport.load(reference).catch(() => null);

export async function issueLodgingNote(transport: IssueTransport, input: {
  reference: string; recipient: Recipient;
  /** Valor que a pessoa viu na confirmação. */ seenAmountCents: number;
  /** Revisão da nota quando a confirmação foi aberta. */ revision: number;
  /** Switch "Só passaporte" ligado: a nota pode sair sem identificação (sem ele, o servidor recusa). */ foreignGuest?: boolean;
  /** Data de competência escolhida (AAAA-MM-DD); sem ela o servidor usa o check-out. */ competence?: string | null;
}): Promise<IssueResult> {
  const { reference, recipient, seenAmountCents } = input;
  const prepared = await transport.post(ISSUANCE, { action: "prepare", reference, revision: input.revision, recipient, expectedAmountCents: seenAmountCents,
    ...(input.foreignGuest && !recipient.document ? { foreignGuest: true } : {}), ...(input.competence ? { competence: input.competence } : {}) },
    "Não foi possível preparar a nota. Nada foi enviado.");
  if (!prepared.ok) {
    const data = await safeLoad(transport, reference);
    const change = amountChangeFromResult(prepared);
    if (change) {
      const amountCents = change.amountCents ?? data?.lodging.amountCents ?? null;
      return { kind: "changed", amountCents, message: change.message ?? amountChangedMessage(amountCents), data };
    }
    // Sem resposta legível o rascunho pode ou não ter sido gravado, mas preparar nunca envia a nota.
    return { kind: "failed", certain: true, message: prepared.answered ? prepared.message : "Não foi possível preparar a nota. Nada foi enviado.", data };
  }
  // O rascunho foi gravado com o valor de AGORA. Só segue se for o valor que a pessoa confirmou.
  const draft = await safeLoad(transport, reference);
  if (!draft) return { kind: "failed", certain: true, data: null,
    message: "Não foi possível conferir o valor da nota depois de preparar. Nada foi enviado; tente de novo." };
  if (draft.lodging.status !== "draft") return { kind: "failed", certain: true, data: draft,
    message: "A situação desta nota mudou enquanto você confirmava. Nada foi enviado; confira e tente de novo." };
  // Vale tanto o valor recalculado agora quanto o que ficou gravado no rascunho: qualquer um diferente para a emissão.
  const preparedCents = typeof draft.lodging.invoiceAmountCents === "number" && draft.lodging.invoiceAmountCents !== seenAmountCents
    ? draft.lodging.invoiceAmountCents : draft.lodging.amountCents;
  if (preparedCents !== seenAmountCents)
    return { kind: "changed", amountCents: preparedCents, message: amountChangedMessage(preparedCents), data: draft };

  const sent = await transport.post(ISSUANCE, { action: "authorize", reference, revision: draft.lodging.revision, authorized: true, notIssuedElsewhere: true,
    expectedAmountCents: seenAmountCents }, "Não foi possível emitir a nota. Confira a situação antes de tentar de novo.");
  const data = await safeLoad(transport, reference);
  if (!sent.ok) {
    const change = amountChangeFromResult(sent);
    if (change) {
      const amountCents = change.amountCents ?? data?.lodging.amountCents ?? null;
      return { kind: "changed", amountCents, message: change.message ?? amountChangedMessage(amountCents), data };
    }
    return { kind: "failed", certain: sent.answered, message: sent.message, data };
  }
  return { kind: "done", issued: data?.lodging.state === "issued", feedback: data ? feedbackForState("lodging", data.lodging.state) : UNREAD_FEEDBACK, data };
}

/**
 * Quem recebe a nota de consumo: consumerDocument é o CPF (11 números) ou o CNPJ (14) e consumerName, o nome
 * opcional. O CPF vai também em consumerCpf, o campo que a rota sempre leu. Sem documento, a nota sai sem identificação.
 */
export function consumerPayload(document: string | null | undefined, name?: string | null, email?: string | null, phone?: string | null):
  { consumerDocument?: string; consumerCpf?: string; consumerName?: string; consumerEmail?: string; consumerPhone?: string } {
  const digits = typeof document === "string" ? document.replace(/\D/g, "") : "";
  if (digits.length !== 11 && digits.length !== 14) return {};
  const clean = typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  const mail = typeof email === "string" ? email.trim() : "";
  const tel = typeof phone === "string" ? phone.replace(/\D/g, "") : "";
  return { consumerDocument: digits, ...(digits.length === 11 ? { consumerCpf: digits } : {}), ...(clean ? { consumerName: clean } : {}),
    ...(mail ? { consumerEmail: mail } : {}), ...(tel ? { consumerPhone: tel } : {}) };
}

export async function issueConsumptionNote(transport: IssueTransport, input: {
  reference: string; accountId: string; requestId: string;
  /** CPF ou CNPJ de quem recebe (só números); null = sem identificação. */ consumerDocument?: string | null;
  /** Nome na nota (opcional; só vale com documento). */ consumerName?: string | null;
  /** E-mail (sai na nota) e telefone (só guardado) de quem recebe; opcionais. */ consumerEmail?: string | null; consumerPhone?: string | null;
  /** Nome antigo de consumerDocument, quando só existia CPF. */ consumerCpf?: string | null;
  /** O que a pessoa viu na confirmação. */ seen: { amountCents: number; itemsHash: string; accountVersion: number | null };
  /** Forma de pagamento escolhida na confirmação (conta paga sem forma registrada, ou consumo lançado à mão). */ paymentMethod?: string | null;
  /** "manual" = a nota é de um consumo lançado à mão (accountId é a cobrança da reserva). */ source?: "account" | "manual";
  /** Switch "Só passaporte" ligado: a nota pode sair sem identificação (sem ele, o servidor recusa). */ foreignGuest?: boolean;
}): Promise<IssueResult & { /** O servidor respondeu a este pedido (o identificador do pedido não deve ser reaproveitado). */ answered: boolean }> {
  const { reference, accountId, seen } = input;
  const result = await transport.post(NFCE_ISSUE, {
    accountId, requestId: input.requestId, ...consumerPayload(input.consumerDocument ?? input.consumerCpf, input.consumerName, input.consumerEmail, input.consumerPhone),
    ...(input.foreignGuest ? { foreignGuest: true } : {}),
    ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
    ...(input.source === "manual" ? { source: "manual" } : {}),
    // Os dois nomes: a rota lê accountVersion/itemsHash; expectedAmountCents/expectedItemsHash são os da regra do valor confirmado.
    ...(typeof seen.accountVersion === "number" ? { accountVersion: seen.accountVersion } : {}), itemsHash: seen.itemsHash,
    expectedAmountCents: seen.amountCents, expectedItemsHash: seen.itemsHash,
  }, "Não foi possível emitir a nota. Confira a situação antes de tentar de novo.");
  const data = await safeLoad(transport, reference);
  const answered = result.ok || result.answered;
  const change = amountChangeFromResult(result);
  if (change) {
    const fresh = data?.consumption.accounts.find(entry => entry.accountId === accountId)?.preview?.amountCents ?? null;
    const amountCents = change.amountCents ?? fresh;
    return { kind: "changed", answered, amountCents, data,
      message: amountCents !== null && amountCents !== seen.amountCents ? amountChangedMessage(amountCents)
        : change.message ?? "A conta mudou depois da conferência. Nada foi enviado; confira e confirme de novo." };
  }
  if (!result.ok && !result.answered) return { kind: "failed", answered, certain: false, message: result.message, data };
  // Recusa sem nota junto (produto sem vínculo, emissão desligada, sem permissão...): nada foi enviado.
  if (!result.ok && !normalizeNoteDocument(result.body?.document)) return { kind: "failed", answered, certain: true, message: result.message, data };
  const entry = data?.consumption.accounts.find(item => item.accountId === accountId);
  return { kind: "done", answered, issued: result.ok && (entry ? entry.document?.status === "issued" : true), feedback: accountActionFeedback(accountId, data, result), data };
}

/**
 * Nota de consumo com CNPJ que a SEFAZ recusou: a frase da recusa ganha o caminho para a pessoa seguir. A SEFAZ
 * pode não aceitar nota de consumo em nome de empresa (regra fiscal a confirmar com a contabilidade); repetir a
 * mesma nota com o mesmo CNPJ só soma recusas.
 */
export const CNPJ_REJECTED_HINT = "Esta nota levava CNPJ: emita de novo sem CNPJ.";
export function withCnpjRejectionHint<T extends IssueResult>(result: T, accountId: string, consumerDocument: string | null | undefined): T {
  if (result.kind !== "done" || result.issued || result.feedback.tone !== "danger" || (consumerDocument ?? "").replace(/\D/g, "").length !== 14) return result;
  // Só quando a conta ficou mesmo com a nota recusada: pedido negado por outro motivo (conta que já tem nota...) fica como veio.
  const entry = result.data?.consumption.accounts.find(item => item.accountId === accountId);
  if (entry?.state !== "rejected") return result;
  return { ...result, feedback: { tone: "danger", message: `${result.feedback.message.trim()} ${CNPJ_REJECTED_HINT}` } };
}

// ---------------------------------------------------------------------------------------------------------------
// O que a confirmação faz com o resultado
// ---------------------------------------------------------------------------------------------------------------

export type IssueStep =
  /**
   * A confirmação continua (ou reabre) na tela. notice: o valor ou a conta mudou — nada foi enviado e a pessoa
   * confirma de novo; seenAmountCents é o valor novo informado pelo servidor quando ele ainda não aparece na
   * releitura (null = vale o valor relido). error: a nota não saiu, com a frase do motivo.
   */
  | { phase: "confirm"; notice: string | null; error: string | null; seenAmountCents: number | null }
  /** O pedido terminou: mostra o resultado. issued só é true com a nota emitida. */
  | { phase: "result"; feedback: NoteFeedback; issued: boolean };

/** Próximo passo da confirmação depois de um pedido de emissão. */
export function afterIssue(kind: NoteIssueKind, result: IssueResult): IssueStep {
  if (result.kind === "changed") {
    const reread = kind === "lodging" ? result.data?.lodging.amountCents ?? null : null;
    return { phase: "confirm", notice: result.message, error: null,
      seenAmountCents: kind === "lodging" && result.amountCents !== null && result.amountCents !== reread ? result.amountCents : null };
  }
  if (result.kind === "failed" && result.certain) return { phase: "confirm", notice: null, error: result.message, seenAmountCents: null };
  // Sem resposta do servidor não dá para saber se a nota saiu: é um resultado a conferir, nunca um convite a repetir.
  if (result.kind === "failed") return { phase: "result", issued: false, feedback: { tone: "pending", message: result.message || UNCERTAIN_MESSAGE } };
  return { phase: "result", issued: result.issued, feedback: result.feedback };
}

// ---------------------------------------------------------------------------------------------------------------
// Identificador do pedido de emissão de consumo
// ---------------------------------------------------------------------------------------------------------------

/**
 * O mesmo pedido (mesma conta, mesma identificação de quem recebe e mesmo conteúdo) guarda o identificador até o
 * servidor responder: repetir depois de uma falha de rede não emite duas notas. Vale enquanto a aba estiver aberta.
 * "consumer" é quem recebe: o CPF ou CNPJ (com o nome, quando há — ver consumerKey) ou null.
 */
const pendingRequests = new Map<string, string>();
const requestKey = (accountId: string, consumer: string | null, itemsHash: string) => `${accountId}:${consumer ?? ""}:${itemsHash}`;
/** Quem recebe a nota, para o identificador do pedido: mudar o documento, o nome, o e-mail ou o telefone é outro pedido. */
export function consumerKey(document: string | null, name?: string | null, email?: string | null, phone?: string | null): string | null {
  if (!document) return null;
  const clean = name ? name.replace(/\s+/g, " ").trim() : "";
  const contact = [email?.trim() ?? "", phone ?? ""].filter(Boolean).join("|");
  const base = clean ? `${document}|${clean}` : document;
  return contact ? `${base}|${contact}` : base;
}
export function consumptionRequestId(accountId: string, cpf: string | null, itemsHash: string): string {
  const key = requestKey(accountId, cpf, itemsHash);
  const current = pendingRequests.get(key);
  if (current) return current;
  const created = newRequestId();
  pendingRequests.set(key, created);
  return created;
}
export function settleConsumptionRequest(accountId: string, cpf: string | null, itemsHash: string): void {
  pendingRequests.delete(requestKey(accountId, cpf, itemsHash));
}

// ---------------------------------------------------------------------------------------------------------------
// O que a confirmação mostra
// ---------------------------------------------------------------------------------------------------------------

export type LodgingIssuePlan =
  | { ready: true; amountCents: number; revision: number; recipient: Recipient | null; consumptionOutsideCents: number | null;
      /** A nota leva o consumo junto (modelo "total"). */ includesConsumption: boolean;
      /** Nota só de hospedagem que leva algum consumo dentro (lançado à mão, ajustado à mão, conta sem nota de consumo). */ carriesConsumption: boolean;
      /** O que compõe o valor (hospedagem, extras e consumo dentro da nota); null quando a leitura não trouxe. */ breakdown: LodgingBreakdown | null;
      /** Competência salva (ou o padrão, o check-out) e o check-out; null quando a leitura não trouxe. */ competence: string | null; checkOutDate: string | null }
  | { ready: false; message: string; blocks: NoteBlock[] };

const READ_ONLY_MESSAGE = "Seu acesso permite consultar. Emitir a nota exige um administrador.";

/** A nota de hospedagem pode ser emitida agora? Se não, a frase e o que falta. */
export function lodgingIssuePlan(data: ReservationNotesPanelData, checkoutPassed = true): LodgingIssuePlan {
  const { lodging } = data;
  if (!data.canWrite) return { ready: false, message: READ_ONLY_MESSAGE, blocks: [] };
  if (!isOpenNoteState(lodging.state)) {
    const known: Record<string, string> = {
      issued: `Esta reserva já tem nota de hospedagem emitida${lodging.number ? ` (NFS-e ${lodging.number})` : ""}. Nada a emitir.`,
      processing: "A nota de hospedagem já foi enviada e aguarda resposta. Consulte o resultado na página da reserva; não é preciso enviar de novo.",
      unavailable: "Não foi possível consultar a nota de hospedagem agora. Nada foi enviado; tente de novo em instantes.",
    };
    return { ready: false, message: known[lodging.state] ?? `${noteStateDescription("lodging", lodging.state)}.`, blocks: lodging.blocks };
  }
  const blocks = lodgingBlocks(lodging, checkoutPassed);
  if (blocks.length) return { ready: false, message: "A nota de hospedagem ainda não pode ser emitida.", blocks };
  if (!lodgingActions(lodging, true, false).issue || typeof lodging.amountCents !== "number")
    return { ready: false, message: "Não foi possível calcular o valor desta nota agora. Nada foi enviado; atualize e tente de novo.", blocks: [] };
  // A nota que vai sair AGORA nunca leva consumo: é só diárias + extras, mesmo que exista um rascunho ou uma nota
  // recusada gravada no modelo antigo. Os dois campos continuam no plano só para a tela que já os lê.
  return { ready: true, amountCents: lodging.amountCents, revision: lodging.revision, recipient: lodging.recipient,
    consumptionOutsideCents: lodging.consumptionOutsideCents ?? null, includesConsumption: false,
    carriesConsumption: false, breakdown: lodging.breakdown ?? null, competence: lodging.competence ?? null, checkOutDate: lodging.checkOutDate ?? null };
}

export type ConsumptionIssuePlan =
  | { ready: true; account: ConsumptionAccountPanel; amountCents: number; itemsHash: string; accountVersion: number | null; test: boolean;
      /** Formas de pagamento a escolher (conta paga sem forma registrada, ou consumo lançado à mão); vazio = não pede. */
      paymentOptions: { method: string; label: string }[];
      /** Outras contas da reserva que também podem receber nota. */ others: ConsumptionAccountPanel[] }
  | { ready: false; message: string; blocks: NoteBlock[]; /** Contas entre as quais escolher, quando há mais de uma. */ choices: ConsumptionAccountPanel[] };

/** Contas da reserva que podem receber nota de consumo agora. */
export function issuableAccounts(data: ReservationNotesPanelData): ConsumptionAccountPanel[] {
  const covered = consumptionCoveredByLodging(data.lodging, data.consumption.environment);
  return data.consumption.accounts.filter(entry => consumptionAccountActions(entry, data.canWrite, covered).issue);
}

/** A nota de consumo da conta pode ser emitida agora? Sem accountId, vale a única conta que pode; havendo várias, pede a escolha. */
export function consumptionIssuePlan(data: ReservationNotesPanelData, accountId?: string | null): ConsumptionIssuePlan {
  const none = (message: string, blocks: NoteBlock[] = []): ConsumptionIssuePlan => ({ ready: false, message, blocks, choices: [] });
  if (!data.canWrite) return none(READ_ONLY_MESSAGE);
  const { consumption } = data;
  const test = isTestEnvironment(consumption.environment);
  const candidates = issuableAccounts(data);
  const wanted = accountId ? accountId.toLowerCase() : null;
  const account = wanted ? consumption.accounts.find(entry => entry.accountId === wanted) ?? null : candidates.length === 1 ? candidates[0] : null;
  if (!account) {
    if (wanted) return none("Esta conta de consumo não foi encontrada na reserva. Atualize a página e tente de novo.");
    if (candidates.length > 1) return { ready: false, message: "Esta reserva tem mais de uma conta de consumo. Escolha a conta da nota.", blocks: [], choices: candidates };
    if (consumptionCoveredByLodging(data.lodging, consumption.environment)) return none(COVERED_BY_LODGING_MESSAGE);
    if (consumption.state === "unavailable") return none("Não foi possível consultar o consumo desta reserva agora. Nada foi enviado; tente de novo em instantes.");
    const waiting = consumption.accounts.find(entry => isOpenNoteState(entry.state));
    if (waiting) return none("A nota de consumo ainda não pode ser emitida.", [...consumption.blocks, ...previewBlocks(waiting.preview)]);
    const known: Record<string, string> = {
      issued: "O consumo desta reserva já tem nota emitida. Nada a emitir.",
      processing: "A nota de consumo já foi enviada e aguarda resposta. Consulte o resultado na página da reserva; não é preciso enviar de novo.",
      not_applicable: "Esta reserva não tem consumo de bar ou frigobar para nota.",
      [AWAITING_PAYMENT_STATE]: "A conta de consumo ainda não foi paga. A nota só pode ser emitida depois do pagamento.",
      [INCLUDED_IN_LODGING_STATE]: "Incluído na hospedagem (nota antiga): o consumo desta reserva já saiu na nota de hospedagem. Não há nota de consumo a emitir.",
      [TEST_NOTE_STATE]: "O consumo desta reserva já tem uma nota de teste. Nada a emitir neste ambiente.",
    };
    return none(known[consumption.state] ?? `${noteStateDescription("consumption", consumption.state)}.`, consumption.blocks);
  }
  const covered = consumptionCoveredByLodging(data.lodging, consumption.environment);
  if (covered) return none(COVERED_BY_LODGING_MESSAGE);
  const preview = account.preview;
  if (!consumptionAccountActions(account, true, false).issue || !preview || !preview.itemsHash) {
    const blocks = [...consumption.blocks, ...previewBlocks(preview)];
    const message = !isOpenNoteState(account.state) ? `${noteStateDescription("consumption", account.state)}.`
      : !preview ? account.previewError ?? "Não foi possível montar a prévia desta conta agora. Nada foi enviado."
      : "A nota de consumo desta conta ainda não pode ser emitida.";
    return none(message, blocks);
  }
  return { ready: true, account, amountCents: preview.amountCents, itemsHash: preview.itemsHash, accountVersion: preview.accountVersion, test,
    paymentOptions: preview.paymentOptions ?? [], others: candidates.filter(entry => entry.accountId !== account.accountId) };
}
