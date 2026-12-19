import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  snapshot: null as unknown,
  storedCharges: { state: "connected", charges: [] as Record<string, unknown>[] },
  charges: { state: "connected", charges: [] as Record<string, unknown>[] },
  bills: { state: "ready", accountIds: [] as string[] } as Record<string, unknown>,
  editor: null as Record<string, unknown> | null,
  editorError: "SOURCE_UNAVAILABLE",
  /** Valor que a recusa INVOICE_NO_AMOUNT traz (InvoiceNoAmountError); undefined = recusa sem valor. */
  editorAmountCents: undefined as number | undefined,
  /** Cortesia 100% ativa: null = sem marcação; undefined = leitura falhou. */
  waiver: null as Record<string, unknown> | null | undefined,
  invoices: { available: true, invoices: new Map<string, Record<string, unknown>>() },
  lodgingEnabled: true,
  documents: { available: true, documents: [] as Record<string, unknown>[] },
  previews: new Map<string, Record<string, unknown> | Error>(),
  previewCalls: [] as string[],
  documentFilters: [] as { environment?: string }[],
  consumers: new Map<string, Record<string, unknown>>(),
  consumersError: null as Error | null,
  consumerCalls: [] as string[][],
}));

vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: async () => state.snapshot }));
vi.mock("@/gestao/lib/finance/receipt-distributions.server", () => ({
  listExistingStayChargesByReference: async () => state.storedCharges, listStayCharges: async () => state.charges }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-raw-lines.server", () => ({ listConsumptionBillIdsForReservation: async () => state.bills }));
vi.mock("./invoice.server", () => ({
  getInvoiceEditor: async () => {
    if (!state.editor) throw Object.assign(new Error(state.editorError), state.editorAmountCents === undefined ? {} : { amountCents: state.editorAmountCents });
    return state.editor;
  },
  issuanceConfigured: () => state.lodgingEnabled, listInvoices: async () => state.invoices }));
vi.mock("./lodging-waiver.server", () => ({ getLodgingWaiver: async () => state.waiver }));
// O que o painel manda junto para a prévia de cada conta (conta do aplicativo ou consumo lançado à mão; valor de hoje da nota só de hospedagem).
const seen = vi.hoisted(() => ({ options: [] as unknown[] }));
vi.mock("./nfce-issuance.server", () => ({
  previewNfce: async (accountId: string, options?: unknown) => { state.previewCalls.push(accountId); seen.options.push(options); const preview = state.previews.get(accountId); if (!preview || preview instanceof Error) throw preview ?? new Error("missing"); return preview; },
  nfceIssuanceReadiness: () => ({ enabled: true, environment: "production", ready: true, problems: [] }) }));
vi.mock("./notes-read.server", () => ({
  nfceReadEnvironment: () => process.env.FISCAL_NFCE_ENVIRONMENT === "homologation" ? "homologation" : "production",
  listNfceDocuments: async (filter: { environment?: string }) => { state.documentFilters.push(filter); return state.documents; },
  // Cliente das notas (documento mascarado e nome): a leitura de verdade é testada em notes-read.server.test.ts.
  listNfceConsumers: async (ids: string[]) => { state.consumerCalls.push([...ids]); if (state.consumersError) throw state.consumersError; return state.consumers; } }));

import { NfceError } from "./nfce-errors";
import { ReservationNotesError, accountBlocks, earlierCancelledNotes, getReservationNotesPanel, reservationNotesErrorMessage } from "./nfce-reservation-notes.server";

const PAID = "11111111-1111-4111-8111-111111111111";
const OPEN = "22222222-2222-4222-8222-222222222222";
const OLD = "33333333-3333-4333-8333-333333333333";
const preview = (accountId: string, extra: Record<string, unknown> = {}) => ({ accountId, suiteLabel: "Suíte 07", items: [{ lineNumber: 1, blocks: [] }],
  accountStatus: "paid", serviceFeeCents: 600, serviceFeeMode: "excluded", amountCents: 7000, blocks: [], canIssue: true, existing: null,
  payment: { method: "pix", label: "PIX", tPag: "20" }, paidAt: "2026-11-20T15:00:00Z", ...extra });
const document = (accountId: string, status: string, extra: Record<string, unknown> = {}) => ({ id: `d-${accountId}-${status}`, accountId, status, number: 5, environment: "production",
  createdAt: "2026-11-20T12:00:00Z", numberReleased: false, transmissionStartedAt: "2026-11-20T12:00:01Z", ...extra });
const charge = (accountId: string, extra: Record<string, unknown> = {}) => ({ id: `c-${accountId}`, kind: "consumption", source: "consumption_api", status: "active",
  sourceKey: `consumption-account:${accountId}`, reservationExternalId: "stays-synthetic", amountCents: 7600, sourceAmountCents: 7600, localItems: null, ...extra });
const editor = (invoice: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
  current: { reservation: { externalId: "stays-synthetic", checkOutDate: "2026-11-01", checkOutTime: "12:00" }, amountCents: 110000, importedConsumptionCents: 7600, scope: "lodging_only" },
  invoice, recipient: { document: "", name: "", email: "" }, changed: false, history: [], description: "Hospedagem sintética", expectedCents: 110000,
  oldLodgingNote: { kind: "none" }, ...extra });

beforeEach(() => {
  state.snapshot = { state: "connected", complete: true, reservations: [{ reference: "QA01", externalId: "stays-synthetic" }] };
  state.storedCharges = { state: "connected", charges: [] };
  state.charges = { state: "connected", charges: [charge(PAID)] };
  state.bills = { state: "ready", accountIds: [PAID, OPEN] };
  state.editor = editor(null);
  state.invoices = { available: true, invoices: new Map() };
  state.lodgingEnabled = true;
  state.documents = { available: true, documents: [] };
  state.previews = new Map<string, Record<string, unknown> | Error>([[PAID, preview(PAID)],
    [OPEN, preview(OPEN, { accountStatus: "open", canIssue: false, blocks: [{ code: "ACCOUNT_NOT_PAID", message: "A conta ainda está aberta. A nota só sai depois do pagamento." }] })]]);
  state.previewCalls = []; state.documentFilters = []; state.editorError = "SOURCE_UNAVAILABLE";
  state.editorAmountCents = undefined; state.waiver = null;
  state.consumers = new Map(); state.consumersError = null; state.consumerCalls = [];
  vi.stubEnv("FISCAL_NFCE_START_DATE", "");
  // Nota de consumo ligada em produção: é a situação em que o consumo do aplicativo sai em nota de consumo.
  vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "true");
  vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
});
afterEach(() => vi.unstubAllEnvs());

describe("reservation notes panel (lodging note + each consumption account)", () => {
  it("conta só com taxa de rolha (serviço): não se aplica, com a frase e a taxa de serviço que a inclui", async () => {
    state.bills = { state: "ready", accountIds: [PAID] };
    state.previews = new Map<string, Record<string, unknown> | Error>([[PAID, preview(PAID, { items: [], amountCents: 0, serviceFeeCents: 2750, serviceChargeCents: 2500,
      canIssue: false, blocks: [{ code: "ACCOUNT_EMPTY", message: "Esta conta só tem taxa de rolha (serviço); não há mercadoria para nota de consumo." }] })]]);
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts.map(account => [account.state, account.routeMessage, account.actions.issue, account.serviceFeeNote])).toEqual([
      ["not_applicable", "Esta conta só tem taxa de rolha (serviço); não há mercadoria para nota de consumo.", false,
        "Taxa de serviço (fora da nota): R$ 27,50 (inclui taxa de rolha R$ 25,00)"]]);
    expect(panel.consumption.state).not.toBe("pending");
  });

  it("shows both notes pending with the amounts, the fee kept out of the note and what each account can do", async () => {
    const panel = await getReservationNotesPanel("QA01");
    expect(panel).toMatchObject({ reference: "QA01", reservationExternalId: "stays-synthetic" });
    expect(panel.lodging).toMatchObject({ available: true, state: "pending", stateLabel: "Pendente", invoice: null, amountCents: 110000,
      consumptionOutsideCents: 7600, recipient: null, blocks: [], manageHref: "/gestao/fiscal/emissao?reserva=QA01", pdfHref: null, xmlHref: null,
      description: "Hospedagem sintética", eligible: true, configured: true, amountMismatch: false, currentAmountCents: null });
    expect(panel.consumption).toMatchObject({ available: true, environment: "production", testMode: false, nfceProduction: true, issuanceReady: true,
      state: "pending", stateLabel: "Pendente", hasTestNote: false, truncated: false });
    expect(panel.consumption.accounts.map(account => [account.accountId, account.state, account.stateLabel, account.actions.issue, account.serviceFeeNote])).toEqual([
      [PAID, "pending", "Pendente", true, "Taxa de serviço (fora da nota): R$ 6,00"],
      // conta ainda aberta: aparece, com o motivo, mas sem botão de emitir; nunca "Pendente" nem "Não se aplica"
      [OPEN, "awaiting_payment", "Aguardando pagamento da conta", false, "Taxa de serviço (fora da nota): R$ 6,00"],
    ]);
    expect(panel.consumption.accounts[0]).toMatchObject({ source: "account", title: null, route: "consumption_note", routeReason: "ready", routeMessage: null, routeHref: null, routeWarning: null, paymentChoiceRequired: false, hasTestNote: false });
    // as notas são lidas em todos os ambientes: só as de produção definem o estado
    // e também pela CONTA das cobranças: conta movida de reserva continua com a nota dela
    expect(state.documentFilters).toEqual([{ environment: "all", reservationExternalId: "stays-synthetic", pageSize: 200 },
      { environment: "all", accountIds: [PAID], pageSize: 200 }]);
    expect(accountBlocks(panel.consumption.accounts[1].preview!)).toEqual([{ code: "ACCOUNT_NOT_PAID", message: "A conta ainda está aberta. A nota só sai depois do pagamento." }]);
    expect(panel.consumption.accounts[0]).toMatchObject({ document: null, history: [], pdfHref: null, xmlHref: null, previewError: null,
      actions: { issue: true, query: false, cancel: false, download: false } });
  });

  it("reflects issued, uncertain and rejected consumption notes with the right actions and files", async () => {
    const issued = document(PAID, "issued");
    state.documents = { available: true, documents: [issued, document(OPEN, "unknown"), document(OLD, "rejected", { transmissionStartedAt: null })] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, existing: issued, blocks: [{ code: "ALREADY_ISSUED", message: "Esta conta já tem a nota de consumo nº 5 emitida." }] }));
    state.previews.set(OLD, new NfceError("SOURCE_UNAVAILABLE"));
    const panel = await getReservationNotesPanel("QA01");
    const [paid, open, old] = panel.consumption.accounts;
    expect(paid).toMatchObject({ state: "issued", stateLabel: "Emitida", document: { status: "issued" }, pdfHref: `/gestao/api/fiscal/nfce/d-${PAID}-issued/pdf`,
      xmlHref: `/gestao/api/fiscal/nfce/d-${PAID}-issued/xml`, actions: { issue: false, query: true, cancel: true, download: true } });
    expect(open).toMatchObject({ state: "processing", actions: { issue: false, query: true, cancel: false, download: false }, pdfHref: null });
    // conta que só a gestão conhece e que não pôde ser lida agora: continua na lista, com a explicação
    expect(old).toMatchObject({ accountId: OLD, state: "unavailable", preview: null, previewError: { code: "SOURCE_UNAVAILABLE" }, document: { status: "rejected" },
      actions: { issue: false, query: false, cancel: false, download: false } });
    // o que mais pede atenção vence: uma nota aguardando resposta
    expect(panel.consumption.state).toBe("processing");
  });

  it("offers the query for a rejected note whose number is still held", async () => {
    state.documents = { available: true, documents: [document(PAID, "rejected")] };
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "rejected", actions: { issue: true, query: true } });
    state.documents = { available: true, documents: [document(PAID, "rejected", { numberReleased: true })] };
    expect((await getReservationNotesPanel("QA01")).consumption.accounts[0].actions.query).toBe(false);
  });

  it("describes the lodging note: sent amount, old notes that carried consumption, recipient and what blocks it", async () => {
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 117600, number: "42", scope: "total" },
      { recipient: { document: "52998224725", name: "Tomador Sintético", email: "tomador@example.test" } });
    let panel = await getReservationNotesPanel("QA01");
    // nota antiga (scope total): já levou o consumo junto, então não há consumo "de fora"
    expect(panel.lodging).toMatchObject({ state: "issued", amountCents: 117600, consumptionOutsideCents: 0, invoice: { number: "42", scope: "total", amountCents: 117600 },
      recipient: { name: "Tomador Sintético", document: "52998224725", email: "tomador@example.test" }, pdfHref: "/gestao/api/reservations/invoices/inv-1/pdf",
      xmlHref: "/gestao/api/reservations/invoices/inv-1/xml" });
    state.lodgingEnabled = false;
    state.editor = editor({ id: "inv-1", status: "draft", revision: 1, amount_cents: 110000, number: null, scope: "lodging_only" }, { changed: true,
      current: { reservation: { externalId: "stays-synthetic", checkOutDate: "2099-01-01", checkOutTime: null }, amountCents: 111000, importedConsumptionCents: 7600, scope: "lodging_only" } });
    panel = await getReservationNotesPanel("QA01");
    // antes do check-out não há nada a emitir: o estado fica neutro, nunca "Pendente"; os motivos continuam listados
    expect(panel.lodging).toMatchObject({ state: "not_applicable", stateLabel: "Não se aplica", eligible: false, configured: false,
      amountCents: 111000, consumptionOutsideCents: 7600, pdfHref: null, xmlHref: null });
    expect(panel.lodging.blocks.map(block => block.code)).toEqual(["ISSUANCE_DISABLED", "CHECKOUT_REQUIRED", "TOTAL_CHANGED"]);
    state.editor = editor({ id: "inv-1", status: "unknown", revision: 2, amount_cents: 110000, number: null, scope: "lodging_only" });
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ state: "processing", blocks: [{ code: "IN_PROGRESS" }] });
  });

  it("avisa quando a nota de hospedagem emitida ficou diferente do valor atual da reserva", async () => {
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 100000, number: "42", scope: "lodging_only" }, { expectedCents: 120000 });
    let panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ state: "issued", amountCents: 100000, amountMismatch: true, currentAmountCents: 120000 });
    expect(panel.lodging.blocks).toMatchObject([{ code: "AMOUNT_DIFFERENT" }]);
    expect(panel.lodging.blocks[0].message).toContain("R$ 1.000,00");
    expect(panel.lodging.blocks[0].message).toContain("R$ 1.200,00");
    // valor igual: nenhum aviso; nota cancelada ou ainda não emitida nunca é comparada
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 110000, number: "42", scope: "lodging_only" });
    panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ amountMismatch: false, currentAmountCents: 110000, blocks: [] });
    state.editor = editor({ id: "inv-1", status: "cancelled", revision: 4, amount_cents: 100000, number: "42", scope: "lodging_only" }, { expectedCents: 120000 });
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ amountMismatch: false, currentAmountCents: null });
  });

  it("reserva cancelada ou sem valor: 'Não se aplica' com frase própria, sem sugerir tentar mais tarde", async () => {
    state.editor = null; state.editorError = "INVOICE_NOT_APPLICABLE";
    let panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ available: true, state: "not_applicable", stateLabel: "Não se aplica", eligible: false, invoice: null, amountCents: null,
      blocks: [{ code: "NOT_APPLICABLE", message: "Reserva cancelada: não há nota de hospedagem a emitir." }] });
    state.editorError = "INVOICE_NO_AMOUNT";
    panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ state: "not_applicable", blocks: [{ code: "NOT_APPLICABLE", message: "Esta reserva não tem valor para nota de hospedagem." }] });
    // nota que já existe nunca é escondida por a reserva ter sido cancelada depois
    state.editorError = "INVOICE_NOT_APPLICABLE";
    state.invoices = { available: true, invoices: new Map([["stays-synthetic", { id: "inv-1", status: "issued", revision: 3, amount_cents: 110000, number: "42", scope: "lodging_only" }]]) };
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ state: "issued", blocks: [], pdfHref: "/gestao/api/reservations/invoices/inv-1/pdf" });
    // reserva cancelada sem consumo: o consumo também não se aplica
    state.bills = { state: "ready", accountIds: [] }; state.charges = { state: "connected", charges: [] };
    expect((await getReservationNotesPanel("QA01")).consumption).toMatchObject({ state: "not_applicable", accounts: [] });
  });

  it("cortesia 100% (sem nota): oferece marcar só com a nota em exatamente R$ 0,00; marcada, 'Não se aplica' com quem marcou", async () => {
    state.editor = null; state.editorError = "INVOICE_NO_AMOUNT"; state.editorAmountCents = 0;
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ state: "not_applicable", canWaive: true, waiver: null });
    // valor negativo não é cortesia: é dado a conferir
    state.editorAmountCents = -500;
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ canWaive: false });
    // sem conseguir ler as marcações, não oferece nada
    state.editorAmountCents = 0; state.waiver = undefined;
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ canWaive: false, waiver: null });
    // nota viva (enviada sem resposta): não oferece
    state.waiver = null;
    state.invoices = { available: true, invoices: new Map([["stays-synthetic", { id: "inv-1", status: "unknown", revision: 3, amount_cents: 110000, number: null, scope: "lodging_only" }]]) };
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ state: "processing", canWaive: false });
    // marcada: "Não se aplica", com a frase da cortesia; nota recusada antes continua identificada
    const waiver = { reason: "courtesy", note: "Direção", createdBy: "ana", createdAt: "2026-11-05T15:00:00Z" };
    state.waiver = waiver;
    state.invoices = { available: true, invoices: new Map([["stays-synthetic", { id: "inv-1", status: "rejected", revision: 3, amount_cents: 110000, number: null, scope: "lodging_only" }]]) };
    const marked = (await getReservationNotesPanel("QA01")).lodging;
    expect(marked).toMatchObject({ state: "not_applicable", waiver, canWaive: false, invoice: { status: "rejected" } });
    expect(marked.blocks).toEqual([{ code: "LODGING_WAIVED", message: "Cortesia 100%: esta reserva não tem nota de hospedagem a emitir. Marcada por ana em 05/11/2026 · Direção." }]);
    // marcada, mas a reserva hoje daria nota com valor: avisa, sem esconder
    state.editor = editor(null);
    const stale = (await getReservationNotesPanel("QA01")).lodging;
    expect(stale).toMatchObject({ state: "not_applicable", waiver, canWaive: false });
    expect(stale.blocks.map(block => block.code)).toEqual(["LODGING_WAIVED", "LODGING_WAIVER_STALE"]);
    // nota viva vence a marcação
    state.editor = editor({ id: "inv-1", status: "issued", revision: 4, amount_cents: 110000, number: "42", scope: "lodging_only" });
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ state: "issued", waiver });
  });

  it("conta paga ainda não lançada na reserva: o cartão mostra o mesmo estado da reserva, com a frase que diz o que fazer", async () => {
    state.charges = { state: "connected", charges: [] };
    state.bills = { state: "ready", accountIds: [PAID] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, blocks: [{ code: "ACCOUNT_NOT_LINKED", message: "Esta conta ainda não está associada a uma reserva. Associe a conta antes de emitir a nota." }] }));
    const panel = await getReservationNotesPanel("QA01");
    // nunca "Pendente" no cartão com "Não se aplica" no topo: os dois dizem o mesmo
    expect(panel.consumption.state).toBe("not_applicable");
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "not_applicable", route: null,
      routeMessage: "Conta paga no aplicativo ainda não lançada na reserva. Lance o consumo na reserva para ele entrar nas notas.", actions: { issue: false } });
    // conta retirada do controle de propósito, ou conta vazia: nenhuma frase de pendência
    state.previews.set(PAID, preview(PAID, { canIssue: false, excluded: true, blocks: [] }));
    expect((await getReservationNotesPanel("QA01")).consumption.accounts[0]).toMatchObject({ state: "not_applicable", routeMessage: null });
    state.previews.set(PAID, preview(PAID, { canIssue: false, items: [], blocks: [] }));
    expect((await getReservationNotesPanel("QA01")).consumption.accounts[0]).toMatchObject({ state: "not_applicable", routeMessage: null });
  });

  it("conta que não deu para ler agora: o cartão e a reserva ficam indisponíveis, nunca 'não se aplica'", async () => {
    state.charges = { state: "connected", charges: [] };
    state.bills = { state: "ready", accountIds: [PAID] };
    state.previews.set(PAID, new NfceError("SOURCE_UNAVAILABLE"));
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "unavailable", preview: null });
    expect(panel.consumption).toMatchObject({ state: "unavailable", stateLabel: "Indisponível" });
  });

  it("R4: nota de consumo em teste: o consumo fica pendente, com a frase e o caminho para Fiscal > Situação; nunca 'incluído na hospedagem'", async () => {
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 110000, number: "42", scope: "lodging_only" });
    state.bills = { state: "ready", accountIds: [PAID] };
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption).toMatchObject({ state: "pending", nfceProduction: false, testMode: true });
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", route: "consumption_note", routeReason: "nfce_test",
      routeMessage: "A nota de consumo está em teste", routeHref: "/gestao/fiscal/situacao" });
    // A nota de hospedagem nova não leva consumo: o consumo da reserva aparece como o que fica de fora dela.
    expect(panel.lodging).toMatchObject({ includesConsumption: false, consumptionOutsideCents: 7600, todayAmountCents: 110000 });
  });

  it("d) e g) conta antiga ou sem forma de pagamento: pendente e com o botão de emitir; só o aviso, e a forma é pedida na confirmação", async () => {
    vi.stubEnv("FISCAL_NFCE_START_DATE", "2026-12-01");
    state.bills = { state: "ready", accountIds: [PAID] };
    let panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", route: "consumption_note", routeReason: "ready", routeMessage: null, routeHref: null,
      routeWarning: "Conta antiga: confira antes de emitir", paymentChoiceRequired: false, actions: { issue: true } });
    vi.stubEnv("FISCAL_NFCE_START_DATE", "2026-11-01");
    expect((await getReservationNotesPanel("QA01")).consumption.accounts[0]).toMatchObject({ state: "pending", routeReason: "ready", routeWarning: null });
    // conta paga sem forma de pagamento registrada: continua podendo emitir
    const noPayment = { payment: { method: null, label: "Forma de pagamento não registrada", tPag: null },
      paymentChoice: { required: true, chosen: null, options: [{ method: "pix", label: "PIX" }] } };
    state.previews.set(PAID, preview(PAID, noPayment));
    panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", routeReason: "ready", paymentChoiceRequired: true, actions: { issue: true } });
    expect(JSON.stringify(panel.consumption)).not.toContain("sai na nota de hospedagem");

    // R1 histórico: a nota só de hospedagem ANTIGA (texto do serviço com consumo) tem uma sobra que fecha com esta conta
    // (a regra antiga colocava conta sem forma de pagamento dentro dela). O consumo já saiu: nota de consumo bloqueada.
    const covers = { kind: "covers", keys: [PAID] };
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 117600, number: "42", scope: "lodging_only",
      textMentionsConsumption: true, sentAt: "2026-11-29T21:00:00Z" }, { expectedCents: 117600, oldLodgingNote: covers });
    state.previews.set(PAID, preview(PAID, { ...noPayment, canIssue: false, blocks: [{ code: "INCLUDED_IN_LODGING", message: "Incluído na hospedagem (nota antiga): este consumo já saiu na nota de hospedagem nº 42." }] }));
    panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ amountMismatch: false, includesConsumption: true, oldRule: true, todayAmountCents: 110000 });
    expect(panel.consumption).toMatchObject({ state: "included_in_lodging", stateLabel: "Incluído na hospedagem (nota antiga)" });
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "included_in_lodging", route: "lodging_note", routeReason: "lodging_note_legacy",
      routeMessage: "Incluído na hospedagem (nota antiga)", actions: { issue: false } });
    // A conferência da nota antiga vai junto para a prévia: ela não precisa ler a reserva de novo.
    expect(seen.options.at(-1)).toEqual({ source: "account", oldLodgingNote: covers });
    // Os valores da nota antiga não fecham mais (desconto, extra novo, ajuste desfeito): bloqueado para conferência.
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 117600, number: "42", scope: "lodging_only",
      textMentionsConsumption: true, sentAt: "2026-11-29T21:00:00Z" }, { expectedCents: 117600, oldLodgingNote: { kind: "check" } });
    state.previews.set(PAID, preview(PAID, { ...noPayment, canIssue: false, blocks: [{ code: "LODGING_NOTE_CHECK", message: "A nota de hospedagem antiga pode já ter levado este consumo." }] }));
    panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ includesConsumption: null, oldRule: true });
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", routeReason: "lodging_note_check", actions: { issue: false },
      routeMessage: expect.stringContaining("A nota de hospedagem antiga pode já ter levado este consumo") });
    // Nota só de hospedagem nova (texto sem consumo, enviada depois da versão de 19:07): a conta continua pendente.
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 110000, number: "42", scope: "lodging_only",
      textMentionsConsumption: false, sentAt: "2026-11-30T15:00:00Z" });
    state.previews.set(PAID, preview(PAID, noPayment));
    panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ includesConsumption: false, oldRule: false });
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", routeReason: "ready" });
  });

  it("f) consumo lançado à mão tem o seu cartão: pendente sem os produtos, com a frase do aplicativo de consumo e o caminho para a reserva", async () => {
    const MANUAL = "44444444-4444-4444-8444-444444444444";
    state.charges = { state: "connected", charges: [charge(PAID), { id: MANUAL, kind: "consumption", source: "manual", status: "active", sourceKey: MANUAL,
      reservationExternalId: "stays-synthetic", description: "Consumo da piscina", amountCents: 4000 }] };
    state.bills = { state: "ready", accountIds: [PAID] };
    const manualPreview = (extra: Record<string, unknown> = {}) => preview(MANUAL, { source: "manual", items: [], amountCents: 0, paidCents: 4000, serviceFeeCents: 0,
      canIssue: false, manualItemsRequired: true, payment: { method: null, label: "Forma de pagamento não registrada", tPag: null },
      paymentChoice: { required: true, chosen: null, options: [{ method: "pix", label: "PIX" }] },
      blocks: [{ code: "MANUAL_ITEMS_REQUIRED", message: "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio." }], ...extra });
    state.previews.set(MANUAL, manualPreview());
    seen.options.length = 0;
    let panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption).toMatchObject({ state: "pending" });
    expect(panel.consumption.accounts.map(account => [account.accountId, account.source, account.title, account.state])).toEqual([
      [PAID, "account", null, "pending"], [MANUAL, "manual", "Consumo da piscina", "pending"]]);
    expect(panel.consumption.accounts[1]).toMatchObject({ route: "consumption_note", routeReason: "manual_without_items",
      routeMessage: "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio.", paymentChoiceRequired: true, serviceFeeNote: null,
      routeHref: "/gestao/reservas/QA01", actions: { issue: false } });
    // a prévia do consumo lançado à mão é pedida como tal, e as notas são lidas também pela chave dele (a cobrança)
    expect(seen.options).toEqual([{ source: "account", oldLodgingNote: { kind: "none" } }, { source: "manual", oldLodgingNote: { kind: "none" } }]);
    expect(state.documentFilters[1]).toEqual({ environment: "all", accountIds: [PAID, MANUAL], pageSize: 200 });
    // com outro impedimento além dos produtos (nota de consumo desligada), continua sem emissão
    state.previews.set(MANUAL, manualPreview({ blocks: [{ code: "MANUAL_ITEMS_REQUIRED", message: "x" }, { code: "ISSUANCE_DISABLED", message: "desligada" }] }));
    panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[1].actions.issue).toBe(false);
    // nota emitida para o consumo lançado à mão: o cartão vale pela nota dela
    state.previews.set(MANUAL, manualPreview());
    state.documents = { available: true, documents: [document(MANUAL, "issued")] };
    panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[1]).toMatchObject({ state: "issued", routeMessage: null, actions: { download: true } });
    expect(panel.consumption.accounts[1].actions.issue).toBe(false);
  });

  it("recusa por causa do número não oferece consulta; nota cancelada oferece o XML do cancelamento", async () => {
    const taken = document(PAID, "rejected", { rejectionCode: "206" });
    state.documents = { available: true, documents: [taken] };
    state.bills = { state: "ready", accountIds: [PAID] };
    expect((await getReservationNotesPanel("QA01")).consumption.accounts[0].actions.query).toBe(false);
    state.documents = { available: true, documents: [document(PAID, "rejected", { rejectionCode: "464" })] };
    expect((await getReservationNotesPanel("QA01")).consumption.accounts[0].actions.query).toBe(true);
    state.documents = { available: true, documents: [document(PAID, "cancelled")] };
    expect((await getReservationNotesPanel("QA01")).consumption.accounts[0]).toMatchObject({
      xmlHref: `/gestao/api/fiscal/nfce/d-${PAID}-cancelled/xml`, cancellationXmlHref: `/gestao/api/fiscal/nfce/d-${PAID}-cancelled/xml?tipo=cancelamento` });
  });

  it("R1 histórico: nota de hospedagem antiga que já saiu com o consumo dentro: incluído na nota antiga, não pendente; cancelada, volta a pendente", async () => {
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 117600, number: "42", scope: "total" }, { expectedCents: 117600 });
    state.previews.set(PAID, preview(PAID, { canIssue: false, blocks: [{ code: "INCLUDED_IN_LODGING", message: "Incluído na hospedagem (nota antiga): este consumo já saiu na nota de hospedagem nº 42." }] }));
    state.bills = { state: "ready", accountIds: [PAID] };
    let panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption).toMatchObject({ state: "included_in_lodging", stateLabel: "Incluído na hospedagem (nota antiga)" });
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "included_in_lodging", route: "lodging_note", routeReason: "lodging_note_total",
      routeMessage: "Incluído na hospedagem (nota antiga)", routeHref: null, actions: { issue: false } });
    // a nota antiga não muda: continua valendo o que foi emitido, com o consumo dentro
    expect(panel.lodging).toMatchObject({ state: "issued", amountCents: 117600, includesConsumption: true, consumptionOutsideCents: 0, amountMismatch: false });
    // a nota de hospedagem antiga foi cancelada: o consumo volta a pendente e pode ter a nota de consumo
    state.editor = editor({ id: "inv-1", status: "cancelled", revision: 4, amount_cents: 117600, number: "42", scope: "total" });
    state.previews.set(PAID, preview(PAID));
    panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", route: "consumption_note", routeReason: "ready", actions: { issue: true } });
  });

  it("e) valor ajustado à mão: pendente, com a frase e o caminho para a correção na reserva; itemizado e fechando, pode emitir", async () => {
    state.charges = { state: "connected", charges: [charge(PAID, { amountCents: 5000 })] };
    state.bills = { state: "ready", accountIds: [PAID] };
    const adjusted = "O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens.";
    state.previews.set(PAID, preview(PAID, { canIssue: false, blocks: [{ code: "LOCAL_ADJUSTMENT", message: adjusted }] }));
    let panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption).toMatchObject({ state: "pending", stateLabel: "Pendente" });
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", stateLabel: "Pendente", route: "consumption_note", routeReason: "adjusted_by_hand",
      routeMessage: adjusted, routeHref: "/gestao/reservas/QA01", actions: { issue: false } });
    expect(JSON.stringify(panel.consumption)).not.toContain("sai na nota de hospedagem");
    // ajuste com itens que são produtos de verdade e somam o valor: a nota sai com os itens ajustados
    state.charges = { state: "connected", charges: [charge(PAID, { amountCents: 5000,
      localItems: [{ id: `minibar:${OLD}`, category: "minibar", description: "Produto sintético", quantity: 2, totalCents: 5000 }] })] };
    state.previews.set(PAID, preview(PAID, { amountCents: 5000, adjustedItems: true }));
    panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", routeReason: "ready", routeMessage: null, routeHref: null, actions: { issue: true } });
  });

  it("R4: nota de consumo desligada: o consumo fica pendente, com a frase e o caminho; a nota que já existe continua valendo", async () => {
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "false");
    state.bills = { state: "ready", accountIds: [PAID] };
    const issued = document(PAID, "issued");
    state.documents = { available: true, documents: [issued] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, existing: issued, blocks: [{ code: "ISSUANCE_DISABLED", message: "desligada" }] }));
    let panel = await getReservationNotesPanel("QA01");
    // nota de produção que já existe continua valendo, mas com a chave desligada nada fala com a SEFAZ
    expect(panel.consumption).toMatchObject({ nfceProduction: false, testMode: false });
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "issued", routeMessage: null, actions: { query: false, cancel: false, download: true } });
    state.documents = { available: true, documents: [] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, blocks: [{ code: "ISSUANCE_DISABLED", message: "desligada" }] }));
    panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption).toMatchObject({ state: "pending" });
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "pending", route: "consumption_note", routeReason: "nfce_off",
      routeMessage: "A nota de consumo está desligada", routeHref: "/gestao/fiscal/situacao", actions: { issue: false } });
    // a nota de hospedagem não leva o consumo por isso: ele continua de fora
    expect(panel.lodging).toMatchObject({ includesConsumption: false, consumptionOutsideCents: 7600 });
  });

  it("nota de teste nunca conta como emitida: o estado real continua (pendente) e a tela sabe que há nota de teste", async () => {
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
    state.bills = { state: "ready", accountIds: [PAID] };
    const test = document(PAID, "issued", { environment: "homologation", state: "test" });
    state.documents = { available: true, documents: [test] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, existing: test, blocks: [{ code: "ALREADY_ISSUED", message: "já tem nota de teste" }] }));
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption).toMatchObject({ environment: "homologation", testMode: true, nfceProduction: false, hasTestNote: true, state: "pending" });
    const [account] = panel.consumption.accounts;
    // o estado nunca é "Emitida"; a nota de teste aparece no cartão, com os arquivos e as ações do ambiente de teste
    expect(account).toMatchObject({ state: "pending", routeReason: "nfce_test", hasTestNote: true, document: { status: "issued", environment: "homologation", state: "test" },
      actions: { query: true, cancel: true, download: true } });
    // com o servidor de volta em produção, a nota de teste some do cartão, não pode ser cancelada por ali e não deixa
    // marca nenhuma: nem na reserva, nem na conta
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
    state.previews.set(PAID, preview(PAID));
    const production = await getReservationNotesPanel("QA01");
    expect(production.consumption).toMatchObject({ state: "pending", hasTestNote: false, testMode: false, nfceProduction: true });
    expect(production.consumption.accounts[0]).toMatchObject({ state: "pending", hasTestNote: false, document: null, history: [], actions: { issue: true, query: false, cancel: false } });
  });

  it("em produção, conta com nota de verdade emitida e nota de teste antiga: só a nota de verdade aparece, com protocolo e data", async () => {
    state.bills = { state: "ready", accountIds: [PAID] };
    const real = document(PAID, "issued", { number: 7, protocol: "124260000012345", issuedAt: "2026-11-28T17:30:00Z" });
    const test = document(PAID, "issued", { id: "d-teste", number: 3, environment: "homologation", state: "test", createdAt: "2026-11-10T12:00:00Z" });
    state.documents = { available: true, documents: [test, real] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, existing: real, blocks: [{ code: "ALREADY_ISSUED", message: "Esta conta já tem a nota de consumo nº 7 emitida." }] }));
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption).toMatchObject({ state: "issued", stateLabel: "Emitida", hasTestNote: false, testMode: false, nfceProduction: true });
    const [account] = panel.consumption.accounts;
    expect(account).toMatchObject({ state: "issued", hasTestNote: false,
      document: { number: 7, environment: "production", protocol: "124260000012345", issuedAt: "2026-11-28T17:30:00Z" } });
    // a nota de teste não entra no cartão nem no histórico da conta
    expect(account.history.map(entry => entry.environment)).toEqual(["production"]);
    expect(JSON.stringify(panel.consumption)).not.toContain("homologation");
    // com a chave da nota de consumo desligada (fora de produção), a marca volta como sempre foi
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "");
    expect((await getReservationNotesPanel("QA01")).consumption).toMatchObject({ nfceProduction: false, hasTestNote: true });
  });

  it("diz o que compõe a nota de hospedagem: diárias + extras lançados na reserva (consumo dentro, só em nota antiga)", async () => {
    const financial = (extrasCents: number, undifferentiated = false) => ({ book: { totalCents: 110000 }, split: { lodgingCents: 110000 - extrasCents, extrasCents, undifferentiated } });
    const current = (amountCents: number, extra: Record<string, unknown>) => ({ reservation: { externalId: "stays-synthetic", checkOutDate: "2026-11-01", checkOutTime: "12:00" },
      amountCents, importedConsumptionCents: 7600, scope: "lodging_only", ...extra });
    // nota ainda não emitida: hospedagem R$ 950 + extras R$ 150 = valor da nota; o consumo do aplicativo fica de fora
    state.editor = editor(null, { current: current(110000, { financial: financial(15000) }) });
    let panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ amountCents: 110000, consumptionOutsideCents: 7600,
      breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false } });
    // nota ANTIGA, já emitida, que saiu com R$ 40 de consumo dentro: a composição continua somando o valor dela
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 114000, number: "42", scope: "lodging_only" },
      { current: current(110000, { financial: financial(15000) }), expectedCents: 114000, oldLodgingNote: { kind: "covers", keys: [PAID] } });
    panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ amountCents: 114000, includesConsumption: true, amountMismatch: false });
    expect(panel.lodging.breakdown).toEqual({ lodgingCents: 95000, extrasCents: 15000, consumptionCents: 4000, combined: false });
    const { lodgingCents, extrasCents, consumptionCents } = panel.lodging.breakdown!;
    expect(lodgingCents + extrasCents + consumptionCents).toBe(panel.lodging.amountCents);
    // a Stays não separou diárias de extras: a tela recebe os dois juntos, sem inventar "extras zero"
    state.editor = editor(null, { current: current(110000, { financial: financial(0, true) }) });
    expect((await getReservationNotesPanel("QA01")).lodging.breakdown).toEqual({ lodgingCents: 110000, extrasCents: 0, consumptionCents: 0, combined: true });
    // nota já emitida que ainda bate com a reserva: a composição de hoje é a da nota
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 110000, number: "42", scope: "lodging_only" },
      { current: current(110000, { financial: financial(15000) }), expectedCents: 110000 });
    expect((await getReservationNotesPanel("QA01")).lodging.breakdown).toEqual({ lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false });
    // nota emitida por outro valor: a composição de hoje não é a da nota, então não é mostrada (vale o aviso de diferença)
    state.editor = editor({ id: "inv-1", status: "issued", revision: 3, amount_cents: 100000, number: "42", scope: "lodging_only" },
      { current: current(110000, { financial: financial(15000) }), expectedCents: 110000 });
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ amountCents: 100000, amountMismatch: true, breakdown: null });
    // sem os valores de hoje (leitura que falhou) não há composição
    state.editor = null;
    expect((await getReservationNotesPanel("QA01")).lodging.breakdown).toBeNull();
  });

  it("sem saber da nota de hospedagem, não diz se o consumo já saiu nela", async () => {
    state.editor = null; state.invoices = { available: false, invoices: new Map() };
    state.bills = { state: "ready", accountIds: [PAID] };
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging.state).toBe("unavailable");
    expect(panel.consumption).toMatchObject({ state: "unavailable" });
    expect(panel.consumption.accounts[0].state).toBe("unavailable");
  });

  it("keeps an existing lodging note visible when today's values cannot be checked", async () => {
    state.editor = null;
    state.invoices = { available: true, invoices: new Map([["stays-synthetic", { id: "inv-1", status: "issued", revision: 3, amount_cents: 110000, number: "42", scope: "lodging_only" }]]) };
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ available: true, state: "issued", amountCents: 110000, consumptionOutsideCents: null,
      pdfHref: "/gestao/api/reservations/invoices/inv-1/pdf", blocks: [{ code: "SOURCE_UNAVAILABLE" }] });
    state.invoices = { available: false, invoices: new Map() };
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ available: false, state: "unavailable", stateLabel: "Indisponível" });
  });

  it("never shows 'no consumption' when the readings failed", async () => {
    state.bills = { state: "unavailable", issue: "database_error" };
    state.charges = { state: "unavailable", charges: [] };
    state.documents = { available: false, documents: [] };
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption).toMatchObject({ available: false, state: "unavailable", accounts: [] });
    // leitura boa e nenhuma conta: aí sim "não se aplica"
    state.bills = { state: "ready", accountIds: [] }; state.charges = { state: "connected", charges: [] }; state.documents = { available: true, documents: [] };
    expect((await getReservationNotesPanel("QA01")).consumption).toMatchObject({ available: true, state: "not_applicable", stateLabel: "Não se aplica", accounts: [] });
  });

  it("limits the panel to ten accounts and says so", async () => {
    const ids = Array.from({ length: 12 }, (_, index) => `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`);
    state.bills = { state: "ready", accountIds: ids };
    state.charges = { state: "connected", charges: [] };
    for (const id of ids) state.previews.set(id, preview(id));
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts).toHaveLength(10);
    expect(panel.consumption.truncated).toBe(true);
    expect(state.previewCalls).toHaveLength(10);
  });

  it("resolves the reservation from what the area already stored when the Stays is out, and fails clearly otherwise", async () => {
    state.snapshot = { state: "unavailable", reason: "synthetic" };
    state.storedCharges = { state: "connected", charges: [{ reservationExternalId: "stays-synthetic" }] };
    expect((await getReservationNotesPanel("QA01")).reservationExternalId).toBe("stays-synthetic");
    state.storedCharges = { state: "connected", charges: [] };
    await expect(getReservationNotesPanel("QA01")).rejects.toMatchObject({ code: "SOURCE_UNAVAILABLE" });
    state.snapshot = { state: "connected", complete: true, reservations: [] };
    await expect(getReservationNotesPanel("QA01")).rejects.toMatchObject({ code: "RESERVATION_NOT_FOUND" });
    await expect(getReservationNotesPanel("../etc")).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(reservationNotesErrorMessage(new ReservationNotesError("RESERVATION_NOT_FOUND"))).toEqual({ code: "RESERVATION_NOT_FOUND", message: "Reserva não encontrada.", status: 404 });
    expect(reservationNotesErrorMessage(new Error("boom"))).toMatchObject({ code: "SOURCE_UNAVAILABLE", status: 503 });
  });
});

describe("painel da reserva: o cliente da nota de consumo (documento mascarado e nome)", () => {
  const consumerOf = async () => (await getReservationNotesPanel("QA01")).consumption.accounts.map(account => [account.accountId, account.consumer]);

  it("nota emitida com cliente: o cartão traz o documento mascarado, o nome, o protocolo e a data de autorização", async () => {
    const issued = document(PAID, "issued", { id: "D0000000-0000-4000-8000-00000000000A", consumerIdentified: true, protocol: "124260000012345", issuedAt: "2026-11-28T17:30:00Z" });
    state.documents = { available: true, documents: [issued] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, existing: issued, blocks: [{ code: "ALREADY_ISSUED", message: "Esta conta já tem a nota de consumo nº 5 emitida." }] }));
    state.consumers = new Map([["d0000000-0000-4000-8000-00000000000a", { kind: "cnpj", documentMasked: "**.444.777/0001-**", name: "EMPRESA SINTETICA DE TESTES LTDA" }]]);
    const panel = await getReservationNotesPanel("QA01");
    const [paid, open] = panel.consumption.accounts;
    expect(paid).toMatchObject({ state: "issued", consumer: { kind: "cnpj", documentMasked: "**.444.777/0001-**", name: "EMPRESA SINTETICA DE TESTES LTDA" },
      document: { status: "issued", consumerIdentified: true, protocol: "124260000012345", issuedAt: "2026-11-28T17:30:00Z" } });
    // conta sem nota não tem cliente
    expect(open.consumer).toBeNull();
    // só as notas com cliente são abertas, pelo id da nota
    expect(state.consumerCalls).toEqual([["D0000000-0000-4000-8000-00000000000A"]]);
  });

  it("nota sem cliente, ou reserva sem nota nenhuma: consumer = null e o conteúdo cifrado nem é lido", async () => {
    expect(await consumerOf()).toEqual([[PAID, null], [OPEN, null]]);
    const issued = document(PAID, "issued", { consumerIdentified: false });
    state.documents = { available: true, documents: [issued] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, existing: issued }));
    expect(await consumerOf()).toEqual([[PAID, null], [OPEN, null]]);
    expect(state.consumerCalls).toEqual([]);
  });

  it("se a leitura do cliente falhar, o painel continua inteiro, só sem o cliente", async () => {
    const issued = document(PAID, "issued", { consumerIdentified: true });
    state.documents = { available: true, documents: [issued] };
    state.previews.set(PAID, preview(PAID, { canIssue: false, existing: issued }));
    state.consumersError = new Error("FISCAL_KEY_MISSING senha=sintetica");
    const panel = await getReservationNotesPanel("QA01");
    expect(panel.consumption.accounts[0]).toMatchObject({ state: "issued", consumer: null, document: { status: "issued", consumerIdentified: true },
      actions: { issue: false, query: true, cancel: true, download: true } });
    expect(JSON.stringify(panel)).not.toContain("FISCAL_KEY_MISSING");
    // leitura que não achou a nota (mapa vazio) também vira null
    state.consumersError = null; state.consumers = new Map();
    expect((await getReservationNotesPanel("QA01")).consumption.accounts[0].consumer).toBeNull();
  });
});

describe("earlierCancelledNotes", () => {
  const history = [
    { number: "330", status: "issued", created_at: "2026-12-20T10:00:00Z" },
    { number: "316", status: "cancelled", created_at: "2026-12-19T17:47:09Z" },
    { number: "316", status: "issued", created_at: "2026-12-14T21:10:55Z" },
    { number: "301", status: "cancelled", created_at: "2026-12-01T10:00:00Z" },
    { number: null, status: "cancelled", created_at: "2026-11-01T10:00:00Z" },
  ];
  it("lista as canceladas uma vez por número, sem a nota de agora", () => {
    expect(earlierCancelledNotes(history, { status: "issued", number: "330" })).toEqual([
      { number: "316", cancelledAt: "2026-12-19T17:47:09Z" }, { number: "301", cancelledAt: "2026-12-01T10:00:00Z" }]);
    // A nota de agora é a própria 316 cancelada: ela já tem os botões dela.
    expect(earlierCancelledNotes(history, { status: "cancelled", number: "316" }).map(note => note.number)).toEqual(["301"]);
    // Rascunho novo depois do cancelamento: a 316 aparece.
    expect(earlierCancelledNotes(history, { status: "draft", number: null }).map(note => note.number)).toEqual(["316", "301"]);
    expect(earlierCancelledNotes(null, null)).toEqual([]);
  });
});
