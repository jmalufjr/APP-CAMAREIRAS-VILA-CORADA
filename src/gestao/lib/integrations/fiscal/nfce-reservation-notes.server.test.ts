import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  snapshot: null as unknown,
  storedCharges: { state: "connected", charges: [] as Record<string, unknown>[] },
  charges: { state: "connected", charges: [] as Record<string, unknown>[] },
  bills: { state: "ready", accountIds: [] as string[] } as Record<string, unknown>,
  editor: null as Record<string, unknown> | null,
  invoices: { available: true, invoices: new Map<string, Record<string, unknown>>() },
  lodgingEnabled: true,
  documents: { available: true, documents: [] as Record<string, unknown>[] },
  previews: new Map<string, Record<string, unknown> | Error>(),
  previewCalls: [] as string[],
}));

vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshot: async () => state.snapshot }));
vi.mock("@/gestao/lib/finance/receipt-distributions.server", () => ({
  listExistingStayChargesByReference: async () => state.storedCharges, listStayCharges: async () => state.charges }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-raw-lines.server", () => ({ listConsumptionBillIdsForReservation: async () => state.bills }));
vi.mock("./invoice.server", () => ({
  getInvoiceEditor: async () => { if (!state.editor) throw new Error("SOURCE_UNAVAILABLE"); return state.editor; },
  issuanceConfigured: () => state.lodgingEnabled, listInvoices: async () => state.invoices }));
vi.mock("./nfce-issuance.server", () => ({
  previewNfce: async (accountId: string) => { state.previewCalls.push(accountId); const preview = state.previews.get(accountId); if (!preview || preview instanceof Error) throw preview ?? new Error("missing"); return preview; },
  nfceIssuanceReadiness: () => ({ enabled: true, environment: "production", ready: true, problems: [] }) }));
vi.mock("./notes-read.server", () => ({ nfceReadEnvironment: () => "production", listNfceDocuments: async () => state.documents }));

import { NfceError } from "./nfce-errors";
import { ReservationNotesError, accountBlocks, getReservationNotesPanel, reservationNotesErrorMessage } from "./nfce-reservation-notes.server";

const PAID = "11111111-1111-4111-8111-111111111111";
const OPEN = "22222222-2222-4222-8222-222222222222";
const OLD = "33333333-3333-4333-8333-333333333333";
const preview = (accountId: string, extra: Record<string, unknown> = {}) => ({ accountId, suiteLabel: "Suíte 07", items: [{ lineNumber: 1, blocks: [] }],
  serviceFeeCents: 600, serviceFeeMode: "excluded", amountCents: 7000, blocks: [], canIssue: true, existing: null, ...extra });
const document = (accountId: string, status: string, extra: Record<string, unknown> = {}) => ({ id: `d-${accountId}-${status}`, accountId, status, number: 5,
  createdAt: "2026-11-20T12:00:00Z", numberReleased: false, transmissionStartedAt: "2026-11-20T12:00:01Z", ...extra });
const charge = (accountId: string, extra: Record<string, unknown> = {}) => ({ id: `c-${accountId}`, kind: "consumption", source: "consumption_api", status: "active",
  sourceKey: `consumption-account:${accountId}`, reservationExternalId: "stays-synthetic", amountCents: 7600, ...extra });
const editor = (invoice: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
  current: { reservation: { externalId: "stays-synthetic", checkOutDate: "2026-11-01", checkOutTime: "12:00" }, amountCents: 110000, importedConsumptionCents: 7600, scope: "lodging_only" },
  invoice, recipient: { document: "", name: "", email: "" }, changed: false, history: [], ...extra });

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
    [OPEN, preview(OPEN, { canIssue: false, blocks: [{ code: "ACCOUNT_NOT_PAID", message: "A conta ainda está aberta. A nota só sai depois do pagamento." }] })]]);
  state.previewCalls = [];
});

describe("reservation notes panel (lodging note + each consumption account)", () => {
  it("shows both notes pending with the amounts, the fee kept out of the note and what each account can do", async () => {
    const panel = await getReservationNotesPanel("QA01");
    expect(panel).toMatchObject({ reference: "QA01", reservationExternalId: "stays-synthetic" });
    expect(panel.lodging).toMatchObject({ available: true, state: "pending", stateLabel: "Pendente", invoice: null, amountCents: 110000,
      consumptionOutsideCents: 7600, recipient: null, blocks: [], manageHref: "/gestao/fiscal/emissao?reserva=QA01", pdfHref: null });
    expect(panel.consumption).toMatchObject({ available: true, environment: "production", issuanceReady: true, state: "pending", stateLabel: "Pendente", truncated: false });
    expect(panel.consumption.accounts.map(account => [account.accountId, account.state, account.actions.issue, account.serviceFeeNote])).toEqual([
      [PAID, "pending", true, "Taxa de serviço (fora da nota): R$ 6,00"],
      // conta ainda aberta: aparece, com o motivo, mas sem botão de emitir
      [OPEN, "pending", false, "Taxa de serviço (fora da nota): R$ 6,00"],
    ]);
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
      recipient: { name: "Tomador Sintético", document: "52998224725", email: "tomador@example.test" }, pdfHref: "/gestao/api/reservations/invoices/inv-1/pdf", blocks: [] });
    state.lodgingEnabled = false;
    state.editor = editor({ id: "inv-1", status: "draft", revision: 1, amount_cents: 110000, number: null, scope: "lodging_only" }, { changed: true,
      current: { reservation: { externalId: "stays-synthetic", checkOutDate: "2099-01-01", checkOutTime: null }, amountCents: 111000, importedConsumptionCents: 7600, scope: "lodging_only" } });
    panel = await getReservationNotesPanel("QA01");
    expect(panel.lodging).toMatchObject({ state: "pending", amountCents: 111000, consumptionOutsideCents: 7600, pdfHref: null });
    expect(panel.lodging.blocks.map(block => block.code)).toEqual(["ISSUANCE_DISABLED", "CHECKOUT_REQUIRED", "TOTAL_CHANGED"]);
    state.editor = editor({ id: "inv-1", status: "unknown", revision: 2, amount_cents: 110000, number: null, scope: "lodging_only" });
    expect((await getReservationNotesPanel("QA01")).lodging).toMatchObject({ state: "processing", blocks: [{ code: "IN_PROGRESS" }] });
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
