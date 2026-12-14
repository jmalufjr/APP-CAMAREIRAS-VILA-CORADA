import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failing: new Set<string>(),
  truncated: new Map<string, number>(),
  reads: [] as string[],
  listInvoices: vi.fn(),
  listLodgingWaivers: vi.fn(),
  unpaid: { state: "ready", bills: [] } as { state: string; bills?: Record<string, unknown>[]; issue?: string },
  unpaidCalls: [] as string[][],
  payments: { state: "ready", payments: [] } as { state: string; payments?: Record<string, unknown>[]; issue?: string },
}));

// Banco em memória: respeita os filtros que as leituras usam, para o teste provar o que realmente é pedido.
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: (table: string) => {
  const filters: Filter[] = [];
  const orders: { column: string; ascending: boolean }[] = [];
  let window: [number, number] | null = null;
  let maximum: number | null = null;
  const text = (value: unknown) => value === null || value === undefined ? "" : String(value);
  const compare = (left: unknown, right: unknown) => {
    if (typeof left === "number" || typeof right === "number") return Number(left) - Number(right);
    const [a, b] = [Date.parse(text(left)), Date.parse(text(right))];
    return Number.isFinite(a) && Number.isFinite(b) && /T/.test(text(right)) ? a - b : text(left).localeCompare(text(right));
  };
  const like = (value: unknown, pattern: string) => text(value).toLowerCase().includes(pattern.replaceAll("%", "").toLowerCase());
  const condition = (column: string, operator: string, value: string): Filter => row =>
    operator === "eq" ? text(row[column]) === value : operator === "ilike" ? like(row[column], value) : false;
  const run = () => {
    state.reads.push(table);
    if (state.failing.has(table)) return { data: null, error: { message: "synthetic failure" }, count: null };
    let rows = (state.tables[table] ?? []).filter(row => filters.every(filter => filter(row)));
    for (const order of [...orders].reverse()) {
      rows = [...rows].sort((a, b) => {
        if (a[order.column] === null || b[order.column] === null) return a[order.column] === b[order.column] ? 0 : a[order.column] === null ? 1 : -1;
        return (order.ascending ? 1 : -1) * compare(a[order.column], b[order.column]);
      });
    }
    const count = rows.length;
    if (window) rows = rows.slice(window[0], window[1] + 1);
    if (maximum !== null) rows = rows.slice(0, maximum);
    if (state.truncated.has(table)) rows = rows.slice(0, state.truncated.get(table));
    return { data: structuredClone(rows), error: null, count };
  };
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { filters.push(row => text(row[column]) === text(value)); return query; },
    in: (column: string, values: unknown[]) => { filters.push(row => values.map(text).includes(text(row[column]))); return query; },
    gte: (column: string, value: unknown) => { filters.push(row => row[column] !== null && compare(row[column], value) >= 0); return query; },
    lte: (column: string, value: unknown) => { filters.push(row => row[column] !== null && compare(row[column], value) <= 0); return query; },
    lt: (column: string, value: unknown) => { filters.push(row => row[column] !== null && compare(row[column], value) < 0); return query; },
    ilike: (column: string, pattern: string) => { filters.push(row => like(row[column], pattern)); return query; },
    or: (expression: string) => {
      const options = expression.split(",").map(part => { const [column, operator, ...rest] = part.split("."); return condition(column, operator, rest.join(".")); });
      filters.push(row => options.some(option => option(row)));
      return query;
    },
    order: (column: string, options?: { ascending?: boolean }) => { orders.push({ column, ascending: options?.ascending !== false }); return query; },
    range: (from: number, to: number) => { window = [from, to]; return query; },
    limit: (value: number) => { maximum = value; return query; },
    maybeSingle: async () => { const result = run(); return { data: result.data?.[0] ?? null, error: result.error }; },
    single: async () => { const result = run(); return result.data?.[0] ? { data: result.data[0], error: null } : { data: null, error: { message: "not found" } }; },
    then: (resolve: (value: ReturnType<typeof run>) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return query;
} }) }));
vi.mock("./invoice.server", () => ({ listInvoices: (...args: unknown[]) => state.listInvoices(...args) }));
vi.mock("./lodging-waiver.server", () => ({ listLodgingWaivers: (...args: unknown[]) => state.listLodgingWaivers(...args) }));
// Contas ainda sem pagamento vêm do banco do aplicativo de consumo (outra leitura, em lote).
vi.mock("@/gestao/lib/integrations/consumos/consumption-raw-lines.server", () => ({
  listUnpaidConsumptionBills: async (ids: string[]) => { state.unpaidCalls.push([...ids]); return state.unpaid; },
  listConsumptionBillPayments: async () => state.payments }));

import { sealNfcePayload } from "./nfce/sealed-payload.server";
import {
  getDfeDocument, getDfeDocumentXml, getDfeSourceStatuses, getNfceDocument, getNfceDocumentPayload, listAcceptedTestQrVersions, listDfeDocuments,
  listNfceConsumers, listNfceDocumentEvents, listNfceDocuments, listProductMap, listReservationNotes, nfceReadEnvironment,
} from "./notes-read.server";
import { mapNotesDetail } from "@/app/gestao/api/reservations/map/map-notes";
import { ReservationNoteIndicators } from "@/gestao/components/reservations/reservation-indicators";

const PROPERTY = "0d9f1d2c-0000-4000-8000-000000000001";
const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
const ACCOUNT_C = "33333333-3333-4333-8333-333333333333";
let sequence = 0;
const uuid = () => `aaaaaaaa-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;

function nfce(overrides: Row = {}): Row {
  const id = uuid();
  return {
    id, property_id: PROPERTY, environment: "production", series: 1, number: sequence, access_key: `24${String(sequence).padStart(42, "0")}`,
    account_id: ACCOUNT_A, reservation_external_id: "res-1", reservation_reference: "QA01", status: "issued", revision: 4,
    amount_cents: 1500, service_fee_cents: 100, service_fee_mode: "excluded", item_count: 2, items_hash: "a".repeat(64), account_version: 7,
    consumer_identified: false, sealed_payload: "sealed", transmission_started_at: "2026-11-20T12:00:00Z", rejection_code: null,
    rejection_message: null, protocol: "1".repeat(15), issued_at: "2026-11-20T12:00:05Z", cancelled_at: null, cancellation_protocol: null,
    cancellation_reason: null, number_released_at: null, actor: "synthetic-actor", request_id: uuid(),
    created_at: `2026-11-20T12:00:${String(sequence % 60).padStart(2, "0")}Z`, updated_at: "2026-11-20T12:00:05Z", ...overrides,
  };
}
const unsent = { access_key: null, transmission_started_at: null, protocol: null, issued_at: null };
function charge(reservation: string, account: string, overrides: Row = {}): Row {
  return { property_id: PROPERTY, reservation_external_id: reservation, source_key: `consumption-account:${account}`,
    status: "active", kind: "consumption", source: "consumption_api", amount_cents: 2500, source_amount_cents: 2500, local_items: null, ...overrides };
}
/** Nota da regra antiga (texto do serviço com consumo, enviada em 29/11 antes das 19:30) e nota nova. */
const OLD_RULE = { textMentionsConsumption: true, sentAt: "2026-11-29T21:00:00Z" };
const NEW_RULE = { textMentionsConsumption: false, sentAt: "2026-11-30T15:00:00Z" };
function invoice(reservation: string, status: string, overrides: Row = {}) {
  return { id: uuid(), reservation_external_id: reservation, status, revision: 1, amount_cents: 50000,
    number: status === "issued" || status === "cancelled" ? "77" : null, scope: "lodging_only", updated_at: "2026-11-20T12:00:00Z", ...overrides };
}
function dfe(overrides: Row = {}): Row {
  const id = uuid();
  return {
    id, property_id: PROPERTY, source: "nfe", nsu: String(sequence).padStart(15, "0"), schema_name: "procNFe_v4.00.xsd", kind: "full",
    access_key: `24${String(sequence).padStart(42, "1")}`, model: "55", number: sequence, series: 1, issuer_document: "11222333000181",
    issuer_name: "Fornecedor Sintético", recipient_document: null, recipient_name: null, taker_document: null, taker_name: null,
    issued_at: "2026-11-10T10:00:00-03:00", amount_cents: 12345, situation: "authorized", event_type: null, event_description: null,
    cancels_document: false, company_roles: ["recipient"], is_current: true, manifestation_state: "none", manifestation_code: null,
    manifestation_at: null, manifestation_attempts: 0, full_fetch_attempts: 0, full_fetch_at: null, imported_at: "2026-11-11T09:00:00Z",
    payload_sha256: "a".repeat(64), payload_ciphertext: "x", payload_iv: "x", payload_tag: "x", ...overrides,
  };
}

beforeEach(() => {
  sequence = 0;
  state.tables = { properties: [{ id: PROPERTY, name: "Vila Corada" }], stay_charges: [], nfce_documents: [], nfce_document_events: [],
    fiscal_dfe_documents: [], fiscal_dfe_cursors: [], fiscal_adn_cursors: [], fiscal_product_map: [] };
  state.failing.clear(); state.truncated.clear(); state.reads = [];
  state.listInvoices.mockReset().mockResolvedValue({ available: true, invoices: new Map() });
  state.listLodgingWaivers.mockReset().mockResolvedValue({ available: true, waivers: new Map() });
  state.unpaid = { state: "ready", bills: [] }; state.unpaidCalls = [];
  state.payments = { state: "ready", payments: [] };
  vi.stubEnv("FISCAL_NFCE_START_DATE", "");
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
  vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", Buffer.alloc(32, 2).toString("base64"));
  // Nota de consumo ligada em produção: é quando o consumo do aplicativo sai em nota de consumo.
  vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "true");
  vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
});
const NO_CONSUMPTION = { count: 0, issuedCount: 0, pendingCount: 0, hasTestNote: false, includedInLodgingCount: 0, awaitingPaymentCount: 0 };
const unpaidBill = (reservation: string, accountId: string, status: "open" | "closed_pending_payment", hasConsumption = true) =>
  ({ accountId, staysReservationId: reservation, status, hasConsumption });
afterEach(() => vi.unstubAllEnvs());

describe("ambiente das NFC-e mostradas", () => {
  it("usa produção quando nada está configurado e só troca com o valor exato de homologação", () => {
    expect(nfceReadEnvironment({})).toBe("production");
    expect(nfceReadEnvironment({ FISCAL_NFCE_ENVIRONMENT: "homologation" })).toBe("homologation");
    expect(nfceReadEnvironment({ FISCAL_NFCE_ENVIRONMENT: "Homologation " })).toBe("production");
  });
});

describe("selos por reserva", () => {
  it("devolve uma entrada para cada reserva pedida, com os estados da nota de hospedagem", async () => {
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([
      ["res-draft", invoice("res-draft", "draft")], ["res-unknown", invoice("res-unknown", "unknown")],
      ["res-issued", invoice("res-issued", "issued")], ["res-cancelled", invoice("res-cancelled", "cancelled")],
      ["res-rejected", invoice("res-rejected", "rejected")],
    ]) });
    const result = await listReservationNotes(["res-none", "res-draft", "res-unknown", "res-issued", "res-cancelled", "res-rejected", "res-issued"]);
    expect(result.available).toBe(true);
    expect([...result.notes.keys()]).toEqual(["res-none", "res-draft", "res-unknown", "res-issued", "res-cancelled", "res-rejected"]);
    expect(result.notes.get("res-none")!.lodging).toEqual({ state: "pending" });
    expect(result.notes.get("res-draft")!.lodging.state).toBe("pending");
    expect(result.notes.get("res-unknown")!.lodging.state).toBe("processing");
    expect(result.notes.get("res-issued")!.lodging).toMatchObject({ state: "issued", number: "77", amountCents: 50000, scope: "lodging_only" });
    expect(result.notes.get("res-cancelled")!.lodging.state).toBe("cancelled");
    expect(result.notes.get("res-rejected")!.lodging.state).toBe("rejected");
    expect(state.listInvoices).toHaveBeenCalledWith(["res-none", "res-draft", "res-unknown", "res-issued", "res-cancelled", "res-rejected"]);
  });

  it("cortesia 100% (sem nota): hospedagem 'Não se aplica'; nota viva nunca é escondida; sem ler as marcações, fica como antes", async () => {
    const waiver = { reason: "courtesy", note: "Cortesia da direção", createdBy: "ana", createdAt: "2026-11-05T15:00:00Z" };
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([
      ["res-issued", invoice("res-issued", "issued")], ["res-cancelled", invoice("res-cancelled", "cancelled")],
    ]) });
    state.listLodgingWaivers.mockResolvedValue({ available: true, waivers: new Map([["res-waived", waiver], ["res-issued", waiver], ["res-cancelled", waiver]]) });
    const result = await listReservationNotes(["res-waived", "res-issued", "res-cancelled", "res-plain"]);
    expect(result.notes.get("res-waived")!.lodging).toEqual({ state: "not_applicable", detail: "Cortesia 100% (sem nota)", waiver });
    expect(result.notes.get("res-issued")!.lodging).toMatchObject({ state: "issued", number: "77", waiver });
    expect(result.notes.get("res-cancelled")!.lodging).toMatchObject({ state: "not_applicable", status: "cancelled", number: "77", waiver });
    expect(result.notes.get("res-plain")!.lodging).toEqual({ state: "pending" });
    expect(state.listLodgingWaivers).toHaveBeenCalledWith(["res-waived", "res-issued", "res-cancelled", "res-plain"]);

    state.listLodgingWaivers.mockResolvedValue({ available: false, waivers: new Map() });
    expect((await listReservationNotes(["res-waived"])).notes.get("res-waived")!.lodging).toEqual({ state: "pending" });
    state.listLodgingWaivers.mockRejectedValue(new Error("boom"));
    expect((await listReservationNotes(["res-waived"])).notes.get("res-waived")!.lodging).toEqual({ state: "pending" });
  });

  it("consumo: sem cobrança não se aplica; cobrança ativa sem NFC-e emitida fica pendente", async () => {
    state.tables.stay_charges = [
      charge("res-pending", ACCOUNT_A),
      charge("res-cancelled-charge", ACCOUNT_B, { status: "cancelled" }),
      charge("res-manual", ACCOUNT_C, { source: "manual", source_key: "manual:1" }),
    ];
    const result = await listReservationNotes(["res-empty", "res-pending", "res-cancelled-charge", "res-manual"]);
    expect(result.notes.get("res-empty")!.consumption).toEqual({ state: "not_applicable", ...NO_CONSUMPTION });
    expect(result.notes.get("res-pending")!.consumption).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 1, pendingCount: 1 });
    expect(result.notes.get("res-cancelled-charge")!.consumption.state).toBe("not_applicable");
    expect(result.notes.get("res-manual")!.consumption.state).toBe("not_applicable");
  });

  it("consumo: conta só com taxa de rolha (serviço) não fica pendente para sempre; com mercadoria junto, continua pendente", async () => {
    const CORKAGE = "e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2";
    const DRINK = "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1";
    const item = (productId: string, totalCents: number) => ({ id: `pool_bar:${productId}`, category: "pool_bar", description: "sintético", quantity: 1, totalCents });
    state.tables.fiscal_product_map = [CORKAGE, DRINK].map((productId, index) => ({ property_id: PROPERTY, category: "pool_bar", product_id: productId,
      catalog_version: "2026-11-08", catalog_source_row: index === 0 ? 38 : 23, product_name: "sintético", status: "approved", revision: 1,
      actor: "synthetic-actor", note: null, updated_at: "2026-11-20T12:00:00Z" }));
    state.tables.stay_charges = [
      charge("res-corkage", ACCOUNT_A, { source_items: [item(CORKAGE, 2500)] }),
      charge("res-both", ACCOUNT_B, { amount_cents: 5500, source_amount_cents: 5500, source_items: [item(CORKAGE, 2500), item(DRINK, 3000)] }),
    ];
    const result = await listReservationNotes(["res-corkage", "res-both"]);
    expect(result.notes.get("res-corkage")!.consumption).toEqual({ state: "not_applicable", ...NO_CONSUMPTION });
    expect(result.notes.get("res-both")!.consumption).toMatchObject({ state: "pending", pendingCount: 1 });
  });

  it("consumo: junta as contas da reserva e mostra primeiro o que pede atenção", async () => {
    state.tables.stay_charges = [
      charge("res-issued", ACCOUNT_A), charge("res-mixed", ACCOUNT_A), charge("res-mixed", ACCOUNT_B),
      charge("res-processing", ACCOUNT_A), charge("res-processing", ACCOUNT_B),
      charge("res-rejected", ACCOUNT_A), charge("res-cancelled", ACCOUNT_A), charge("res-reissued", ACCOUNT_A),
    ];
    state.tables.nfce_documents = [
      nfce({ reservation_external_id: "res-issued", amount_cents: 1500 }),
      nfce({ reservation_external_id: "res-mixed", account_id: ACCOUNT_A, amount_cents: 900 }),
      nfce({ reservation_external_id: "res-processing", account_id: ACCOUNT_A, status: "unknown", protocol: null, issued_at: null }),
      nfce({ reservation_external_id: "res-rejected", status: "rejected", ...unsent, rejection_code: "878", rejection_message: "Rejeição sintética" }),
      nfce({ reservation_external_id: "res-cancelled", status: "cancelled", cancelled_at: "2026-11-21T10:00:00Z" }),
      nfce({ reservation_external_id: "res-reissued", status: "cancelled", cancelled_at: "2026-11-21T10:00:00Z", created_at: "2026-11-20T10:00:00Z" }),
      nfce({ reservation_external_id: "res-reissued", status: "issued", amount_cents: 700, created_at: "2026-11-22T10:00:00Z" }),
      // nota emitida de uma conta cuja cobrança já não está ativa continua contando
      nfce({ reservation_external_id: "res-orphan", account_id: ACCOUNT_C, amount_cents: 300 }),
      // nota rejeitada de conta sem cobrança ativa não pede nada
      nfce({ reservation_external_id: "res-dead", account_id: ACCOUNT_C, status: "rejected", ...unsent, rejection_code: "1", rejection_message: "x" }),
    ];
    const result = await listReservationNotes(["res-issued", "res-mixed", "res-processing", "res-rejected", "res-cancelled", "res-reissued", "res-orphan", "res-dead"]);
    const consumption = (id: string) => result.notes.get(id)!.consumption;
    expect(consumption("res-issued")).toEqual({ state: "issued", ...NO_CONSUMPTION, count: 1, issuedCount: 1, amountCents: 1500 });
    expect(consumption("res-mixed")).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 2, issuedCount: 1, pendingCount: 1, amountCents: 900 });
    expect(consumption("res-processing")).toMatchObject({ state: "processing", count: 2, issuedCount: 0, pendingCount: 1 });
    expect(consumption("res-rejected")).toMatchObject({ state: "rejected", pendingCount: 1 });
    expect(consumption("res-cancelled")).toMatchObject({ state: "cancelled", pendingCount: 1 });
    expect(consumption("res-reissued")).toEqual({ state: "issued", ...NO_CONSUMPTION, count: 1, issuedCount: 1, amountCents: 700 });
    expect(consumption("res-orphan")).toEqual({ state: "issued", ...NO_CONSUMPTION, count: 1, issuedCount: 1, amountCents: 300 });
    expect(consumption("res-dead")).toEqual({ state: "not_applicable", ...NO_CONSUMPTION });
  });

  it("nota de teste (homologação) nunca conta como emitida: só acende hasTestNote, e só fora de produção", async () => {
    state.tables.stay_charges = [charge("res-1", ACCOUNT_A)];
    state.tables.nfce_documents = [nfce({ environment: "homologation" })];
    let result = await listReservationNotes(["res-1"]);
    expect(result).toMatchObject({ environment: "production", nfceProduction: true, testMode: false });
    // Nota de consumo ligada em produção: a nota de teste antiga não conta e também não acende marca nenhuma.
    expect(result.notes.get("res-1")!.consumption).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 1, pendingCount: 1, hasTestNote: false });
    // Com o servidor no ambiente de teste, a nota de teste continua sem valer como emitida: o consumo fica PENDENTE
    // (nunca vai para a nota de hospedagem), com a frase que diz que a nota de consumo está em teste.
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
    result = await listReservationNotes(["res-1"]);
    expect(result).toMatchObject({ environment: "production", nfceProduction: false, testMode: true });
    expect(result.notes.get("res-1")!.consumption).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 1, pendingCount: 1,
      hasTestNote: true, detail: "A nota de consumo está em teste. Veja em Fiscal > Situação." });
    // Nota de produção e nota de teste na mesma conta: vale a de produção, e só o valor dela é somado.
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
    state.tables.nfce_documents = [nfce({ environment: "homologation", amount_cents: 9999 }), nfce({ amount_cents: 2500 })];
    // É o caso que confundiu: nota de verdade emitida numa conta que também tem nota de teste. Em produção, nenhum sinal de teste.
    expect((await listReservationNotes(["res-1"])).notes.get("res-1")!.consumption).toEqual({ state: "issued", ...NO_CONSUMPTION, count: 1, issuedCount: 1,
      amountCents: 2500, hasTestNote: false });
    // A mesma conta com a nota de consumo desligada (chave apagada): a marca de teste volta, como sempre foi.
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "");
    const off = await listReservationNotes(["res-1"]);
    expect(off).toMatchObject({ nfceProduction: false, testMode: false });
    expect(off.notes.get("res-1")!.consumption).toMatchObject({ state: "issued", hasTestNote: true });
  });

  it("em produção nenhuma reserva recebe a marca de nota de teste, e a leitura da aba 'Notas de teste' continua igual", async () => {
    state.tables.stay_charges = [charge("res-1", ACCOUNT_A), charge("res-2", ACCOUNT_B)];
    state.tables.nfce_documents = [
      nfce({ environment: "homologation", number: 1 }),
      nfce({ environment: "homologation", number: 2, account_id: ACCOUNT_B, reservation_external_id: "res-2" }),
      nfce({ number: 3 }),
    ];
    const result = await listReservationNotes(["res-1", "res-2"]);
    expect(result.nfceProduction).toBe(true);
    expect([...result.notes.values()].map(note => note.consumption.hasTestNote)).toEqual([false, false]);
    expect(result.notes.get("res-1")!.consumption.state).toBe("issued");
    expect(result.notes.get("res-2")!.consumption.state).toBe("pending");
    // As notas de teste continuam guardadas: a aba "Notas de teste" lê as notas direto, sem passar pelos selos.
    const tests = await listNfceDocuments({ environment: "homologation" });
    expect(tests.documents.map(document => document.number).sort()).toEqual([1, 2]);
    expect(tests.documents.every(document => document.environment === "homologation" && document.state === "test")).toBe(true);
  });

  it("O CASO DO DONO, da leitura até a tela: nota de verdade emitida numa conta com nota de teste antiga chega ao mapa e aos selos sem sinal de teste", async () => {
    state.tables.stay_charges = [charge("res-1", ACCOUNT_A)];
    state.tables.nfce_documents = [nfce({ environment: "homologation", amount_cents: 9999 }), nfce({ amount_cents: 8450 })];
    // O que a rota do mapa manda e o que os selos (lista de reservas e topo da reserva) desenham, a partir da leitura de verdade.
    const screens = async () => {
      const store = await listReservationNotes(["res-1"]);
      const summary = store.notes.get("res-1")!;
      return { store, map: mapNotesDetail(summary, { environment: store.environment, checkoutPassed: true }),
        badges: renderToStaticMarkup(createElement(ReservationNoteIndicators, { notes: summary, environment: store.environment, checkoutPassed: true })).replace(/\s/g, " ") };
    };
    const live = await screens();
    expect(live.store).toMatchObject({ nfceProduction: true, environment: "production" });
    expect(live.map).toEqual({ lodging: "pending", consumption: "issued", checkoutPassed: true });
    expect(JSON.stringify(live.map)).not.toMatch(/test/i);
    expect(live.badges).toMatch(/data-tone="success"[^>]*aria-label="Consumo: Emitida"/);
    expect(live.badges).toContain("Nota de consumo emitida · 1 de 1 conta com nota emitida · R$ 84,50");
    expect(live.badges).not.toMatch(/teste/i);
    expect(live.badges).not.toContain("<em");
    // A mesma conta com a nota de consumo desligada: a marca de teste volta ao mapa e aos selos, como sempre foi.
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "");
    const off = await screens();
    expect(off.store.nfceProduction).toBe(false);
    expect(off.map).toMatchObject({ consumption: "issued", hasTestNote: true });
    expect(off.badges).toMatch(/teste/i);
  });

  it("R4: nota de consumo desligada: o consumo fica pendente, com a frase e o caminho; nunca 'incluído na hospedagem'", async () => {
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "");
    state.tables.stay_charges = [charge("res-1", ACCOUNT_A)];
    const result = await listReservationNotes(["res-1"]);
    expect(result.nfceProduction).toBe(false);
    expect(result.notes.get("res-1")!.consumption).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 1, pendingCount: 1,
      detail: "A nota de consumo está desligada. Veja em Fiscal > Situação." });
  });

  it("R1 histórico: nota de hospedagem antiga emitida com o consumo dentro: incluído na nota antiga; cancelada, o consumo volta a pendente", async () => {
    state.tables.stay_charges = [charge("res-1", ACCOUNT_A)];
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([["res-1", invoice("res-1", "issued", { scope: "total" })]]) });
    let consumption = (await listReservationNotes(["res-1"])).notes.get("res-1")!.consumption;
    expect(consumption).toEqual({ state: "included_in_lodging", ...NO_CONSUMPTION, count: 1, includedInLodgingCount: 1,
      detail: "Incluído na hospedagem (nota antiga)" });
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([["res-1", invoice("res-1", "unknown", { scope: "total" })]]) });
    expect((await listReservationNotes(["res-1"])).notes.get("res-1")!.consumption.state).toBe("included_in_lodging");
    for (const [status, scope] of [["cancelled", "total"], ["rejected", "total"], ["draft", "total"], ["issued", "lodging_only"]] as const) {
      state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([["res-1", invoice("res-1", status, { scope })]]) });
      consumption = (await listReservationNotes(["res-1"])).notes.get("res-1")!.consumption;
      expect(consumption.state, `${status}/${scope}`).toBe("pending");
    }
  });

  it("e) valor ajustado à mão: pendente, com a frase que diz o que fazer; nunca na nota de hospedagem", async () => {
    state.tables.stay_charges = [charge("res-amount", ACCOUNT_A, { amount_cents: 2000 }), charge("res-items", ACCOUNT_B, { local_items: [] }),
      charge("res-mixed", ACCOUNT_C, { amount_cents: 2000 }), charge("res-mixed", ACCOUNT_A),
      // ajuste itemizado com produto de verdade e soma que fecha: pode emitir, sem frase de pendência
      charge("res-itemized", ACCOUNT_B, { amount_cents: 2000, local_items: [{ id: `minibar:${ACCOUNT_C}`, category: "minibar", description: "Produto sintético", quantity: 2, totalCents: 2000 }] })];
    const result = await listReservationNotes(["res-amount", "res-items", "res-mixed", "res-itemized"]);
    const adjusted = "O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens.";
    for (const id of ["res-amount", "res-items"]) expect(result.notes.get(id)!.consumption).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 1,
      pendingCount: 1, detail: adjusted });
    // uma conta ajustada e outra normal: as duas pedem a nota de consumo
    expect(result.notes.get("res-mixed")!.consumption).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 2, pendingCount: 2, detail: adjusted });
    expect(result.notes.get("res-itemized")!.consumption).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 1, pendingCount: 1 });
  });

  it("f) consumo lançado à mão conta para o selo: pendente sem os produtos, e emitido quando a nota dele sai", async () => {
    const MANUAL = "44444444-4444-4444-8444-444444444444";
    state.tables.stay_charges = [charge("res-manual", "", { id: MANUAL, source: "manual", source_key: MANUAL, source_amount_cents: null, amount_cents: 700 }),
      charge("res-both", "", { id: ACCOUNT_C, source: "manual", source_key: ACCOUNT_C, source_amount_cents: null, amount_cents: 700 }), charge("res-both", ACCOUNT_A)];
    let result = await listReservationNotes(["res-manual", "res-both"]);
    expect(result.notes.get("res-manual")!.consumption).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 1, pendingCount: 1,
      detail: "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio." });
    expect(result.notes.get("res-both")!.consumption).toMatchObject({ state: "pending", count: 2, pendingCount: 2 });
    // A nota de consumo do lançamento manual é gravada com a chave da própria cobrança.
    state.tables.nfce_documents = [nfce({ reservation_external_id: "res-manual", account_id: MANUAL, amount_cents: 700 })];
    result = await listReservationNotes(["res-manual"]);
    expect(result.notes.get("res-manual")!.consumption).toEqual({ state: "issued", ...NO_CONSUMPTION, count: 1, issuedCount: 1, amountCents: 700 });
  });

  it("conta aberta ou fechada sem pagamento: 'aguardando pagamento', igual ao painel da reserva", async () => {
    state.unpaid = { state: "ready", bills: [unpaidBill("res-open", ACCOUNT_A, "open"), unpaidBill("res-closed", ACCOUNT_B, "closed_pending_payment"),
      // conta aberta e vazia (toda suíte tem uma) não é consumo
      unpaidBill("res-empty", ACCOUNT_C, "open", false)] };
    // conta fechada já lançada na reserva: a nota de consumo espera o pagamento
    state.tables.stay_charges = [charge("res-closed", ACCOUNT_B)];
    const result = await listReservationNotes(["res-open", "res-closed", "res-empty"]);
    expect(state.unpaidCalls).toEqual([["res-open", "res-closed", "res-empty"]]);
    expect(result.notes.get("res-open")!.consumption).toEqual({ state: "awaiting_payment", ...NO_CONSUMPTION, count: 1, awaitingPaymentCount: 1 });
    expect(result.notes.get("res-closed")!.consumption).toEqual({ state: "awaiting_payment", ...NO_CONSUMPTION, count: 1, awaitingPaymentCount: 1 });
    expect(result.notes.get("res-empty")!.consumption).toEqual({ state: "not_applicable", ...NO_CONSUMPTION });
    // sem ler o aplicativo não dá para dizer que não há conta aguardando pagamento: indisponível, nunca "não se aplica"
    state.unpaid = { state: "unavailable", issue: "database_error" };
    const partial = await listReservationNotes(["res-open", "res-closed"]);
    expect(partial).toMatchObject({ consumptionAvailable: false, available: false, lodgingAvailable: true });
    expect(partial.notes.get("res-open")!.consumption.state).toBe("unavailable");
    // o que as cobranças já mostram continua visível
    expect(partial.notes.get("res-closed")!.consumption.state).toBe("pending");
  });

  it("hospedagem: reserva futura, em andamento ou cancelada sem nota não aparece como pendente", async () => {
    const stays = new Map([
      ["res-future", { checkOutDate: "2099-01-10", checkOutTime: "12:00" }], ["res-past", { checkOutDate: "2026-01-10", checkOutTime: "12:00" }],
      ["res-cancelled", { checkOutDate: "2026-01-10", cancelled: true }], ["res-issued-cancelled", { checkOutDate: "2026-01-10", cancelled: true }],
      ["res-draft-future", { checkOutDate: "2099-01-10" }],
    ]);
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([
      ["res-issued-cancelled", invoice("res-issued-cancelled", "issued")], ["res-draft-future", invoice("res-draft-future", "draft")]]) });
    const result = await listReservationNotes([...stays.keys(), "res-unknown"], { stays });
    expect(result.notes.get("res-future")!.lodging).toEqual({ state: "not_applicable", detail: "A nota de hospedagem só pode ser emitida depois do check-out" });
    expect(result.notes.get("res-past")!.lodging).toEqual({ state: "pending" });
    expect(result.notes.get("res-cancelled")!.lodging).toEqual({ state: "not_applicable", detail: "Reserva cancelada: não há nota de hospedagem a emitir" });
    // nota que já existe nunca é escondida
    expect(result.notes.get("res-issued-cancelled")!.lodging).toMatchObject({ state: "issued", status: "issued", number: "77" });
    expect(result.notes.get("res-draft-future")!.lodging).toMatchObject({ state: "not_applicable", status: "draft" });
    // sem o que a página sabe da estadia, vale o comportamento de antes
    expect(result.notes.get("res-unknown")!.lodging).toEqual({ state: "pending" });
  });

  it("nota de hospedagem só de hospedagem com a nota de consumo em teste ou desligada: o consumo fica pendente, nunca 'incluído'", async () => {
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
    state.tables.stay_charges = [charge("res-only", ACCOUNT_A), charge("res-total", ACCOUNT_B), charge("res-none", ACCOUNT_C)];
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([
      ["res-only", invoice("res-only", "issued", { scope: "lodging_only", amount_cents: 100000 })],
      ["res-total", invoice("res-total", "issued", { scope: "total", amount_cents: 102500 })],
    ]) });
    const result = await listReservationNotes(["res-only", "res-total", "res-none"], { stayTotalCents: new Map([["res-only", 102500]]) });
    expect(result.notes.get("res-only")!.consumption).toMatchObject({ state: "pending", pendingCount: 1, includedInLodgingCount: 0,
      detail: "A nota de consumo está em teste. Veja em Fiscal > Situação." });
    // A nota emitida confere com o valor dela (saiu mesmo sem o consumo): quem acusa a falta é o consumo.
    expect(result.notes.get("res-only")!.lodging).toMatchObject({ amountMismatch: false });
    // Só a nota ANTIGA ("total") segura o consumo; sem nota de hospedagem nenhuma, o consumo é pendente.
    expect(result.notes.get("res-total")!.consumption.state).toBe("included_in_lodging");
    expect(result.notes.get("res-none")!.consumption.state).toBe("pending");
  });

  it("d) e g) conta paga antes da data de início, ou sem forma de pagamento, NÃO sai mais na nota de hospedagem: fica pendente", async () => {
    vi.stubEnv("FISCAL_NFCE_START_DATE", "2026-12-01");
    state.tables.stay_charges = [charge("res-old", ACCOUNT_A), charge("res-new", ACCOUNT_B), charge("res-nopay", ACCOUNT_C)];
    state.payments = { state: "ready", payments: [
      { accountId: ACCOUNT_A, paid: true, paidAt: "2026-09-10T15:00:00Z", paymentMethod: "pix" },
      { accountId: ACCOUNT_B, paid: true, paidAt: "2026-12-02T15:00:00Z", paymentMethod: "pix" },
      { accountId: ACCOUNT_C, paid: true, paidAt: "2026-12-02T15:00:00Z", paymentMethod: null },
    ] };
    const result = await listReservationNotes(["res-old", "res-new", "res-nopay"]);
    for (const id of ["res-old", "res-new", "res-nopay"])
      expect(result.notes.get(id)!.consumption, id).toEqual({ state: "pending", ...NO_CONSUMPTION, count: 1, pendingCount: 1 });
    // Sem ler o pagamento, o consumo continua pendente (que é o que ele é): o pagamento não decide mais a nota.
    state.payments = { state: "unavailable", issue: "database_error" };
    const blind = await listReservationNotes(["res-old", "res-new"]);
    expect(blind.notes.get("res-new")!.consumption.state).toBe("pending");
    expect(blind.notes.get("res-old")!.consumption.state).toBe("pending");
  });

  it("R1 histórico: nota SÓ de hospedagem antiga que levou a conta antiga dentro: incluído na nota antiga, e a nota não vira 'diferença'", async () => {
    vi.stubEnv("FISCAL_NFCE_START_DATE", "2026-12-01");
    state.tables.stay_charges = [charge("res-old", ACCOUNT_A), charge("res-new", ACCOUNT_B)];
    state.payments = { state: "ready", payments: [
      { accountId: ACCOUNT_A, paid: true, paidAt: "2026-09-10T15:00:00Z", paymentMethod: "pix" },
      { accountId: ACCOUNT_B, paid: true, paidAt: "2026-09-10T15:00:00Z", paymentMethod: "pix" },
    ] };
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([
      // Emitida pela regra antiga, com a conta antiga dentro: R$ 1.025,00 (diárias + extras de R$ 1.000,00 + R$ 25,00 de consumo).
      // O texto do serviço gravado nela fala em consumo.
      ["res-old", invoice("res-old", "issued", { scope: "lodging_only", amount_cents: 102500, ...OLD_RULE })],
      // Nota só de hospedagem nova: vale só diárias + extras. A última gravação da linha (updated_at) é antiga, mas não conta.
      ["res-new", invoice("res-new", "issued", { scope: "lodging_only", amount_cents: 100000, ...NEW_RULE })],
    ]) });
    const stayTotalCents = new Map([["res-old", 102500], ["res-new", 102500]]);
    const result = await listReservationNotes(["res-old", "res-new"], { stayTotalCents });
    expect(result.notes.get("res-old")!.consumption).toMatchObject({ state: "included_in_lodging", includedInLodgingCount: 1,
      detail: "Incluído na hospedagem (nota antiga)" });
    expect(result.notes.get("res-old")!.lodging).toMatchObject({ expectedAmountCents: 102500, amountMismatch: false });
    expect(result.notes.get("res-new")!.consumption).toMatchObject({ state: "pending", pendingCount: 1 });
    expect(result.notes.get("res-new")!.lodging).toMatchObject({ expectedAmountCents: 100000, amountMismatch: false });
    expect(result.notes.get("res-old")!.lodging).toMatchObject({ oldRule: true });
    expect(result.notes.get("res-new")!.lodging).toMatchObject({ oldRule: false });
    // Sem o total da estadia (lista e mapa), vale o que está gravado na nota: a antiga cobre o consumo da regra antiga,
    // a nova não cobre nada, qualquer que seja a data da última gravação da linha.
    const byRecord = await listReservationNotes(["res-old", "res-new"]);
    expect(byRecord.notes.get("res-old")!.consumption.state).toBe("included_in_lodging");
    expect(byRecord.notes.get("res-new")!.consumption.state).toBe("pending");
    // Nota antiga cuja sobra não fecha mais com o consumo (um extra entrou depois): pendente para conferência, nunca liberada.
    const changed = await listReservationNotes(["res-old"], { stayTotalCents: new Map([["res-old", 110000]]) });
    expect(changed.notes.get("res-old")!.consumption).toMatchObject({ state: "pending",
      detail: expect.stringContaining("A nota de hospedagem antiga pode já ter levado este consumo") });
    // Nota antiga viva e pagamento ilegível: não dá para reconhecer o que ela levou. Indisponível, nunca "pendente".
    state.payments = { state: "unavailable", issue: "database_error" };
    expect((await listReservationNotes(["res-old"])).notes.get("res-old")!.consumption.state).toBe("unavailable");
    // Cancelada, a nota antiga não segura mais nada: o consumo volta a pendente.
    state.payments = { state: "ready", payments: [{ accountId: ACCOUNT_A, paid: true, paidAt: "2026-09-10T15:00:00Z", paymentMethod: "pix" }] };
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([["res-old", invoice("res-old", "cancelled", { scope: "lodging_only", amount_cents: 102500 })]]) });
    expect((await listReservationNotes(["res-old"], { stayTotalCents })).notes.get("res-old")!.consumption.state).toBe("pending");
  });

  it("nota de consumo é achada pela CONTA: conta movida de reserva continua emitida e não fica pendente na reserva nova", async () => {
    state.tables.stay_charges = [charge("res-new", ACCOUNT_A)];
    state.tables.nfce_documents = [nfce({ reservation_external_id: "res-old", account_id: ACCOUNT_A, amount_cents: 2500 })];
    const result = await listReservationNotes(["res-new"]);
    expect(result.notes.get("res-new")!.consumption).toMatchObject({ state: "issued", issuedCount: 1, amountCents: 2500, pendingCount: 0 });
  });

  it("hospedagem: avisa quando a nota emitida ficou diferente do valor atual da reserva", async () => {
    state.tables.stay_charges = [charge("res-total", ACCOUNT_A), charge("res-only", ACCOUNT_B)];
    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map([
      ["res-total", invoice("res-total", "issued", { scope: "total", amount_cents: 100000 })],
      ["res-only", invoice("res-only", "issued", { scope: "lodging_only", amount_cents: 100000 })],
      ["res-equal", invoice("res-equal", "issued", { scope: "lodging_only", amount_cents: 100000 })],
      ["res-draft", invoice("res-draft", "draft", { amount_cents: 100000 })],
    ]) });
    // total da estadia hoje, já com todo o consumo ativo
    const stayTotalCents = new Map([["res-total", 120000], ["res-only", 102500], ["res-equal", 100000], ["res-draft", 120000]]);
    const result = await listReservationNotes(["res-total", "res-only", "res-equal", "res-draft", "res-none"], { stayTotalCents });
    // nota antiga (com o consumo dentro) confere com tudo: entrou um extra de R$ 200 depois da emissão
    expect(result.notes.get("res-total")!.lodging).toMatchObject({ state: "issued", amountCents: 100000, expectedAmountCents: 120000, amountMismatch: true });
    // nota só de hospedagem não cobra o consumo que sai em nota de consumo: 102500 - 2500 = o valor emitido
    expect(result.notes.get("res-only")!.lodging).toMatchObject({ expectedAmountCents: 100000, amountMismatch: false });
    expect(result.notes.get("res-equal")!.lodging).toMatchObject({ amountMismatch: false });
    // só nota emitida é comparada
    expect(result.notes.get("res-draft")!.lodging).toMatchObject({ expectedAmountCents: 120000, amountMismatch: false });
    // sem o total informado, nada é afirmado
    const plain = await listReservationNotes(["res-total"]);
    expect(plain.notes.get("res-total")!.lodging.amountMismatch).toBeUndefined();
  });

  it("lê em lote: uma consulta por tabela a cada 100 reservas, sem consulta por reserva", async () => {
    await listReservationNotes(Array.from({ length: 40 }, (_, index) => `res-${index}`));
    expect(state.reads.filter(table => table === "nfce_documents")).toHaveLength(1);
    expect(state.reads.filter(table => table === "stay_charges")).toHaveLength(1);
    expect(state.listInvoices).toHaveBeenCalledTimes(1);
    state.reads = [];
    await listReservationNotes(Array.from({ length: 150 }, (_, index) => `res-${index}`));
    expect(state.reads.filter(table => table === "nfce_documents")).toHaveLength(2);
    expect(state.reads.filter(table => table === "properties")).toHaveLength(1);
  });

  it("reaproveita as notas de hospedagem que a página já leu e não toca no banco sem reservas", async () => {
    const invoices = { available: true, invoices: new Map([["res-1", invoice("res-1", "issued")]]) };
    const result = await listReservationNotes(["res-1"], { invoices: invoices as never });
    expect(result.notes.get("res-1")!.lodging.state).toBe("issued");
    expect(state.listInvoices).not.toHaveBeenCalled();
    state.reads = [];
    expect(await listReservationNotes([])).toMatchObject({ available: true, environment: "production" });
    expect(await listReservationNotes(["", "x".repeat(121)])).toMatchObject({ available: true });
    expect(state.reads).toHaveLength(0);
  });

  it("falha de leitura vira indisponível, nunca 'sem nota' ou 'sem consumo'", async () => {
    state.tables.stay_charges = [charge("res-1", ACCOUNT_A)];
    state.failing.add("nfce_documents");
    let result = await listReservationNotes(["res-1"]);
    expect(result).toMatchObject({ available: false, lodgingAvailable: true, consumptionAvailable: false });
    expect(result.notes.get("res-1")).toEqual({ lodging: { state: "pending" }, consumption: { state: "unavailable", ...NO_CONSUMPTION } });

    state.failing.clear();
    state.listInvoices.mockResolvedValue({ available: false, invoices: new Map() });
    result = await listReservationNotes(["res-1"]);
    expect(result).toMatchObject({ available: false, lodgingAvailable: false, consumptionAvailable: true });
    expect(result.notes.get("res-1")!.lodging).toEqual({ state: "unavailable" });
    // sem saber da nota de hospedagem não dá para dizer se o consumo já saiu nela
    expect(result.notes.get("res-1")!.consumption.state).toBe("unavailable");

    state.listInvoices.mockResolvedValue({ available: true, invoices: new Map() });
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect((await listReservationNotes(["res-1"])).consumptionAvailable).toBe(false);
  });

  it("página cortada pelo limite do servidor não é tratada como leitura completa", async () => {
    state.tables.stay_charges = [charge("res-1", ACCOUNT_A), charge("res-2", ACCOUNT_B)];
    state.truncated.set("stay_charges", 1);
    const result = await listReservationNotes(["res-1", "res-2"]);
    expect(result.consumptionAvailable).toBe(false);
    expect(result.notes.get("res-2")!.consumption.state).toBe("unavailable");
  });
});

describe("NFC-e emitidas pelo sistema", () => {
  beforeEach(() => {
    state.tables.nfce_documents = [
      nfce({ number: 10, reservation_reference: "QA01", created_at: "2026-11-10T12:00:00Z" }),
      nfce({ number: 11, reservation_reference: "QB02", account_id: ACCOUNT_B, status: "cancelled", cancelled_at: "2026-11-12T12:00:00Z", created_at: "2026-11-12T12:00:00Z" }),
      nfce({ number: 12, reservation_reference: "QC03", account_id: ACCOUNT_C, status: "rejected", ...unsent, rejection_code: "878", rejection_message: "Rejeição sintética", number_released_at: "2026-11-15T12:00:00Z", created_at: "2026-11-15T02:30:00Z" }),
      nfce({ number: 1, environment: "homologation", created_at: "2026-11-16T12:00:00Z" }),
      nfce({ number: 99, property_id: "other-property", created_at: "2026-11-17T12:00:00Z" }),
    ];
  });

  it("lista só o ambiente configurado e a propriedade, da mais recente para a mais antiga, sem o conteúdo cifrado", async () => {
    const result = await listNfceDocuments();
    expect(result).toMatchObject({ available: true, total: 3, page: 1, pageSize: 50 });
    expect(result.documents.map(document => document.number)).toEqual([12, 11, 10]);
    expect(result.documents[0]).toMatchObject({ status: "rejected", state: "rejected", rejectionCode: "878", numberReleased: true, accessKey: null });
    expect(result.documents[2]).toMatchObject({ state: "issued", amountCents: 1500, serviceFeeCents: 100, serviceFeeMode: "excluded", accountId: ACCOUNT_A });
    expect(JSON.stringify(result.documents)).not.toContain("sealed");
    expect((await listNfceDocuments({ environment: "all" })).total).toBe(4);
    expect((await listNfceDocuments({ environment: "homologation" })).documents.map(document => document.number)).toEqual([1]);
  });

  it("filtra por situação, conta, reserva, busca e dias no fuso da pousada", async () => {
    expect((await listNfceDocuments({ statuses: ["issued", "cancelled"] })).documents.map(document => document.number)).toEqual([11, 10]);
    expect((await listNfceDocuments({ accountId: ACCOUNT_B.toUpperCase() })).documents.map(document => document.number)).toEqual([11]);
    expect((await listNfceDocuments({ accountId: "not-a-uuid" })).documents).toEqual([]);
    expect((await listNfceDocuments({ reservationExternalId: "res-1" })).total).toBe(3);
    expect((await listNfceDocuments({ search: "11" })).documents.map(document => document.number)).toEqual([11]);
    expect((await listNfceDocuments({ search: " qc03 " })).documents.map(document => document.number)).toEqual([12]);
    expect((await listNfceDocuments({ search: "%,)(" })).total).toBe(3);
    // 15/11 02:30 UTC ainda é dia 14 na pousada
    expect((await listNfceDocuments({ from: "2026-11-12", to: "2026-11-14" })).documents.map(document => document.number)).toEqual([12, 11]);
    expect((await listNfceDocuments({ from: "2026-11-15" })).documents).toEqual([]);
    expect((await listNfceDocuments({ from: "2026-13-45" })).total).toBe(3);
  });

  it("pagina e informa o total", async () => {
    const page = await listNfceDocuments({ page: 2, pageSize: 2 });
    expect(page).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page.documents.map(document => document.number)).toEqual([10]);
    expect(await listNfceDocuments({ page: -1, pageSize: 100000 })).toMatchObject({ page: 1, pageSize: 50 });
  });

  it("falha de leitura devolve indisponível", async () => {
    state.failing.add("nfce_documents");
    expect(await listNfceDocuments()).toMatchObject({ available: false, documents: [], total: 0 });
  });

  it("busca uma nota pelo id sem aceitar id malformado nem nota de outra propriedade", async () => {
    const target = state.tables.nfce_documents[0];
    expect(await getNfceDocument(String(target.id).toUpperCase())).toMatchObject({ id: target.id, number: 10 });
    expect(await getNfceDocument(String(state.tables.nfce_documents[4].id))).toBeNull();
    state.reads = [];
    expect(await getNfceDocument("1 or 1=1")).toBeNull();
    expect(state.reads).toHaveLength(0);
    state.failing.add("nfce_documents");
    await expect(getNfceDocument(String(target.id))).rejects.toThrow("FISCAL_UNAVAILABLE");
  });

  it("versões de QR Code com nota de TESTE aceita pela SEFAZ: só homologação, com protocolo, lidas do XML autorizado", async () => {
    const KEY = "2".repeat(44);
    const sealedNote = (environment: "homologation" | "production", qr: string | null, overrides: Row = {}) => {
      const identity = { property_id: PROPERTY, environment, account_id: ACCOUNT_A, request_id: uuid() };
      const payload = { version: 1 as const, consumer: { cpf: null }, account: { id: ACCOUNT_A, version: 7, paidAt: null, paymentMethod: "pix", paidCents: 1600 },
        items: [], payments: [{ tPag: "20", amountCents: 1500 }],
        ...(qr === null ? {} : { nfeProcXml: `<nfeProc><NFe><infNFeSupl><qrCode><![CDATA[https://example.test/consultarNFCe.aspx?p=${KEY}|${qr}]]></qrCode></infNFeSupl></NFe></nfeProc>` }) };
      return nfce({ ...identity, sealed_payload: sealNfcePayload(payload, identity), ...overrides });
    };
    expect(await listAcceptedTestQrVersions()).toEqual({ available: true, versions: [] });
    state.tables.nfce_documents = [
      sealedNote("homologation", "2|2|1|abcdef"),                                    // teste aceito com QR versão 2
      sealedNote("homologation", "3|2", { status: "cancelled" }),                    // teste aceito com QR versão 3 e depois cancelado: a SEFAZ aceitou
      sealedNote("production", "4|1"),                                               // nota de verdade não é prova de teste
      sealedNote("homologation", "5|2", { status: "rejected", protocol: null }),     // recusada não prova nada
      sealedNote("homologation", "6|2", { status: "unknown", protocol: null }),      // sem resposta não prova nada
      sealedNote("homologation", null),                                              // sem o XML autorizado guardado
      { ...sealedNote("homologation", "7|2"), account_id: ACCOUNT_B },               // conteúdo que não abre é ignorado
    ];
    expect(await listAcceptedTestQrVersions()).toEqual({ available: true, versions: ["2", "3"] });
    state.failing.add("nfce_documents");
    expect(await listAcceptedTestQrVersions()).toEqual({ available: false, versions: [] });
  });

  it("abre o conteúdo cifrado só da própria linha", async () => {
    const identity = { property_id: PROPERTY, environment: "production" as const, account_id: ACCOUNT_A, request_id: uuid() };
    const payload = { version: 1 as const, consumer: { cpf: "52998224725" }, account: { id: ACCOUNT_A, version: 7, paidAt: null, paymentMethod: "pix", paidCents: 1600 },
      items: [], payments: [{ tPag: "17", amountCents: 1500 }], nfeProcXml: "<nfeProc>synthetic</nfeProc>" };
    const row = nfce({ ...identity, sealed_payload: sealNfcePayload(payload, identity) });
    state.tables.nfce_documents = [row];
    const opened = await getNfceDocumentPayload(String(row.id));
    expect(opened?.document.id).toBe(row.id);
    expect(opened?.payload).toEqual(payload);
    expect(String(row.sealed_payload)).not.toContain("52998224725");
    // o mesmo conteúdo colado em outra conta não abre
    state.tables.nfce_documents = [{ ...row, account_id: ACCOUNT_B }];
    await expect(getNfceDocumentPayload(String(row.id))).rejects.toThrow("FISCAL_PAYLOAD_INVALID");
    expect(await getNfceDocumentPayload(uuid())).toBeNull();
  });

  it("lista o histórico da nota do mais recente para o mais antigo", async () => {
    const document = String(state.tables.nfce_documents[0].id);
    state.tables.nfce_document_events = [
      { property_id: PROPERTY, document_id: document, status: "submitting", revision: 1, actor: "synthetic-actor", rejection_code: null, rejection_message: null, protocol: null, created_at: "2026-11-10T12:00:00Z" },
      { property_id: PROPERTY, document_id: document, status: "issued", revision: 3, actor: "synthetic-actor", rejection_code: null, rejection_message: null, protocol: "1".repeat(15), created_at: "2026-11-10T12:00:09Z" },
      { property_id: PROPERTY, document_id: uuid(), status: "rejected", revision: 2, actor: "other", rejection_code: "1", rejection_message: "x", protocol: null, created_at: "2026-11-10T12:00:09Z" },
    ];
    expect((await listNfceDocumentEvents(document)).map(event => [event.revision, event.status])).toEqual([[3, "issued"], [1, "submitting"]]);
    expect(await listNfceDocumentEvents("invalid")).toEqual([]);
  });
});

describe("documentos recebidos", () => {
  beforeEach(() => {
    state.tables.fiscal_dfe_documents = [
      dfe({ issuer_name: "Distribuidora Atlântica", amount_cents: 50000, issued_at: "2026-11-05T10:00:00-03:00" }),
      dfe({ issuer_name: "Mercado Sintético", issuer_document: "11444777000161", amount_cents: 9000, issued_at: "2026-11-20T10:00:00-03:00", kind: "summary", schema_name: "resNFe_v1.01.xsd" }),
      dfe({ issuer_name: "Mercado Sintético", issuer_document: "11444777000161", amount_cents: 7000, issued_at: "2026-10-31T23:30:00-03:00", situation: "cancelled" }),
      dfe({ issuer_name: "Resumo Superado", kind: "summary", is_current: false, issued_at: "2026-11-21T10:00:00-03:00" }),
      dfe({ kind: "event", situation: null, event_type: "110111", event_description: "Cancelamento", cancels_document: true, amount_cents: null, issued_at: "2026-11-22T10:00:00-03:00" }),
      dfe({ source: "cte", model: "57", issuer_name: "Transportadora Sintética", taker_document: "11222333000181", company_roles: ["taker"], issued_at: null }),
    ];
  });

  it("lista uma linha por nota, sem resumo superado nem evento, da mais recente para a mais antiga", async () => {
    const result = await listDfeDocuments({ source: "nfe" });
    expect(result).toMatchObject({ available: true, total: 3 });
    expect(result.documents.map(document => document.issuerName)).toEqual(["Mercado Sintético", "Distribuidora Atlântica", "Mercado Sintético"]);
    expect(result.documents[0]).toMatchObject({ kind: "summary", hasFullXml: false, current: true, amountCents: 9000, situation: "authorized" });
    expect(result.documents[1]).toMatchObject({ kind: "full", hasFullXml: true, companyRoles: ["recipient"] });
    expect(JSON.stringify(result.documents)).not.toContain("payload");
    const freight = await listDfeDocuments({ source: "cte" });
    expect(freight.documents).toHaveLength(1);
    expect(freight.documents[0]).toMatchObject({ source: "cte", model: "57", issuedAt: null, takerDocument: "11222333000181" });
  });

  it("filtra por mês, fornecedor, valor, situação e busca", async () => {
    const names = async (filters: Parameters<typeof listDfeDocuments>[0]) => (await listDfeDocuments(filters)).documents.map(document => `${document.issuerName}:${document.amountCents}`);
    expect(await names({ source: "nfe", month: "2026-11" })).toEqual(["Mercado Sintético:9000", "Distribuidora Atlântica:50000"]);
    expect(await names({ source: "nfe", month: "2026-10" })).toEqual(["Mercado Sintético:7000"]);
    expect(await names({ source: "nfe", month: "2026-1" })).toHaveLength(3);
    expect(await names({ source: "nfe", issuerDocument: "11.444.777/0001-61" })).toEqual(["Mercado Sintético:9000", "Mercado Sintético:7000"]);
    expect(await names({ source: "nfe", minAmountCents: 8000, maxAmountCents: 20000 })).toEqual(["Mercado Sintético:9000"]);
    expect(await names({ source: "nfe", situation: "cancelled" })).toEqual(["Mercado Sintético:7000"]);
    expect(await names({ source: "nfe", search: "atlântica" })).toEqual(["Distribuidora Atlântica:50000"]);
    expect(await names({ source: "nfe", search: "11.444.777" })).toEqual(["Mercado Sintético:9000", "Mercado Sintético:7000"]);
    expect(await names({ source: "nfe", kind: "full" })).toEqual(["Distribuidora Atlântica:50000", "Mercado Sintético:7000"]);
    const events = await listDfeDocuments({ source: "nfe", kind: "event" });
    expect(events.documents.map(document => document.eventType)).toEqual(["110111"]);
  });

  it("pagina, recusa fonte desconhecida e sinaliza falha de leitura", async () => {
    expect(await listDfeDocuments({ source: "nfe" }, { page: 2, pageSize: 2 })).toMatchObject({ total: 3, page: 2, pageSize: 2, documents: [expect.objectContaining({ amountCents: 7000 })] });
    expect(await listDfeDocuments({ source: "nfse" as never })).toMatchObject({ available: false, documents: [] });
    state.failing.add("fiscal_dfe_documents");
    expect(await listDfeDocuments({ source: "nfe" })).toMatchObject({ available: false, total: 0 });
  });

  it("abre o XML original cifrado e confere a integridade", async () => {
    const xml = Buffer.from("<nfeProc><NFe><infNFe Id=\"NFe-sintetica\"/></NFe></nfeProc>");
    const archiveKey = Buffer.alloc(32, 2);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", archiveKey, iv);
    const ciphertext = Buffer.concat([cipher.update(gzipSync(xml)), cipher.final()]);
    const row = dfe({ payload_sha256: createHash("sha256").update(xml).digest("hex"), payload_ciphertext: ciphertext.toString("base64"),
      payload_iv: iv.toString("base64"), payload_tag: cipher.getAuthTag().toString("base64") });
    state.tables.fiscal_dfe_documents = [row];
    const opened = await getDfeDocumentXml(String(row.id));
    expect(opened?.xml.equals(xml)).toBe(true);
    expect(opened?.document).toMatchObject({ id: row.id, hasFullXml: true });
    expect(await getDfeDocument(String(row.id))).toMatchObject({ id: row.id, nsu: row.nsu });
    expect(await getDfeDocument("invalid")).toBeNull();
    expect(await getDfeDocumentXml(uuid())).toBeNull();

    state.tables.fiscal_dfe_documents = [{ ...row, payload_sha256: "b".repeat(64) }];
    await expect(getDfeDocumentXml(String(row.id))).rejects.toThrow("FISCAL_PAYLOAD_INVALID");
    vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", Buffer.alloc(32, 3).toString("base64"));
    state.tables.fiscal_dfe_documents = [row];
    await expect(getDfeDocumentXml(String(row.id))).rejects.toThrow("FISCAL_PAYLOAD_INVALID");
    vi.stubEnv("FISCAL_ARCHIVE_KEY_BASE64", "");
    await expect(getDfeDocumentXml(String(row.id))).rejects.toThrow("FISCAL_ARCHIVE_KEY_MISSING");
  });
});

describe("situação da coleta por fonte", () => {
  const now = new Date("2026-11-29T15:00:00Z");
  const cursor = (source: string, overrides: Row = {}): Row => ({ property_id: PROPERTY, source, ult_nsu: "000000000000050", max_nsu: "000000000000090",
    blocked_until: null, last_checked_at: null, last_status: null, last_status_code: null, last_message: null, gaps: [], running_since: null, ...overrides });

  it("devolve sempre NFS-e, NF-e e CT-e; fonte nunca coletada já pode rodar", async () => {
    const statuses = await getDfeSourceStatuses(now);
    expect(statuses.map(status => status.source)).toEqual(["nfse", "nfe", "cte"]);
    expect(statuses.map(status => status.label)).toEqual(["Notas de serviço (NFS-e)", "Notas de compra (NF-e)", "Fretes (CT-e)"]);
    for (const status of statuses) expect(status).toMatchObject({ available: true, lastCheckedAt: null, nextAllowedAt: null, running: false, due: true });
  });

  it("respeita o bloqueio da SEFAZ, o intervalo de 65 minutos e a execução em andamento", async () => {
    state.tables.fiscal_adn_cursors = [{ property_id: PROPERTY, environment: "production", last_nsu: 321, last_checked_at: "2026-11-29T14:30:00Z" },
      { property_id: PROPERTY, environment: "restricted", last_nsu: 5, last_checked_at: "2026-11-29T14:59:00Z" }];
    state.tables.fiscal_dfe_cursors = [
      cursor("nfe", { last_checked_at: "2026-11-29T13:00:00Z", last_status: "blocked", last_status_code: "656", last_message: "Consumo indevido",
        blocked_until: "2026-11-29T15:40:00Z", gaps: [{ from: "000000000000010", to: "000000000000012" }] }),
      cursor("cte", { last_checked_at: "2026-11-29T10:00:00Z", last_status: "ok", running_since: "2026-11-29T14:58:00Z", blocked_until: "2026-11-29T11:05:00Z" }),
    ];
    const [nfse, nfe, cte] = await getDfeSourceStatuses(now);
    expect(nfse).toMatchObject({ lastCheckedAt: "2026-11-29T14:30:00Z", ultNsu: "321", maxNsu: null, nextAllowedAt: "2026-11-29T15:35:00.000Z", due: false });
    expect(nfe).toMatchObject({ lastStatus: "blocked", lastStatusCode: "656", blockedUntil: "2026-11-29T15:40:00Z", nextAllowedAt: "2026-11-29T15:40:00Z",
      ultNsu: "000000000000050", maxNsu: "000000000000090", pendingGaps: 1, due: false });
    expect(cte).toMatchObject({ running: true, runningSince: "2026-11-29T14:58:00Z", blockedUntil: null, nextAllowedAt: null, due: false });
  });

  it("execução parada há mais de 10 minutos não segura a fonte; passados 65 minutos a coleta volta a ser devida", async () => {
    state.tables.fiscal_dfe_cursors = [cursor("nfe", { last_checked_at: "2026-11-29T13:50:00Z", running_since: "2026-11-29T14:40:00Z" }),
      cursor("nfse", { last_checked_at: "2026-11-29T14:50:00Z", last_status: "empty" })];
    const [nfse, nfe] = await getDfeSourceStatuses(now);
    expect(nfe).toMatchObject({ running: false, runningSince: null, nextAllowedAt: null, due: true });
    expect(nfse).toMatchObject({ lastCheckedAt: "2026-11-29T14:50:00Z", lastStatus: "empty", due: false });
  });

  it("tabela nova ainda ausente deixa NF-e e CT-e indisponíveis sem derrubar a NFS-e", async () => {
    state.failing.add("fiscal_dfe_cursors");
    const [nfse, nfe, cte] = await getDfeSourceStatuses(now);
    expect(nfse).toMatchObject({ available: true, due: true });
    expect(nfe).toMatchObject({ available: false, due: false });
    expect(cte).toMatchObject({ available: false, due: false });
    vi.stubEnv("SUPABASE_URL", "");
    expect((await getDfeSourceStatuses(now)).every(status => !status.available && !status.due)).toBe(true);
  });
});

describe("vínculo de produtos", () => {
  const product = (overrides: Row = {}): Row => ({ property_id: PROPERTY, category: "minibar", product_id: uuid(), catalog_version: "2026-11-08",
    catalog_source_row: 7, product_name: "Água sem gás", status: "approved", revision: 1, actor: "synthetic-actor", note: null, updated_at: "2026-11-20T12:00:00Z", ...overrides });

  it("por padrão só entrega vínculos aprovados; removidos só quando pedidos", async () => {
    state.tables.fiscal_product_map = [product(), product({ category: "pool_bar", catalog_source_row: 31, status: "removed", revision: 2 }),
      product({ property_id: "other-property" })];
    const approved = await listProductMap();
    expect(approved.available).toBe(true);
    expect(approved.entries).toEqual([expect.objectContaining({ category: "minibar", catalogSourceRow: 7, catalogVersion: "2026-11-08", status: "approved", revision: 1 })]);
    expect((await listProductMap({ includeRemoved: true })).entries.map(entry => entry.status)).toEqual(["approved", "removed"]);
  });

  it("falha de leitura nunca vira lista vazia confiável", async () => {
    state.failing.add("fiscal_product_map");
    expect(await listProductMap()).toEqual({ available: false, entries: [] });
  });
});

describe("cliente das notas de consumo para o cartão (documento mascarado e nome)", () => {
  // Documentos de exemplo dos manuais do dígito verificador; nomes inventados.
  const CPF = "11144477735";
  const CNPJ = "11444777000161";
  const sealedNote = (consumer: Row | null, overrides: Row = {}) => {
    const identity = { property_id: PROPERTY, environment: "production" as const, account_id: ACCOUNT_A, request_id: uuid() };
    const payload = { version: 1 as const, consumer: consumer ?? { cpf: null }, account: { id: ACCOUNT_A, version: 7, paidAt: null, paymentMethod: "pix", paidCents: 1600 },
      items: [], payments: [{ tPag: "17", amountCents: 1500 }], nfeProcXml: "<nfeProc>synthetic</nfeProc>" };
    return nfce({ ...identity, consumer_identified: consumer !== null, sealed_payload: sealNfcePayload(payload as never, identity), ...overrides });
  };

  it("devolve o CPF ou o CNPJ mascarado e o nome, e nunca o documento inteiro", async () => {
    const company = sealedNote({ cpf: null, cnpj: CNPJ, name: "EMPRESA SINTETICA DE TESTES LTDA" });
    const person = sealedNote({ cpf: CPF, name: "Hóspede Sintético" });
    const legacy = sealedNote({ cpf: CPF });
    const anonymous = sealedNote(null);
    state.tables.nfce_documents = [company, person, legacy, anonymous];
    const consumers = await listNfceConsumers([String(company.id), String(person.id).toUpperCase(), String(legacy.id), String(anonymous.id)]);
    expect(Object.fromEntries(consumers)).toEqual({
      [String(company.id)]: { kind: "cnpj", documentMasked: "**.444.777/0001-**", name: "EMPRESA SINTETICA DE TESTES LTDA" },
      [String(person.id)]: { kind: "cpf", documentMasked: "***.444.777-**", name: "Hóspede Sintético" },
      // nota gravada antes de existir CNPJ e nome: só o CPF
      [String(legacy.id)]: { kind: "cpf", documentMasked: "***.444.777-**", name: null },
    });
    const text = JSON.stringify([...consumers]);
    expect(text).not.toContain(CPF);
    expect(text).not.toContain(CNPJ);
  });

  it("só lê o que foi pedido, da própria pousada, e ignora id fora do formato sem tocar no banco", async () => {
    const mine = sealedNote({ cpf: CPF, name: "Hóspede Sintético" });
    const notAsked = sealedNote({ cpf: CPF, name: "Outro Hóspede Sintético" });
    const foreign = sealedNote({ cpf: CPF, name: "Hóspede de Outra Pousada" }, { property_id: "0d9f1d2c-0000-4000-8000-000000000099" });
    state.tables.nfce_documents = [mine, notAsked, foreign];
    expect([...(await listNfceConsumers([String(mine.id), String(foreign.id), String(mine.id)])).keys()]).toEqual([String(mine.id)]);
    state.reads = [];
    expect((await listNfceConsumers([])).size).toBe(0);
    expect((await listNfceConsumers(["1 or 1=1", "", "abc"])).size).toBe(0);
    expect(state.reads).toHaveLength(0);
  });

  it("conteúdo que não abre, leitura que falha ou nota sem cliente: fica de fora, sem derrubar nada", async () => {
    const good = sealedNote({ cpf: null, cnpj: CNPJ });
    // o conteúdo de uma nota colado em outra conta não abre
    const tampered: Row = { ...sealedNote({ cpf: CPF, name: "Hóspede Sintético" }), account_id: ACCOUNT_B };
    const garbage = sealedNote({ cpf: CPF }, { sealed_payload: "sealed" });
    // marcada como identificada, mas o conteúdo não tem documento válido
    const empty = sealedNote({ cpf: "123" });
    state.tables.nfce_documents = [good, tampered, garbage, empty];
    const consumers = await listNfceConsumers([good, tampered, garbage, empty].map(row => String(row.id)));
    expect(Object.fromEntries(consumers)).toEqual({ [String(good.id)]: { kind: "cnpj", documentMasked: "**.444.777/0001-**", name: null } });
    state.failing.add("nfce_documents");
    expect((await listNfceConsumers([String(good.id)])).size).toBe(0);
    state.failing.clear();
    vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", "");
    expect((await listNfceConsumers([String(good.id)])).size).toBe(0);
    vi.stubEnv("SUPABASE_URL", "");
    expect((await listNfceConsumers([String(good.id)])).size).toBe(0);
  });
});
