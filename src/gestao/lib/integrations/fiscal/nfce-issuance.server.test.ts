import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
// O que a regra "o consumo nunca entra na hospedagem" acrescentou: consumo lançado à mão, lista real de produtos e
// o valor de hoje da nota só de hospedagem (para reconhecer nota antiga que levou consumo dentro).
const extra = vi.hoisted(() => ({
  manualCharge: null as Record<string, unknown> | null, manualUnavailable: false,
  products: [] as Record<string, unknown>[], productsUnavailable: false,
  lodgingOnlyToday: null as number | null, editorReads: 0,
  /** O que a leitura da nota de hospedagem diz que a nota antiga levou (oldLodgingNoteCoverage). */
  oldLodgingNote: { kind: "none" } as { kind: "none" } | { kind: "covers"; keys: string[] } | { kind: "check" },
  /** R5: recebido na reserva do consumo lançado à mão; null = o valor inteiro (toda recebida). */
  manualDistributed: null as number | null,
}));
const state = vi.hoisted(() => ({
  docs: [] as Record<string, unknown>[],
  events: [] as { id: string; status: string; revision: number }[],
  lastNumber: 0,
  /** A leitura do contador da série (gestao.nfce_numbering) falha. */
  numberingUnavailable: false,
  failRpc: null as null | ((name: string, args: Record<string, unknown>) => string | null),
  bill: null as Record<string, unknown> | null,
  billUnavailable: false,
  /** Roda antes de cada reconferência da versão (instante de enviar). */
  beforeRecheck: null as null | (() => void),
  links: [] as Record<string, unknown>[],
  linksAvailable: true,
  charges: [] as Record<string, unknown>[],
  reviews: [] as Record<string, unknown>[],
  exclusions: [] as Record<string, unknown>[],
  /** Notas de hospedagem (NFS-e) por reserva, como listInvoices devolve. */
  invoices: { available: true, invoices: new Map<string, Record<string, unknown>>() },
  invoiceReads: 0,
  clearMap: vi.fn(),
  core: {
    buildNfceXml: vi.fn(), signNfceXml: vi.fn(), buildQrCodeUrl: vi.fn(), appendSupplement: vi.fn(), authorizeNfce: vi.fn(),
    queryNfceProtocol: vi.fn(), nfceServiceStatus: vi.fn(), buildCancelEvent: vi.fn(), signCancelEvent: vi.fn(), sendCancelEvent: vi.fn(), buildNfeProc: vi.fn(),
    renderDanfeNfcePdf: vi.fn(),
  },
  clock: 0,
  /** O que listAcceptedTestQrVersions devolve: por padrão já existe nota de teste aceita com QR Code versão 3. */
  testProof: { available: true, versions: ["3"] },
}));

// ---------------------------------------------------------------------------------------------------------------
// Banco em memória com as MESMAS regras das funções de supabase/gestao/04-gestao-notas-fiscais.sql
// (reserve_nfce_document e transition_nfce_document), para o teste provar a máquina de estados de verdade.
// ---------------------------------------------------------------------------------------------------------------
vi.mock("@supabase/supabase-js", () => {
  const LIVE = ["submitting", "unknown", "issued"];
  const fail = (code: string) => ({ data: null, error: { message: code } });
  const stamp = () => new Date(Date.UTC(2026, 10, 20, 12, 0, 0) + (state.clock += 1000)).toISOString();
  const reserve = (args: Row) => {
    const snapshot = args.snapshot as Row;
    const existing = state.docs.find(doc => doc.property_id === args.target_property && doc.request_id === args.request_key);
    if (existing) {
      if (existing.environment !== args.target_environment || existing.series !== args.target_series || existing.account_id !== snapshot.account_id
        || existing.items_hash !== snapshot.items_hash) return fail("NFCE_REQUEST_REUSED");
      return { data: structuredClone(existing), error: null };
    }
    if (state.docs.some(doc => doc.environment === args.target_environment && doc.account_id === snapshot.account_id && LIVE.includes(String(doc.status))))
      return fail("NFCE_ACCOUNT_BUSY");
    const released = state.docs.filter(doc => doc.environment === args.target_environment && doc.series === args.target_series && doc.number_released_at
      && !state.docs.some(other => other.environment === doc.environment && other.series === doc.series && other.number === doc.number && !other.number_released_at))
      .map(doc => Number(doc.number)).sort((a, b) => a - b)[0];
    if (released !== undefined) {
      const attempts = state.docs.filter(doc => doc.environment === args.target_environment && doc.series === args.target_series && Number(doc.number) === released
        && doc.number_released_at && doc.transmission_started_at && doc.rejection_code !== "NOT_SENT").length;
      if (attempts >= 3) return fail(`NFCE_NUMBER_REVIEW:${released}`);
    }
    const number = released ?? (state.lastNumber += 1);
    const now = stamp();
    const created: Row = {
      id: `d0000000-0000-4000-8000-${String(state.docs.length + 1).padStart(12, "0")}`, property_id: args.target_property, environment: args.target_environment,
      series: args.target_series, number, access_key: null, account_id: snapshot.account_id, reservation_external_id: snapshot.reservation_external_id,
      reservation_reference: snapshot.reservation_reference, status: "submitting", revision: 1, amount_cents: snapshot.amount_cents,
      service_fee_cents: snapshot.service_fee_cents, service_fee_mode: snapshot.service_fee_mode, item_count: snapshot.item_count, items_hash: snapshot.items_hash,
      account_version: snapshot.account_version, consumer_identified: snapshot.consumer_identified, sealed_payload: snapshot.sealed_payload,
      transmission_started_at: null, rejection_code: null, rejection_message: null, protocol: null, issued_at: null, cancelled_at: null,
      cancellation_protocol: null, cancellation_reason: null, number_released_at: null, actor: args.actor_name, request_id: args.request_key,
      created_at: now, updated_at: now,
    };
    state.docs.push(created);
    state.events.push({ id: String(created.id), status: "submitting", revision: 1 });
    return { data: structuredClone(created), error: null };
  };
  const transition = (args: Row) => {
    const changes = args.changes as Row;
    const allowed = ["sealed_payload", "access_key", "transmission_started", "protocol", "issued_at", "rejection_code", "rejection_message",
      "release_number", "cancelled_at", "cancellation_protocol", "cancellation_reason"];
    if (Object.keys(changes).some(key => !allowed.includes(key))
      || ("access_key" in changes && !/^\d{44}$/.test(String(changes.access_key)))
      || ("protocol" in changes && !/^\d{15}$/.test(String(changes.protocol)))
      || ("cancellation_protocol" in changes && !/^\d{15}$/.test(String(changes.cancellation_protocol)))
      || ("issued_at" in changes && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(changes.issued_at)))
      || ("cancelled_at" in changes && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(changes.cancelled_at)))
      || ("rejection_code" in changes && (String(changes.rejection_code).length < 1 || String(changes.rejection_code).length > 40))
      || ("rejection_message" in changes && (String(changes.rejection_message).length < 1 || String(changes.rejection_message).length > 500))
      || ("cancellation_reason" in changes && (String(changes.cancellation_reason).length < 15 || String(changes.cancellation_reason).length > 255))
      || ("sealed_payload" in changes && String(changes.sealed_payload).length < 40)) return fail("NFCE_INPUT_INVALID");
    const current = state.docs.find(doc => doc.id === args.target_document && doc.property_id === args.target_property);
    if (!current) return fail("NFCE_NOT_FOUND");
    if (current.revision !== args.expected_revision) return fail("NFCE_CHANGED");
    const next = String(args.next_status);
    const has = (key: string) => key in changes;
    let release = false;
    if (next === "submitting") {
      if (current.status !== "submitting" || current.transmission_started_at || !has("access_key") || !has("sealed_payload") || changes.transmission_started !== true)
        return fail("NFCE_TRANSITION_INVALID");
    } else if (next === "unknown") {
      if (!["submitting", "unknown"].includes(String(current.status)) || !current.transmission_started_at) return fail("NFCE_TRANSITION_INVALID");
    } else if (next === "issued") {
      if (current.status === "issued") { if (!has("sealed_payload")) return fail("NFCE_TRANSITION_INVALID"); }
      else if (!["submitting", "unknown"].includes(String(current.status)) || !current.transmission_started_at || !has("protocol") || !has("issued_at") || !has("sealed_payload"))
        return fail("NFCE_TRANSITION_INVALID");
    } else if (next === "rejected") {
      if (current.status === "rejected") {
        if (current.number_released_at || changes.release_number !== true) return fail("NFCE_TRANSITION_INVALID");
        release = true;
      } else {
        if (!["submitting", "unknown"].includes(String(current.status)) || !has("rejection_code") || !has("rejection_message")) return fail("NFCE_TRANSITION_INVALID");
        release = !current.transmission_started_at || changes.release_number === true;
      }
    } else if (next === "cancelled") {
      if (current.status === "cancelled") {
        if (!has("sealed_payload") || has("cancelled_at") || has("cancellation_protocol") || has("cancellation_reason")) return fail("NFCE_TRANSITION_INVALID");
      } else if (current.status !== "issued" || !has("cancelled_at") || !has("sealed_payload")) return fail("NFCE_TRANSITION_INVALID");
    } else return fail("NFCE_INPUT_INVALID");
    const now = stamp();
    const wasIssued = current.status === "issued";
    const wasCancelled = current.status === "cancelled";
    Object.assign(current, {
      status: next, revision: Number(current.revision) + 1, actor: args.actor_name, updated_at: now,
      sealed_payload: changes.sealed_payload ?? current.sealed_payload,
      access_key: next === "submitting" ? changes.access_key : current.access_key,
      transmission_started_at: next === "submitting" ? now : current.transmission_started_at,
      protocol: next === "issued" && !wasIssued ? changes.protocol : current.protocol,
      issued_at: next === "issued" && !wasIssued ? changes.issued_at : current.issued_at,
      rejection_code: next === "rejected" ? current.rejection_code ?? changes.rejection_code : null,
      rejection_message: next === "rejected" ? current.rejection_message ?? changes.rejection_message : null,
      number_released_at: release ? now : current.number_released_at,
      cancelled_at: wasCancelled ? current.cancelled_at : next === "cancelled" ? changes.cancelled_at : null,
      cancellation_protocol: wasCancelled ? current.cancellation_protocol : next === "cancelled" ? changes.cancellation_protocol ?? null : null,
      cancellation_reason: wasCancelled ? current.cancellation_reason : next === "cancelled" ? changes.cancellation_reason ?? null : null,
    });
    state.events.push({ id: String(current.id), status: next, revision: Number(current.revision) });
    return { data: structuredClone(current), error: null };
  };
  return { createClient: () => ({
    rpc: async (name: string, args: Row) => {
      // cada chamada cede a vez, como uma ida real ao banco: é o que deixa dois cliques se cruzarem no teste
      await Promise.resolve();
      const forced = state.failRpc?.(name, args);
      if (forced) return fail(forced);
      return name === "reserve_nfce_document" ? reserve(args) : name === "transition_nfce_document" ? transition(args) : fail("unknown function");
    },
    from: (table: string) => {
      const filters: ((row: Row) => boolean)[] = [];
      let maximum: number | null = null;
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return query; },
        is: (column: string, value: unknown) => { filters.push(row => (row[column] ?? null) === value); return query; },
        not: (column: string, operator: string, value: unknown) => {
          filters.push(row => operator === "is" ? (row[column] ?? null) !== value
            : row[column] !== null && row[column] !== undefined && !String(value).replace(/[()]/g, "").split(",").includes(String(row[column])));
          return query;
        },
        gte: (column: string, value: unknown) => { filters.push(row => String(row[column]) >= String(value)); return query; },
        in: (column: string, values: unknown[]) => { filters.push(row => values.includes(row[column])); return query; },
        order: () => query,
        limit: (value: number) => { maximum = value; return query; },
        single: async () => table === "properties" ? { data: { id: "property-synthetic" }, error: null } : { data: null, error: { message: "unexpected" } },
        maybeSingle: async () => {
          // contador da série (números pulados e tentativas liberadas): lido só pela trava do CNPJ
          if (table === "nfce_numbering") return state.numberingUnavailable ? { data: null, error: { message: "synthetic failure" } }
            : { data: { retired_numbers: [], retry_grants: {} }, error: null };
          if (table !== "nfce_documents") return { data: null, error: { message: "unexpected" } };
          const found = state.docs.find(doc => filters.every(filter => filter(doc)));
          return { data: found ? structuredClone(found) : null, error: null };
        },
        // lista (notas recusadas com número ainda preso), da mais antiga para a mais recente
        then: (resolve: (value: { data: Row[] | null; error: { message: string } | null; count?: number }) => unknown) => {
          if (table !== "nfce_documents") return Promise.resolve({ data: null, error: { message: "unexpected" } }).then(resolve);
          const rows = state.docs.filter(doc => filters.every(filter => filter(doc))).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
          return Promise.resolve({ data: structuredClone(maximum === null ? rows : rows.slice(0, maximum)), error: null, count: rows.length }).then(resolve);
        },
      };
      return query;
    },
  }) };
});

vi.mock("@/gestao/lib/integrations/consumos/consumption-raw-lines.server", () => ({
  readRawConsumptionBill: async () => state.billUnavailable ? { state: "unavailable", issue: "database_error" }
    : state.bill ? { state: "ready", bill: structuredClone(state.bill) } : { state: "not_found" },
  readConsumptionBillVersion: async () => {
    state.beforeRecheck?.();
    return state.billUnavailable ? { state: "unavailable", issue: "database_error" }
      : state.bill ? { state: "ready", version: state.bill.version, status: state.bill.status } : { state: "not_found" };
  },
  // Lista real de produtos do frigobar e do bar (para o consumo lançado à mão).
  listConsumptionProducts: async () => extra.productsUnavailable ? { state: "unavailable", issue: "database_error" }
    : { state: "ready", products: structuredClone(extra.products) },
}));
vi.mock("@/gestao/lib/integrations/consumos/consumption-charge.server", () => ({
  listImportedConsumptionCharges: async () => ({ state: "connected", charges: structuredClone(state.charges) }),
  // Consumo lançado à mão na reserva (não tem conta no aplicativo): lido pelo id da cobrança.
  getManualConsumptionCharge: async (id: string) => extra.manualUnavailable ? { state: "unavailable" }
    : { state: "connected", charge: extra.manualCharge && extra.manualCharge.chargeId === id ? structuredClone(extra.manualCharge) : null } }));
// R5: o recebido do consumo lançado à mão, pela mesma cobrança da leitura acima.
vi.mock("./consumption-receipts.server", () => ({
  readManualChargeReceipt: async (id: string) => extra.manualUnavailable ? { state: "unavailable" } : { state: "connected",
    charge: extra.manualCharge && extra.manualCharge.chargeId === id ? { status: extra.manualCharge.status, amountCents: extra.manualCharge.amountCents,
      distributedCents: extra.manualDistributed ?? extra.manualCharge.amountCents, reservationExternalId: extra.manualCharge.reservationExternalId } : null } }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-review.server", () => ({
  listConsumptionReviews: async () => ({ state: "connected", reviews: structuredClone(state.reviews) }),
  listConsumptionExclusions: async () => ({ state: "connected", exclusions: structuredClone(state.exclusions) }) }));
vi.mock("@/gestao/lib/reservations/reservation-map-response-cache.server", () => ({ clearReservationMapResponseCache: () => state.clearMap() }));
vi.mock("./nfce-core.server", () => ({ loadNfceCore: async () => state.core }));
vi.mock("./invoice.server", () => ({ listInvoices: async () => { state.invoiceReads += 1; return state.invoices; },
  // Só é lido quando a nota só de hospedagem PODE ser antiga (texto e data gravados nela): o que ela levou.
  getInvoiceEditor: async () => {
    extra.editorReads += 1;
    if (extra.lodgingOnlyToday === null) throw new Error("SOURCE_UNAVAILABLE");
    return { current: { amountCents: extra.lodgingOnlyToday }, oldLodgingNote: structuredClone(extra.oldLodgingNote) };
  } }));
// As leituras da Base, em cima do mesmo banco em memória (a abertura do conteúdo cifrado é a de verdade).
vi.mock("./notes-read.server", async () => {
  const { nfceDocumentFromRow } = await import("./notes-contract");
  const { unsealNfcePayload } = await import("./nfce/sealed-payload.server");
  return {
    // Versões de QR Code com nota de teste aceita pela SEFAZ (a leitura de verdade é testada em notes-read.server.test.ts).
    listAcceptedTestQrVersions: async () => structuredClone(state.testProof),
    nfceReadEnvironment: () => process.env.FISCAL_NFCE_ENVIRONMENT === "homologation" ? "homologation" : "production",
    listProductMap: async () => ({ available: state.linksAvailable, entries: structuredClone(state.links) }),
    listNfceDocuments: async (filters: { environment?: string; accountId?: string; statuses?: string[] }) => {
      const documents = state.docs.filter(doc => (!filters.environment || doc.environment === filters.environment)
        && (!filters.accountId || doc.account_id === filters.accountId) && (!filters.statuses || filters.statuses.includes(String(doc.status))))
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(doc => nfceDocumentFromRow(structuredClone(doc) as never));
      return { available: true, documents, total: documents.length, page: 1, pageSize: 50 };
    },
    getNfceDocumentPayload: async (id: string) => {
      const row = state.docs.find(doc => doc.id === id);
      return row ? { document: nfceDocumentFromRow(structuredClone(row) as never), payload: unsealNfcePayload(structuredClone(row) as never) } : null;
    },
  };
});

import { SYNTHETIC_CNPJ } from "./certificate.test-fixture";
import {
  NfceError, cancelNfce, clearAcceptedTestNotes, clearNfceServiceStatusCache, getNfcePdf, getNfceServiceStatus, getNfceXml, issueNfce, nfceErrorMessage, previewNfce, queryNfce, serviceFeeNote,
} from "./nfce-issuance.server";
import { unsealNfcePayload } from "./nfce/sealed-payload.server";
import { ACCOUNTANT_CATALOG_VERSION } from "./notes-contract";
import { consumptionNoteBaseCents } from "./consumption-note-routing";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const WATER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SNACK = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DOUBT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const COCONUT = "c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0";
const CAIPIRINHA = "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1";
const CORKAGE = "e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2";
const REQUEST_A = "a0000000-0000-4000-8000-000000000001";
const REQUEST_B = "b0000000-0000-4000-8000-000000000002";
const PROTOCOL = "124260000000001";
// CPF fictício com dígitos verificadores válidos (o mesmo dos testes de nota de hospedagem).
const CPF = "52998224725";
const keyFor = (number: number) => `242611${"1".repeat(14)}65001${String(number).padStart(9, "0")}1${"7".repeat(8)}0`;
const link = (category: string, productId: string, catalogSourceRow: number) => ({ category, productId, catalogVersion: ACCOUNTANT_CATALOG_VERSION,
  catalogSourceRow, productName: "sintético", status: "approved", revision: 1, actor: "synthetic", note: null, updatedAt: "2026-11-20T12:00:00Z" });
const line = (category: string, productId: string, description: string, quantity: number, unitPriceCents: number) => ({ category, productId, description, quantity, unitPriceCents });
function setBill(extra: Row = {}, lines = [line("minibar", WATER, "Água sem gás", 2, 500), line("pool_bar", SNACK, "Bolinho", 1, 6000)]) {
  const productsCents = lines.reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0);
  const serviceFeeCents = Math.round(lines.filter(item => item.category === "pool_bar").reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0) / 10);
  state.bill = { accountId: ACCOUNT, version: 9, status: "paid", staysReservationId: "stays-synthetic", suiteLabel: "Suíte 07", serviceChargeWaived: false,
    paymentMethod: "pix", paidAt: "2026-11-20T15:00:00Z", updatedAt: "2026-11-20T15:00:00Z", lines,
    totals: { productsCents, serviceFeeCents, totalCents: productsCents + serviceFeeCents, consistent: true }, ...extra };
  state.charges = [{ accountId: ACCOUNT, reservationExternalId: "stays-synthetic", reservationReference: "QA01", amountCents: productsCents + serviceFeeCents,
    // R5: por padrão a conta está paga e o recebimento todo lançado na reserva.
    sourceAmountCents: productsCents + serviceFeeCents, distributedCents: productsCents + serviceFeeCents, sourceVersion: 8, status: "active", locallyAdjusted: false }];
}
const authorized = (number = 1) => ({ outcome: "authorized", accessKey: keyFor(number), protocol: PROTOCOL, receivedAt: "2026-11-20T12:10:00-03:00",
  statusCode: "100", message: "Autorizado o uso da NF-e", protNFeXml: "<protNFe>synthetic</protNFe>",
  nfeProcXml: `<nfeProc><NFe><infNFe Id="NFe${keyFor(number)}"/></NFe><protNFe>synthetic</protNFe></nfeProc>`, responseXml: "<retEnviNFe>100</retEnviNFe>" });
const issue = (requestId = REQUEST_A, extra: Row = {}) => issueNfce({ accountId: ACCOUNT, requestId, actor: "synthetic-admin", ...extra });
const doc = (index = 0) => state.docs[index];
const sealed = (index = 0) => unsealNfcePayload(structuredClone(doc(index)) as never);
const code = async (promise: Promise<unknown>) => promise.then(() => "resolved", error => error instanceof NfceError ? error.code : `unexpected:${String(error)}`);

beforeEach(() => {
  state.docs = []; state.events = []; state.lastNumber = 0; state.numberingUnavailable = false; state.failRpc = null; state.billUnavailable = false; state.beforeRecheck = null;
  state.linksAvailable = true; state.reviews = []; state.exclusions = []; state.clock = 0;
  state.invoices = { available: true, invoices: new Map() }; state.invoiceReads = 0;
  state.links = [link("minibar", WATER, 7), link("pool_bar", SNACK, 12), link("pool_bar", DOUBT, 22)];
  setBill();
  state.clearMap.mockReset();
  extra.manualDistributed = null;
  extra.manualCharge = null; extra.manualUnavailable = false; extra.products = []; extra.productsUnavailable = false; extra.lodgingOnlyToday = null; extra.editorReads = 0; extra.oldLodgingNote = { kind: "none" };
  for (const mock of Object.values(state.core)) mock.mockReset();
  state.core.buildNfceXml.mockImplementation((input: { number: number }) =>
    ({ xml: `<NFe><infNFe Id="NFe${keyFor(input.number)}"><nNF>${input.number}</nNF></infNFe></NFe>`, accessKey: keyFor(input.number) }));
  state.core.signNfceXml.mockImplementation((xml: string) => xml.replace("</NFe>", "<Signature><DigestValue>c3ludGhldGlj</DigestValue></Signature></NFe>"));
  state.core.buildQrCodeUrl.mockImplementation((input: { accessKey: string }) => `https://qr.example.test/?p=${input.accessKey}|3|2`);
  state.core.appendSupplement.mockImplementation((xml: string, supplement: { qrCode: string; urlChave: string }) =>
    xml.replace("<Signature>", `<infNFeSupl><qrCode>${supplement.qrCode}</qrCode><urlChave>${supplement.urlChave}</urlChave></infNFeSupl><Signature>`));
  state.core.buildNfeProc.mockImplementation((signedXml: string, protocol: string) => `<nfeProc>${signedXml}${protocol}</nfeProc>`);
  state.core.authorizeNfce.mockImplementation(async (signedXml: string) => authorized(Number(/<nNF>(\d+)<\/nNF>/.exec(signedXml)![1])));
  state.core.buildCancelEvent.mockImplementation((input: { accessKey: string }) => ({ xml: `<evento>${input.accessKey}</evento>`, eventId: `ID110111${input.accessKey}01` }));
  state.core.signCancelEvent.mockImplementation((xml: string) => xml.replace("</evento>", "<Signature>synthetic</Signature></evento>"));
  state.core.renderDanfeNfcePdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
  clearNfceServiceStatusCache();
  clearAcceptedTestNotes();
  state.testProof = { available: true, versions: ["3"] };
  const emitter = { xNome: "EMPRESA SINTETICA LTDA", xFant: "Pousada Sintética", xLgr: "Rua Sintética", nro: "100", xBairro: "Centro",
    cMun: "2400000", xMun: "MUNICIPIO SINTETICO", UF: "RN", CEP: "59000000", IE: "200000000", CRT: "1" };
  for (const [key, value] of Object.entries({
    SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "synthetic", FISCAL_ISSUANCE_KEY_BASE64: Buffer.alloc(32, 1).toString("base64"),
    FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "homologation", FISCAL_CNPJ: SYNTHETIC_CNPJ, FISCAL_NFCE_EMITTER_JSON: JSON.stringify(emitter),
    FISCAL_NFSE_PFX_BASE64: Buffer.alloc(2000, 7).toString("base64"), FISCAL_NFSE_PFX_PASSPHRASE: "synthetic-passphrase",
    // Obrigatórias em produção: a data de início da nota de consumo e a decisão sobre a taxa de serviço.
    FISCAL_NFCE_START_DATE: "2026-11-01", FISCAL_NFCE_SERVICE_FEE_MODE: "excluded",
  })) vi.stubEnv(key, value);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-20T12:00:00Z"));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("NFC-e preview (live account, readable blocks)", () => {
  it("computes items from raw lines, leaves the service fee out of the note and explains nothing is blocking", async () => {
    const preview = await previewNfce(ACCOUNT);
    expect(preview).toMatchObject({ accountId: ACCOUNT, reservationExternalId: "stays-synthetic", reservationReference: "QA01", environment: "homologation",
      suiteLabel: "Suíte 07", accountStatus: "paid", accountVersion: 9, productsCents: 7000, serviceFeeCents: 600, serviceFeeMode: "excluded",
      amountCents: 7000, paidCents: 7600, payment: { method: "pix", label: "PIX", tPag: "20" }, blocks: [], canIssue: true, existing: null });
    expect(preview.items.map(item => [item.lineNumber, item.description, item.quantity, item.unitPriceCents, item.totalCents, item.classification?.cfop])).toEqual([
      [1, "Água sem gás", 2, 500, 1000, "5405"], [2, "Bolinho", 1, 6000, 6000, "5101"]]);
    expect(preview.itemsHash).toMatch(/^[0-9a-f]{64}$/);
    // só leitura: nenhum número reservado, nada montado, nada enviado
    expect(state.docs).toEqual([]);
    expect(state.core.buildNfceXml).not.toHaveBeenCalled();
  });

  it("puts the service fee in the note total only in voutro mode", async () => {
    vi.stubEnv("FISCAL_NFCE_SERVICE_FEE_MODE", "voutro");
    expect(await previewNfce(ACCOUNT)).toMatchObject({ serviceFeeMode: "voutro", productsCents: 7000, serviceFeeCents: 600, amountCents: 7600, paidCents: 7600 });
  });

  it("com a taxa dentro da nota, escreve nas informações complementares que é a taxa de serviço de 10% do bar", async () => {
    expect(serviceFeeNote({ serviceFeeMode: "excluded", serviceFeeCents: 600 })).toBeNull();
    expect(serviceFeeNote({ serviceFeeMode: "voutro", serviceFeeCents: 0 })).toBeNull();
    vi.stubEnv("FISCAL_NFCE_SERVICE_FEE_MODE", "voutro");
    await issue().catch(() => undefined);
    expect(state.core.buildNfceXml).toHaveBeenCalledWith(expect.objectContaining({
      additionalInfo: "Taxa de serviço de 10% sobre o consumo do bar: R$ 6,00, incluída no valor da nota (outras despesas)." }));
  });

  it("a) produto sem vínculo aprovado: a conta fica pendente, dizendo qual produto falta vincular e onde resolver", async () => {
    state.links = [link("minibar", WATER, 7)];
    const preview = await previewNfce(ACCOUNT);
    expect(preview.canIssue).toBe(false);
    expect(preview.blocks).toEqual([]);
    expect(preview.items[1].blocks).toEqual([{ code: "PRODUCT_UNMAPPED", productId: SNACK, productName: "Bolinho", href: "/gestao/fiscal/produtos",
      message: "Falta vincular o produto Bolinho (bar da piscina)." }]);
    await expect(issue()).rejects.toMatchObject({ code: "ISSUE_BLOCKED", detail: { text: expect.stringContaining("Falta vincular o produto Bolinho") } });
    expect(state.docs).toEqual([]);
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
  });

  it("b) Americano e Água de Coco, liberados pela direção em 14/12/2026, saem na nota com a classificação definida", async () => {
    state.links = [link("pool_bar", DOUBT, 22), link("pool_bar", COCONUT, 30)];
    setBill({}, [line("pool_bar", DOUBT, "Americano", 1, 3500), line("pool_bar", COCONUT, "Água de Coco", 1, 1000)]);
    const preview = await previewNfce(ACCOUNT);
    expect(preview).toMatchObject({ canIssue: true, blocks: [] });
    expect(preview.items.map(item => [item.description, item.classification])).toEqual([
      ["Americano", { catalogVersion: ACCOUNTANT_CATALOG_VERSION, catalogSourceRow: 22, catalogDescription: "Americano", unit: "COPO", ncm: "22089000",
        cest: "0202300", cfop: "5101", icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49" }],
      ["Água de Coco", { catalogVersion: ACCOUNTANT_CATALOG_VERSION, catalogSourceRow: 30, catalogDescription: "Água de Coco", unit: "UN", ncm: "20098921",
        cest: null, cfop: "5101", icmsOrigin: "0", csosn: "102", pisCst: "49", cofinsCst: "49" }]]);
  });

  it("c) conta ainda não paga: a nota só sai depois do pagamento", async () => {
    setBill({ status: "closed_pending_payment", paymentMethod: null, paidAt: null });
    expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "ACCOUNT_NOT_PAID", message: "A conta está fechada, mas ainda não foi paga. A nota só sai depois do pagamento." }]);
    setBill({ status: "open", paymentMethod: null, paidAt: null });
    const open = await previewNfce(ACCOUNT);
    expect(open.blocks).toMatchObject([{ code: "ACCOUNT_NOT_PAID", message: "A conta ainda está aberta. A nota só sai depois do pagamento." }]);
    // Conta sem pagamento não pede forma de pagamento: ainda não há o que escolher.
    expect(open.paymentChoice).toBeUndefined();
    expect(await code(issue())).toBe("ISSUE_BLOCKED");
    expect(state.docs).toEqual([]);
  });

  it("d) conta paga sem forma de pagamento registrada NÃO bloqueia: a confirmação pede a forma e a nota sai com a escolhida", async () => {
    for (const recorded of [null, "cheque"]) {
      setBill({ paymentMethod: recorded });
      const preview = await previewNfce(ACCOUNT);
      // Pode emitir: nada de "sai na nota de hospedagem".
      expect(preview).toMatchObject({ canIssue: true, blocks: [], payment: { tPag: null },
        paymentChoice: { required: true, chosen: null, options: [{ method: "pix", label: "PIX" }, { method: "cartao_credito", label: "Cartão de crédito" },
          { method: "cartao_debito", label: "Cartão de débito" }, { method: "dinheiro", label: "Dinheiro" },
          { method: "transferencia_bancaria", label: "Transferência bancária" }, { method: "boleto", label: "Boleto bancário" }] } });
      expect(preview.warnings).toEqual(["A conta foi paga sem a forma de pagamento registrada. Escolha a forma de pagamento ao emitir a nota."]);
      expect(JSON.stringify(preview)).not.toContain("nota de hospedagem");
      // Sem a forma escolhida, nada é enviado.
      await expect(issue(REQUEST_A, { expectedAmountCents: 7000, expectedItemsHash: preview.itemsHash })).rejects.toMatchObject({ code: "PAYMENT_METHOD_REQUIRED" });
      // Forma fora da lista: pedido inválido.
      expect(await code(issue(REQUEST_A, { paymentMethod: "cheque" }))).toBe("INVALID_INPUT");
      expect(state.docs).toEqual([]);
      // A forma escolhida não muda a impressão digital do que a pessoa conferiu.
      const chosen = await previewNfce(ACCOUNT, { paymentMethod: "cartao_credito" });
      expect(chosen).toMatchObject({ canIssue: true, itemsHash: preview.itemsHash, payment: { method: "cartao_credito", label: "Cartão de crédito", tPag: "03" },
        paymentChoice: { required: true, chosen: "cartao_credito" } });
    }
    const seen = await previewNfce(ACCOUNT);
    expect(await issue(REQUEST_A, { requireConfirmation: true, expectedAmountCents: 7000, expectedItemsHash: seen.itemsHash, paymentMethod: "cartao_debito" }))
      .toMatchObject({ outcome: "issued" });
    // A forma escolhida vai gravada só na nota (e no XML); a conta do aplicativo não é tocada.
    expect(sealed().account).toMatchObject({ id: ACCOUNT, paymentMethod: "cartao_debito" });
    expect(sealed().payments).toEqual([{ tPag: "04", amountCents: 7000, tpIntegra: "2" }]);
    expect(state.core.buildNfceXml.mock.calls[0][0].payments).toEqual([{ tPag: "04", amountCents: 7000, tpIntegra: "2" }]);
    expect(state.bill!.paymentMethod).toBe("cheque");
  });

  it("d) conta com a forma de pagamento registrada usa a registrada: a escolha da tela é ignorada", async () => {
    const preview = await previewNfce(ACCOUNT, { paymentMethod: "dinheiro" });
    expect(preview.paymentChoice).toBeUndefined();
    expect(preview.payment).toEqual({ method: "pix", label: "PIX", tPag: "20" });
    await issue(REQUEST_A, { paymentMethod: "dinheiro" });
    expect(sealed().account.paymentMethod).toBe("pix");
  });

  it("d) conta paga sem a DATA do pagamento também não bloqueia", async () => {
    setBill({ paidAt: null });
    expect(await previewNfce(ACCOUNT)).toMatchObject({ canIssue: true, blocks: [], paidAt: null });
  });

  it("only issues for an account associated with a reservation", async () => {
    state.charges = [];
    expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "ACCOUNT_NOT_LINKED", href: "/gestao/consumo" }]);
    // associada na revisão, mas ainda sem cobrança gravada: R5, sem o consumo (e o recebimento) na reserva não há nota
    state.reviews = [{ accountId: ACCOUNT, reservationExternalId: "stays-synthetic", reservationReference: "QA01", state: "linked", revision: 1 }];
    expect(await previewNfce(ACCOUNT)).toMatchObject({ canIssue: false, reservationReference: "QA01",
      blocks: [{ code: "RECEIPT_MISSING", href: "/gestao/reservas/QA01", message: expect.stringContaining("ainda não foi lançado na reserva") }] });
    expect(await code(issue())).toBe("ISSUE_BLOCKED");
    expect(state.docs).toEqual([]);
    state.reviews = [{ ...state.reviews[0], state: "unlinked" }];
    expect((await previewNfce(ACCOUNT)).canIssue).toBe(false);
    // o aplicativo aponta para outra reserva
    setBill({ staysReservationId: "another-stay" });
    expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "ACCOUNT_NOT_LINKED", message: expect.stringContaining("aponta para outra reserva") }]);
    setBill();
    state.exclusions = [{ accountId: ACCOUNT, excluded: true, revision: 1 }];
    expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "ACCOUNT_NOT_LINKED", message: expect.stringContaining("retirada do controle") }]);
  });

  it("blocks when the account does not close with what was charged or with what the reservation records", async () => {
    setBill();
    state.bill!.totals = { ...(state.bill!.totals as Row), consistent: false };
    expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "TOTAL_MISMATCH" }]);
    setBill();
    state.charges = [{ ...state.charges[0], sourceAmountCents: 7000, amountCents: 7000 }];
    expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "TOTAL_MISMATCH", message: expect.stringContaining("R$ 76,00") }]);
    setBill({}, []);
    expect((await previewNfce(ACCOUNT)).blocks.map(block => block.code)).toContain("ACCOUNT_EMPTY");
  });

  it("cortesia (item de valor zero) fica fora da nota, que sai com os demais itens", async () => {
    setBill({}, [line("minibar", WATER, "Água sem gás", 2, 500), line("pool_bar", SNACK, "Bolinho", 1, 6000), line("pool_bar", DOUBT, "Drink de boas-vindas", 2, 0)]);
    const preview = await previewNfce(ACCOUNT);
    expect(preview.canIssue).toBe(true);
    expect(preview.blocks).toEqual([]);
    expect(preview.items.map(item => [item.lineNumber, item.description, item.totalCents])).toEqual([[1, "Água sem gás", 1000], [2, "Bolinho", 6000]]);
    expect(preview.courtesyItems).toEqual([{ description: "Drink de boas-vindas", quantity: 2 }]);
    expect(preview).toMatchObject({ productsCents: 7000, amountCents: 7000 });
    // a nota sai, e a cortesia não vira item
    await issue(REQUEST_A);
    expect(state.core.buildNfceXml.mock.calls[0][0].items).toHaveLength(2);
    // só cortesia: não sobra item com valor, então não há nota
    setBill({}, [line("pool_bar", DOUBT, "Drink de boas-vindas", 1, 0)]);
    const empty = await previewNfce(ACCOUNT);
    expect(empty.blocks.map(block => block.code)).toContain("ACCOUNT_EMPTY");
    expect(empty.canIssue).toBe(false);
    // conta sem cortesia não ganha o campo
    setBill();
    expect((await previewNfce(ACCOUNT)).courtesyItems).toBeUndefined();
  });

  describe("regra única com a nota de consumo em produção: o consumo nunca vai para a hospedagem", () => {
    // Sem dizer o contrário, a nota é da regra antiga: texto do serviço com consumo, enviada em 29/11 antes das 19:30.
    const OLD_RULE = { textMentionsConsumption: true, sentAt: "2026-11-29T21:00:00Z" };
    const NEW_RULE = { textMentionsConsumption: false, sentAt: "2026-11-30T15:00:00Z" };
    const lodging = (status: string, scope: string, number: string | null = "42", record: Record<string, unknown> = OLD_RULE) => { state.invoices = { available: true,
      invoices: new Map([["stays-synthetic", { id: "inv-1", reservation_external_id: "stays-synthetic", status, scope, number, revision: 3, amount_cents: 117600, ...record }]]) }; };
    beforeEach(() => vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production"));

    it("g) conta paga antes da data de início NÃO vai mais para a hospedagem: pode emitir, só ganha o aviso de conta antiga", async () => {
      vi.stubEnv("FISCAL_NFCE_START_DATE", "2026-12-01");
      const preview = await previewNfce(ACCOUNT);
      expect(preview).toMatchObject({ canIssue: true, blocks: [] });
      expect(preview.warnings).toEqual(["Conta antiga: confira antes de emitir. Ela foi paga em 20/11/2026, antes de 01/12/2026, o dia em que a nota de consumo começou a valer."]);
      expect(JSON.stringify(preview)).not.toContain("sai na nota de hospedagem");
      expect(await issue()).toMatchObject({ outcome: "issued", document: { environment: "production", amountCents: 7000 } });
      // paga no próprio dia de início: sem aviso
      vi.stubEnv("FISCAL_NFCE_START_DATE", "2026-11-20");
      expect((await previewNfce(ACCOUNT)).warnings).toBeUndefined();
    });

    it("sem a data de início ou sem a decisão da taxa de serviço, a produção não emite", async () => {
      vi.stubEnv("FISCAL_NFCE_START_DATE", "");
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "CONFIGURATION_MISSING", message: expect.stringContaining("FISCAL_NFCE_START_DATE") }]);
      expect(await code(issue())).toBe("CONFIGURATION_MISSING");
      vi.stubEnv("FISCAL_NFCE_START_DATE", "2026-11-01");
      vi.stubEnv("FISCAL_NFCE_SERVICE_FEE_MODE", "");
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "CONFIGURATION_MISSING", message: expect.stringContaining("taxa de serviço") }]);
      expect(await code(issue())).toBe("CONFIGURATION_MISSING");
      expect(state.docs).toEqual([]);
    });

    it("a primeira nota de verdade exige uma nota de teste aceita pela SEFAZ com a MESMA versão de QR Code", async () => {
      // 1) nenhuma nota de teste aceita: nada é reservado nem enviado
      state.testProof = { available: true, versions: [] };
      const blocked = await issue().catch(error => error);
      expect(blocked).toMatchObject({ code: "TEST_NOTE_REQUIRED" });
      expect(blocked.detail.text).toContain("QR Code versão 3");
      // 2) nota de teste aceita, mas com outra versão de QR Code: ainda não vale
      state.testProof = { available: true, versions: ["2"] };
      expect(await code(issue(REQUEST_B))).toBe("TEST_NOTE_REQUIRED");
      // 3) sem conseguir ler as notas de teste, também não (falha fechada)
      state.testProof = { available: false, versions: [] };
      expect(await code(issue(REQUEST_B))).toBe("FISCAL_UNAVAILABLE");
      expect(state.docs).toEqual([]);
      expect(state.core.authorizeNfce).not.toHaveBeenCalled();
      // 4) com a prova da mesma versão, a nota de verdade sai
      state.testProof = { available: true, versions: ["2", "3"] };
      expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", message: "Nota de consumo nº 1 emitida.", document: { environment: "production", state: "issued" } });
      // no ambiente de teste a prova nunca é exigida
      vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
      clearAcceptedTestNotes();
      state.testProof = { available: false, versions: [] };
      expect(await issueNfce({ accountId: ACCOUNT, requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", actor: "synthetic-admin" })).toMatchObject({ outcome: "issued" });
    });

    it("sem nota de hospedagem antiga com o consumo dentro: a nota de consumo pode sair", async () => {
      expect(await previewNfce(ACCOUNT)).toMatchObject({ environment: "production", blocks: [], canIssue: true });
      for (const [status, scope] of [["issued", "lodging_only"], ["draft", "total"], ["rejected", "total"], ["cancelled", "total"]] as const) {
        lodging(status, scope, "42", NEW_RULE);
        expect((await previewNfce(ACCOUNT)).canIssue, `${status}/${scope}`).toBe(true);
      }
      // Nota só de hospedagem NOVA (texto sem consumo, enviada depois da versão de 19:07): nem é preciso ler a reserva.
      expect(extra.editorReads).toBe(0);
    });

    it("R1 histórico: nota de hospedagem antiga ('total') emitida com o consumo dentro bloqueia, explica e nada é enviado", async () => {
      lodging("issued", "total");
      const preview = await previewNfce(ACCOUNT);
      expect(preview.canIssue).toBe(false);
      expect(preview.blocks).toEqual([{ code: "INCLUDED_IN_LODGING", href: "/gestao/reservas/QA01",
        message: "Incluído na hospedagem (nota antiga): este consumo já saiu na nota de hospedagem nº 42. A nota de consumo fica bloqueada para o imposto não ser cobrado duas vezes. "
          + "Se essa nota de hospedagem for cancelada, o consumo volta a ficar pendente." }]);
      await expect(issue(REQUEST_A, { expectedAmountCents: 7000, expectedItemsHash: preview.itemsHash })).rejects.toMatchObject({ code: "ISSUE_BLOCKED",
        detail: { blocks: [{ code: "INCLUDED_IN_LODGING" }] } });
      // enviada e ainda sem confirmação também bloqueia: a nota pode ter sido registrada
      for (const status of ["submitting", "unknown"]) {
        lodging(status, "total", null);
        expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "INCLUDED_IN_LODGING", message: expect.stringContaining("aguarda confirmação") }]);
      }
      expect(state.docs).toEqual([]);
      expect(state.core.authorizeNfce).not.toHaveBeenCalled();
      // a nota de hospedagem antiga foi cancelada: o consumo volta a pendente e a nota de consumo sai
      lodging("cancelled", "total");
      expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { state: "issued", environment: "production" } });
    });

    it("R1 histórico: nota SÓ de hospedagem antiga que levou este consumo (pela regra antiga) também bloqueia; a prova é o que está gravado na nota", async () => {
      // Consumo ajustado à mão: a regra antiga o colocava dentro da nota só de hospedagem.
      state.charges = [{ ...state.charges[0], amountCents: 5000, locallyAdjusted: true }];
      lodging("issued", "lodging_only");
      // A sobra da nota antiga fecha com os R$ 50,00 deste consumo: ele já está nela.
      extra.lodgingOnlyToday = 112600; extra.oldLodgingNote = { kind: "covers", keys: [ACCOUNT] };
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "INCLUDED_IN_LODGING", message: expect.stringContaining("Incluído na hospedagem (nota antiga)") }]);
      expect(await code(issue())).toBe("ISSUE_BLOCKED");
      // A sobra não fecha (extra novo, desconto ou ajuste desfeito depois): bloqueia para conferência, nunca libera.
      extra.oldLodgingNote = { kind: "check" };
      const checked = await previewNfce(ACCOUNT);
      expect(checked.canIssue).toBe(false);
      expect(checked.blocks).toMatchObject([{ code: "LODGING_NOTE_CHECK", href: "/gestao/reservas/QA01",
        message: expect.stringContaining("A nota de hospedagem antiga pode já ter levado este consumo") }]);
      // Nota antiga que não levou este consumo: vale a pendência dele.
      extra.oldLodgingNote = { kind: "none" };
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "LOCAL_ADJUSTMENT" }]);
      // Nota NOVA, depois de um desconto: o valor de hoje é menor, mas o texto e a data da nota dizem que ela não levou consumo.
      lodging("issued", "lodging_only", "42", NEW_RULE); extra.oldLodgingNote = { kind: "covers", keys: [ACCOUNT] }; extra.editorReads = 0;
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "LOCAL_ADJUSTMENT" }]);
      expect(extra.editorReads).toBe(0);
      // O painel da reserva já conferiu e informa: nada é lido de novo.
      lodging("issued", "lodging_only"); extra.editorReads = 0;
      expect((await previewNfce(ACCOUNT, { oldLodgingNote: { kind: "covers", keys: [ACCOUNT] } })).blocks).toMatchObject([{ code: "INCLUDED_IN_LODGING" }]);
      expect(extra.editorReads).toBe(0);
      // Sem conseguir conferir, nada é liberado.
      extra.lodgingOnlyToday = null;
      expect(await code(previewNfce(ACCOUNT))).toBe("FISCAL_UNAVAILABLE");
      // Consumo do aplicativo sem ajuste com a nota antiga: também conferido (um ajuste desfeito pode tê-lo levado).
      setBill(); extra.lodgingOnlyToday = 117600; extra.oldLodgingNote = { kind: "check" };
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "LODGING_NOTE_CHECK" }]);
      extra.oldLodgingNote = { kind: "none" };
      expect((await previewNfce(ACCOUNT)).canIssue).toBe(true);
      expect(state.docs).toEqual([]);
    });

    it("e) valor ajustado à mão que não fecha com os produtos: pendente, com a frase e o caminho para a correção na reserva", async () => {
      state.charges = [{ ...state.charges[0], amountCents: 5000, locallyAdjusted: true }];
      const preview = await previewNfce(ACCOUNT);
      expect(preview.canIssue).toBe(false);
      expect(preview.blocks).toEqual([{ code: "LOCAL_ADJUSTMENT", href: "/gestao/reservas/QA01",
        message: "O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens. "
          + "Na reserva este consumo vale R$ 50,00; no aplicativo, R$ 76,00." }]);
      expect(JSON.stringify(preview)).not.toContain("nota de hospedagem");
      expect(await code(issue())).toBe("ISSUE_BLOCKED");
      // itens corrigidos sem mudar o total, mas que não são produtos de verdade, também não fecham
      state.charges = [{ ...state.charges[0], amountCents: 7600, locallyAdjusted: true,
        localItems: [{ id: "avulso", category: "minibar", description: "Acerto", quantity: 1, totalCents: 7600 }] }];
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "LOCAL_ADJUSTMENT", message: expect.stringContaining("Os itens desta conta foram corrigidos na reserva") }]);
      expect(state.core.authorizeNfce).not.toHaveBeenCalled();
    });

    it("e) ajuste itemizado com produtos de verdade e soma que fecha: a nota sai com os itens AJUSTADOS", async () => {
      // No aplicativo: 2 águas (R$ 10,00). Na reserva, o ajuste ficou em 1 água de R$ 5,00.
      setBill({}, [line("minibar", WATER, "Água sem gás", 2, 500)]);
      state.charges = [{ ...state.charges[0], amountCents: 500, sourceAmountCents: 1000, locallyAdjusted: true,
        localItems: [{ id: `minibar:${WATER}`, category: "minibar", description: "Água sem gás", quantity: 1, totalCents: 500 }],
        sourceItems: [{ id: `minibar:${WATER}`, category: "minibar", description: "Água sem gás", quantity: 2, totalCents: 1000, serviceChargeCents: 0 }] }];
      const preview = await previewNfce(ACCOUNT);
      expect(preview).toMatchObject({ canIssue: true, blocks: [], adjustedItems: true, productsCents: 500, amountCents: 500, paidCents: 500, serviceFeeCents: 0 });
      expect(preview.items.map(item => [item.description, item.quantity, item.unitPriceCents, item.totalCents])).toEqual([["Água sem gás", 1, 500, 500]]);
      expect(await issue(REQUEST_A, { requireConfirmation: true, expectedAmountCents: 500, expectedItemsHash: preview.itemsHash }))
        .toMatchObject({ outcome: "issued", document: { amountCents: 500, environment: "production" } });
      expect(state.core.buildNfceXml.mock.calls[0][0].items).toMatchObject([{ quantity: 1, unitPriceCents: 500, totalCents: 500 }]);
    });

    it("e) item ajustado que carrega taxa de serviço junto não serve: continua pendente", async () => {
      state.charges = [{ ...state.charges[0], amountCents: 3300, locallyAdjusted: true,
        localItems: [{ id: `pool_bar:${SNACK}`, category: "pool_bar", description: "Bolinho", quantity: 1, totalCents: 3300 }],
        sourceItems: [{ id: `pool_bar:${SNACK}`, category: "pool_bar", description: "Bolinho", quantity: 1, totalCents: 6600, serviceChargeCents: 600 }] }];
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "LOCAL_ADJUSTMENT" }]);
    });

    it("sem conseguir ler a nota de hospedagem, nada é liberado", async () => {
      state.invoices = { available: false, invoices: new Map() };
      expect(await code(previewNfce(ACCOUNT))).toBe("FISCAL_UNAVAILABLE");
      expect(await code(issue())).toBe("FISCAL_UNAVAILABLE");
      expect(state.docs).toEqual([]);
    });

    it("a) no ambiente de teste a nota de consumo sai como TESTE, sem olhar a nota de hospedagem", async () => {
      vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
      lodging("issued", "total");
      // R5 vale também em teste: valor da reserva diferente do da conta não sai nem como nota de teste
      state.charges = [{ ...state.charges[0], amountCents: 5000, distributedCents: 5000, locallyAdjusted: true }];
      expect(await previewNfce(ACCOUNT)).toMatchObject({ environment: "homologation", canIssue: false, blocks: [{ code: "RECEIPT_MISSING" }] });
      expect(await code(issue())).toBe("ISSUE_BLOCKED");
      setBill();
      expect(await previewNfce(ACCOUNT)).toMatchObject({ environment: "homologation", blocks: [], canIssue: true });
      expect(await issue()).toMatchObject({ outcome: "issued", document: { status: "issued", state: "test", environment: "homologation" } });
      expect(state.invoiceReads).toBe(0);
    });
  });

  it("R4: desligada, o consumo fica pendente com a frase própria e o caminho; o que falta no servidor é dito em frase simples e nada é transmitido", async () => {
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "false");
    expect((await previewNfce(ACCOUNT)).blocks).toEqual([{ code: "ISSUANCE_DISABLED", href: "/gestao/fiscal/situacao",
      message: "A nota de consumo está desligada. O consumo fica pendente até ela ser ligada no servidor." }]);
    expect(await code(issue())).toBe("ISSUANCE_DISABLED");
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "true");
    vi.stubEnv("FISCAL_NFCE_EMITTER_JSON", "");
    const preview = await previewNfce(ACCOUNT);
    expect(preview.canIssue).toBe(false);
    expect(preview.blocks).toMatchObject([{ code: "CONFIGURATION_MISSING", message: "Faltam os dados da empresa para a nota de consumo (FISCAL_NFCE_EMITTER_JSON)." }]);
    await expect(issue()).rejects.toMatchObject({ code: "CONFIGURATION_MISSING" });
    vi.stubEnv("FISCAL_NFCE_EMITTER_JSON", process.env.FISCAL_NFCE_EMITTER_JSON!);
    expect(state.docs).toEqual([]);
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
  });

  it("fails closed without certificate, sealing key or environment", async () => {
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", "");
    expect(await code(issue())).toBe("ISSUE_BLOCKED");
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", Buffer.alloc(2000, 7).toString("base64"));
    vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", "");
    expect(await code(issue())).toBe("FISCAL_KEY_MISSING");
    vi.stubEnv("FISCAL_ISSUANCE_KEY_BASE64", Buffer.alloc(32, 1).toString("base64"));
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "");
    expect(await code(issue())).toBe("CONFIGURATION_MISSING");
    expect(state.docs).toEqual([]);
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
  });

  it("never treats an unreadable account or an unreadable link table as an empty one", async () => {
    state.billUnavailable = true;
    expect(await code(previewNfce(ACCOUNT))).toBe("SOURCE_UNAVAILABLE");
    state.billUnavailable = false; state.linksAvailable = false;
    expect(await code(previewNfce(ACCOUNT))).toBe("FISCAL_UNAVAILABLE");
    state.linksAvailable = true; state.bill = null;
    expect(await code(previewNfce(ACCOUNT))).toBe("ACCOUNT_NOT_FOUND");
    expect(await code(previewNfce("not-a-uuid"))).toBe("INVALID_INPUT");
  });
});

describe("taxa de rolha: serviço, nunca item da nota; segue a regra da taxa de serviço de 10%", () => {
  // Caipirinha R$ 30 + taxa de rolha R$ 25 no bar: 10% sobre o bar = R$ 5,50; total cobrado R$ 60,50.
  beforeEach(() => {
    state.links = [link("pool_bar", CAIPIRINHA, 23), link("pool_bar", CORKAGE, 38)];
    setBill({}, [line("pool_bar", CAIPIRINHA, "Caipirinha", 1, 3000), line("pool_bar", CORKAGE, "Taxa de rolha", 1, 2500)]);
  });

  it("fora da nota (excluded): a nota leva só a Caipirinha; a taxa de serviço soma a rolha e a base fecha com a cobrança", async () => {
    const preview = await previewNfce(ACCOUNT);
    expect(preview).toMatchObject({ canIssue: true, blocks: [], productsCents: 3000, serviceFeeCents: 3050, serviceChargeCents: 2500,
      serviceFeeMode: "excluded", amountCents: 3000, paidCents: 6050 });
    expect(preview.items.map(item => [item.lineNumber, item.description, item.totalCents])).toEqual([[1, "Caipirinha", 3000]]);
    expect(preview.warnings).toContain("Inclui taxa de rolha de R$ 25,00: é serviço, não entra como item da nota e segue a regra da taxa de serviço (fica fora da nota).");
    // a base da nota (valor + taxa fora dela) é o valor cobrado na reserva
    expect(consumptionNoteBaseCents(preview)).toBe(state.charges[0].amountCents);
    expect(await issue()).toMatchObject({ outcome: "issued" });
    expect(doc()).toMatchObject({ amount_cents: 3000, service_fee_cents: 3050, service_fee_mode: "excluded", item_count: 1 });
    expect(sealed().items.map(item => [item.description, item.totalCents, item.otherCents ?? 0, item.ncm])).toEqual([["Caipirinha", 3000, 0, "22089000"]]);
    expect(sealed().payments).toEqual([{ tPag: "20", amountCents: 3000 }]);
  });

  it("dentro da nota (voutro): a rolha vai em outras despesas, rateada no bar; o valor da nota é o total cobrado", async () => {
    vi.stubEnv("FISCAL_NFCE_SERVICE_FEE_MODE", "voutro");
    const preview = await previewNfce(ACCOUNT);
    expect(preview).toMatchObject({ canIssue: true, blocks: [], productsCents: 3000, serviceFeeCents: 3050, serviceChargeCents: 2500,
      serviceFeeMode: "voutro", amountCents: 6050 });
    expect(preview.items).toHaveLength(1);
    expect(consumptionNoteBaseCents(preview)).toBe(state.charges[0].amountCents);
    expect(serviceFeeNote(preview)).toBe("Taxa de serviço de 10% sobre o consumo do bar: R$ 5,50 e taxa de rolha (serviço): R$ 25,00, incluídas no valor da nota (outras despesas).");
    expect(await issue()).toMatchObject({ outcome: "issued" });
    expect(doc()).toMatchObject({ amount_cents: 6050, service_fee_cents: 3050, service_fee_mode: "voutro", item_count: 1 });
    expect(sealed().items.map(item => [item.description, item.totalCents, item.otherCents])).toEqual([["Caipirinha", 3000, 3050]]);
    expect(state.core.buildNfceXml).toHaveBeenCalledWith(expect.objectContaining({ additionalInfo: serviceFeeNote(preview) }));
  });

  it("R5: a trava do recebimento usa a base com a rolha; sem o recebimento todo, nada sai", async () => {
    state.charges = [{ ...state.charges[0], distributedCents: 6000 }];
    const preview = await previewNfce(ACCOUNT);
    expect(preview).toMatchObject({ canIssue: false, blocks: [{ code: "RECEIPT_MISSING", message: expect.stringContaining("Recebido na reserva: R$ 60,00 de R$ 60,50.") }] });
    expect(await code(issue())).toBe("ISSUE_BLOCKED");
    expect(state.docs).toEqual([]);
  });

  it("a soma da mercadoria com a rolha tem de fechar com os produtos da conta", async () => {
    state.bill = { ...state.bill!, totals: { ...(state.bill!.totals as Row), productsCents: 3000 } };
    expect((await previewNfce(ACCOUNT)).blocks).toContainEqual(expect.objectContaining({ code: "TOTAL_MISMATCH" }));
  });

  it("conta só com taxa de rolha: bloqueada, sem mercadoria para a nota de consumo", async () => {
    setBill({}, [line("pool_bar", CORKAGE, "Taxa de rolha", 1, 2500)]);
    const preview = await previewNfce(ACCOUNT);
    expect(preview).toMatchObject({ canIssue: false, items: [], serviceChargeCents: 2500,
      blocks: [{ code: "ACCOUNT_EMPTY", message: "Esta conta só tem taxa de rolha (serviço); não há mercadoria para nota de consumo." }] });
    expect(await code(issue())).toBe("ISSUE_BLOCKED");
    expect(state.docs).toEqual([]);
  });
});

describe("f) consumo lançado à mão: nota de consumo pela cobrança da reserva, só com os produtos gravados nela", () => {
  const CHARGE = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const manualOptions = { source: "manual" as const };
  const items = [{ category: "minibar" as const, productId: WATER, quantity: 2, unitPriceCents: 500 }, { category: "pool_bar" as const, productId: SNACK, quantity: 1, unitPriceCents: 6000 }];
  /** Produtos gravados na cobrança (local_items), no formato dos itens de consumo. Hoje o banco não grava: só o caminho futuro. */
  const stored = [
    { id: `minibar:${WATER}`, category: "minibar", description: "Água sem gás", quantity: 2, totalCents: 1000 },
    { id: `pool_bar:${SNACK}`, category: "pool_bar", description: "Bolinho", quantity: 1, totalCents: 6000 }];
  const withStored = (localItems: unknown[] = stored) => { extra.manualCharge = { ...extra.manualCharge!, localItems }; };
  const issueManual = (requestId = REQUEST_A, more: Row = {}) => issueNfce({ accountId: CHARGE, requestId, actor: "synthetic-admin", source: "manual", ...more });
  beforeEach(() => {
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
    extra.manualCharge = { chargeId: CHARGE, reservationExternalId: "stays-synthetic", reservationReference: "QA01", listingName: "Suíte 07",
      description: "Consumo da piscina", amountCents: 7000, status: "active", revision: 4, localItems: null };
    extra.manualUnavailable = false; extra.productsUnavailable = false; extra.lodgingOnlyToday = null; extra.editorReads = 0; extra.oldLodgingNote = { kind: "none" };
    extra.products = [{ category: "minibar", productId: WATER, name: "Água sem gás", priceCents: 500, active: true, group: null, position: 1 },
      { category: "pool_bar", productId: SNACK, name: "Bolinho", priceCents: 6000, active: true, group: "Petiscos", position: 1 }];
  });

  it("sem os produtos: pendente, com a frase que manda lançar os produtos pelo aplicativo de consumo; nada é emitido", async () => {
    const preview = await previewNfce(CHARGE, manualOptions);
    expect(preview).toMatchObject({ accountId: CHARGE, source: "manual", canIssue: false, manualItemsRequired: true, items: [], reservationReference: "QA01",
      suiteLabel: "Suíte 07", paidCents: 7000, paymentChoice: { required: true, chosen: null } });
    expect(preview.blocks).toEqual([{ code: "MANUAL_ITEMS_REQUIRED", href: "/gestao/reservas/QA01",
      message: "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio." }]);
    expect(JSON.stringify(preview)).not.toContain("nota de hospedagem");
    await expect(issueManual()).rejects.toMatchObject({ code: "MANUAL_ITEMS_REQUIRED" });
    await expect(issueManual(REQUEST_B, { paymentMethod: "pix", requireConfirmation: true, expectedAmountCents: 7000, expectedItemsHash: preview.itemsHash }))
      .rejects.toMatchObject({ code: "MANUAL_ITEMS_REQUIRED" });
    expect(state.docs).toEqual([]);
  });

  it("produto digitado na hora de emitir não é aceito: a nota só sai com o que está registrado", async () => {
    for (const run of [() => issueManual(REQUEST_A, { manualItems: items, paymentMethod: "pix" }), () => issue(REQUEST_A, { manualItems: items })])
      expect(await code(run())).toBe("INVALID_INPUT");
    expect(state.docs).toEqual([]);
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
  });

  it("com os produtos gravados na cobrança (quando o banco passar a guardar) e a forma de pagamento: emite pelo mesmo serviço", async () => {
    withStored();
    const preview = await previewNfce(CHARGE, manualOptions);
    expect(preview).toMatchObject({ source: "manual", canIssue: true, blocks: [], productsCents: 7000, amountCents: 7000, serviceFeeCents: 0, accountVersion: 4 });
    expect(preview.manualItemsRequired).toBeUndefined();
    expect(preview.items.map(item => [item.description, item.quantity, item.unitPriceCents, item.classification?.cfop])).toEqual([
      ["Água sem gás", 2, 500, "5405"], ["Bolinho", 1, 6000, "5101"]]);
    // Sem a forma de pagamento, nada é enviado.
    const confirm = { requireConfirmation: true, expectedAmountCents: 7000, expectedItemsHash: preview.itemsHash };
    await expect(issueManual(REQUEST_A, confirm)).rejects.toMatchObject({ code: "PAYMENT_METHOD_REQUIRED" });
    expect(state.docs).toEqual([]);
    const result = await issueManual(REQUEST_A, { ...confirm, paymentMethod: "pix" });
    expect(result).toMatchObject({ outcome: "issued", message: "Nota de consumo nº 1 emitida.",
      document: { accountId: CHARGE, reservationExternalId: "stays-synthetic", amountCents: 7000, environment: "production", state: "issued" } });
    // A nota guarda a forma de pagamento escolhida; a chave dela é a cobrança da reserva.
    expect(sealed().account).toMatchObject({ id: CHARGE, version: 4, paymentMethod: "pix", paidCents: 7000 });
    expect(sealed().items.map(item => [item.productId, item.quantity, item.totalCents])).toEqual([[WATER, 2, 1000], [SNACK, 1, 6000]]);
    expect(sealed().payments).toEqual([{ tPag: "20", amountCents: 7000 }]);
    // O mesmo consumo não ganha uma segunda nota.
    expect((await previewNfce(CHARGE, manualOptions)).blocks[0]).toMatchObject({ code: "ALREADY_ISSUED" });
    expect(await code(issueManual(REQUEST_B, { ...confirm, paymentMethod: "pix" }))).toBe("ALREADY_ISSUED");
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
  });

  it("taxa de rolha gravada na cobrança: fica fora dos itens, soma na taxa de serviço e a base continua igual ao valor lançado", async () => {
    state.links = [link("pool_bar", CAIPIRINHA, 23), link("pool_bar", CORKAGE, 38)];
    extra.manualCharge = { ...extra.manualCharge!, amountCents: 5500, localItems: [
      { id: `pool_bar:${CAIPIRINHA}`, category: "pool_bar", description: "Caipirinha", quantity: 1, totalCents: 3000 },
      { id: `pool_bar:${CORKAGE}`, category: "pool_bar", description: "Taxa de rolha", quantity: 1, totalCents: 2500 }] };
    const preview = await previewNfce(CHARGE, manualOptions);
    expect(preview).toMatchObject({ canIssue: true, blocks: [], productsCents: 3000, serviceFeeCents: 2500, serviceChargeCents: 2500,
      serviceFeeMode: "excluded", amountCents: 3000, paidCents: 5500 });
    expect(preview.items.map(item => [item.lineNumber, item.description])).toEqual([[1, "Caipirinha"]]);
    expect(consumptionNoteBaseCents(preview)).toBe(5500);
    const confirm = { requireConfirmation: true, expectedAmountCents: 3000, expectedItemsHash: preview.itemsHash, paymentMethod: "pix" };
    expect(await issueManual(REQUEST_A, confirm)).toMatchObject({ outcome: "issued", document: { amountCents: 3000 } });
    expect(sealed().items.map(item => item.description)).toEqual(["Caipirinha"]);
    // Recebido a menos que o valor lançado (mercadoria + rolha): sem nota.
    state.docs = [];
    extra.manualDistributed = 3000;
    expect((await previewNfce(CHARGE, manualOptions)).blocks).toMatchObject([{ code: "RECEIPT_MISSING" }]);
    // Só a rolha gravada: não há mercadoria para a nota.
    extra.manualDistributed = null;
    extra.manualCharge = { ...extra.manualCharge!, amountCents: 2500, localItems: [(extra.manualCharge!.localItems as unknown[])[1]] };
    expect(await previewNfce(CHARGE, manualOptions)).toMatchObject({ canIssue: false, items: [],
      blocks: [{ code: "ACCOUNT_EMPTY", message: "Esta conta só tem taxa de rolha (serviço); não há mercadoria para nota de consumo." }] });
  });

  it("R5: consumo lançado à mão sem o recebimento todo na reserva não tem nota, nem pelo pedido direto", async () => {
    withStored();
    extra.manualDistributed = 2000;
    const preview = await previewNfce(CHARGE, manualOptions);
    expect(preview).toMatchObject({ canIssue: false, blocks: [{ code: "RECEIPT_MISSING", href: "/gestao/reservas/QA01",
      message: expect.stringContaining("Recebido na reserva: R$ 20,00 de R$ 70,00.") }] });
    const confirm = { requireConfirmation: true, expectedAmountCents: 7000, expectedItemsHash: preview.itemsHash, paymentMethod: "pix" };
    expect(await code(issueManual(REQUEST_A, confirm))).toBe("ISSUE_BLOCKED");
    expect(state.docs).toEqual([]);
    // recebido por inteiro, mas desfeito no instante de enviar: nada sai
    extra.manualDistributed = null;
    state.beforeRecheck = null;
    expect((await previewNfce(CHARGE, manualOptions)).canIssue).toBe(true);
    expect(await issueManual(REQUEST_B, confirm)).toMatchObject({ outcome: "issued" });
  });

  it("bloqueios: produtos gravados que não fecham com o valor, produto sem vínculo, consumo cancelado ou que não existe", async () => {
    withStored([stored[0]]);
    expect(await previewNfce(CHARGE, manualOptions)).toMatchObject({ canIssue: false, manualItemsRequired: true, blocks: [{ code: "MANUAL_ITEMS_REQUIRED" }] });
    withStored();
    // Produto ainda sem vínculo aprovado: a) a frase diz qual.
    state.links = [link("minibar", WATER, 7)];
    const unlinked = await previewNfce(CHARGE, manualOptions);
    expect(unlinked.canIssue).toBe(false);
    expect(unlinked.items[1].blocks).toMatchObject([{ code: "PRODUCT_UNMAPPED", message: "Falta vincular o produto Bolinho (bar da piscina)." }]);
    state.links = [link("minibar", WATER, 7), link("pool_bar", SNACK, 12)];
    extra.manualCharge = { ...extra.manualCharge!, status: "cancelled" };
    expect((await previewNfce(CHARGE, manualOptions)).canIssue).toBe(false);
    extra.manualCharge = null;
    expect(await code(previewNfce(CHARGE, manualOptions))).toBe("ACCOUNT_NOT_FOUND");
    extra.manualUnavailable = true;
    expect(await code(previewNfce(CHARGE, manualOptions))).toBe("SOURCE_UNAVAILABLE");
    expect(state.docs).toEqual([]);
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
  });

  it("R1 histórico: nota de hospedagem antiga que já levou este consumo bloqueia a nota de consumo; cancelada, libera", async () => {
    withStored();
    const lodging = (status: string, scope: string, amount_cents: number, record: Record<string, unknown> = { textMentionsConsumption: true, sentAt: "2026-11-29T21:00:00Z" }) => {
      state.invoices = { available: true,
        invoices: new Map([["stays-synthetic", { id: "inv-1", reservation_external_id: "stays-synthetic", status, scope, number: "42", revision: 3, amount_cents, ...record }]]) }; };
    lodging("issued", "total", 117000);
    expect((await previewNfce(CHARGE, manualOptions)).blocks).toMatchObject([{ code: "INCLUDED_IN_LODGING", message: expect.stringContaining("nota antiga") }]);
    // Nota só de hospedagem antiga cuja sobra fecha com o consumo lançado à mão: ele está nela.
    lodging("issued", "lodging_only", 117000); extra.lodgingOnlyToday = 110000; extra.oldLodgingNote = { kind: "covers", keys: [CHARGE] };
    expect((await previewNfce(CHARGE, manualOptions)).blocks).toMatchObject([{ code: "INCLUDED_IN_LODGING" }]);
    // Os valores não fecham: bloqueia para conferência.
    extra.oldLodgingNote = { kind: "check" };
    expect((await previewNfce(CHARGE, manualOptions)).blocks).toMatchObject([{ code: "LODGING_NOTE_CHECK" }]);
    // Nota antiga que não levou este consumo: ele tem a nota dele.
    extra.oldLodgingNote = { kind: "none" };
    expect((await previewNfce(CHARGE, manualOptions)).canIssue).toBe(true);
    // Nota só de hospedagem NOVA (texto sem consumo, enviada depois da versão de 19:07): o consumo à mão tem a nota dele,
    // qualquer que seja o valor de hoje.
    lodging("issued", "lodging_only", 117000, { textMentionsConsumption: false, sentAt: "2026-11-30T15:00:00Z" }); extra.oldLodgingNote = { kind: "covers", keys: [CHARGE] };
    expect((await previewNfce(CHARGE, manualOptions)).canIssue).toBe(true);
    // Cancelada, a nota antiga não segura mais nada.
    lodging("cancelled", "total", 117000);
    expect((await previewNfce(CHARGE, manualOptions)).canIssue).toBe(true);
    expect(state.docs).toEqual([]);
  });

  it("o consumo mudou na reserva enquanto a nota era preparada: nada é enviado e o número volta para a fila", async () => {
    withStored();
    const seen = await previewNfce(CHARGE, manualOptions);
    state.beforeRecheck = null;
    state.core.signNfceXml.mockImplementationOnce((xml: string) => {
      // Entre a conferência e o envio, alguém corrigiu o lançamento na reserva.
      extra.manualCharge = { ...extra.manualCharge!, revision: 5 };
      return xml.replace("</NFe>", "<Signature><DigestValue>c3ludGhldGlj</DigestValue></Signature></NFe>");
    });
    expect(await code(issueManual(REQUEST_A, { expectedItemsHash: seen.itemsHash, paymentMethod: "pix" }))).toBe("ACCOUNT_CHANGED");
    expect(doc()).toMatchObject({ status: "rejected", rejection_code: "ACCOUNT_CHANGED" });
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
  });

  it("no ambiente de teste sai como nota de TESTE, sem olhar a nota de hospedagem", async () => {
    withStored();
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
    state.invoiceReads = 0;
    expect(await issueManual(REQUEST_A, { paymentMethod: "pix" })).toMatchObject({ outcome: "issued", document: { state: "test", environment: "homologation" } });
    expect(state.invoiceReads).toBe(0);
  });
});
describe("NFC-e issuance state machine", () => {
  it("reserves the number, records the signed XML before sending, sends once and stores the authorized note sealed", async () => {
    const order: string[] = [];
    state.core.authorizeNfce.mockImplementation(async () => {
      order.push(`post:${doc().status}:${doc().revision}:${doc().transmission_started_at ? "recorded" : "unrecorded"}`);
      // no instante do envio o XML assinado já está gravado, cifrado, na linha
      expect(sealed().signedXml).toContain(`NFe${keyFor(1)}`);
      return authorized(1);
    });
    const result = await issue(REQUEST_A, { consumerCpf: "529.982.247-25" });
    expect(order).toEqual(["post:submitting:2:recorded"]);
    // Nota do ambiente de teste nunca é anunciada como "emitida".
    expect(result).toMatchObject({ outcome: "issued", message: "Nota de teste nº 1 registrada no ambiente de teste. Sem valor fiscal.",
      document: { status: "issued", state: "test", number: 1, series: 1, environment: "homologation", accessKey: keyFor(1), protocol: PROTOCOL,
        amountCents: 7000, serviceFeeCents: 600, serviceFeeMode: "excluded", itemCount: 2, accountVersion: 9, consumerIdentified: true, revision: 3 } });
    expect(state.events.map(event => event.status)).toEqual(["submitting", "submitting", "issued"]);
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    expect(state.core.authorizeNfce.mock.calls[0][2]).toBe("homologation");
    // o que foi para o núcleo: itens crus classificados, pagamento = valor da nota, QR e chave de consulta configurados
    expect(state.core.buildNfceXml).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      environment: "homologation", series: 1, number: 1, consumerCpf: CPF, urlChave: "www.set.rn.gov.br/nfce/consulta",
      payments: [{ tPag: "20", amountCents: 7000 }],
      items: [expect.objectContaining({ description: "Água sem gás", quantity: 2, unitPriceCents: 500, totalCents: 1000, ncm: "22011000", cfop: "5405" }),
        expect.objectContaining({ description: "Bolinho", quantity: 1, unitPriceCents: 6000, totalCents: 6000, cfop: "5101" })] }));
    expect(state.core.appendSupplement).toHaveBeenCalledOnce();
    // guarda: CPF, itens, XML assinado e nfeProc só dentro do conteúdo cifrado
    const payload = sealed();
    expect(payload).toMatchObject({ version: 1, consumer: { cpf: CPF }, account: { id: ACCOUNT, version: 9, paymentMethod: "pix", paidCents: 7600 },
      nfeProcXml: expect.stringContaining(keyFor(1)), authorizationResponseXml: "<retEnviNFe>100</retEnviNFe>" });
    expect(JSON.stringify(doc())).not.toContain(CPF);
    expect(JSON.stringify(doc())).not.toContain("Bolinho");
    expect(state.clearMap).toHaveBeenCalled();
  });

  it("does not add the QR block twice when the core already returns it", async () => {
    state.core.signNfceXml.mockImplementation((xml: string) => xml.replace("</NFe>", "<infNFeSupl><qrCode>x</qrCode></infNFeSupl><Signature xmlns=\"http://www.w3.org/2000/09/xmldsig#\"></Signature></NFe>"));
    expect((await issue()).outcome).toBe("issued");
    expect(state.core.appendSupplement).not.toHaveBeenCalled();
  });

  it("two clicks with the same request make one note and one send", async () => {
    const results = await Promise.all([issue(REQUEST_A), issue(REQUEST_A)]);
    expect(state.docs).toHaveLength(1);
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    expect(doc()).toMatchObject({ status: "issued", number: 1 });
    expect(results.map(result => result.document.id)).toEqual([doc().id, doc().id]);
    // repetir depois de pronto devolve a mesma nota, sem reler a conta nem enviar
    expect(await issue(REQUEST_A)).toMatchObject({ outcome: "issued", document: { id: doc().id, number: 1 } });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    expect(state.lastNumber).toBe(1);
  });

  it("two clicks with different requests still make one note for the account", async () => {
    const results = await Promise.allSettled([issue(REQUEST_A), issue(REQUEST_B)]);
    expect(state.docs).toHaveLength(1);
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const refused = results.find(result => result.status === "rejected") as PromiseRejectedResult;
    expect(["IN_PROGRESS", "ALREADY_ISSUED"]).toContain((refused.reason as NfceError).code);
    // depois de emitida, um pedido novo é recusado antes de reservar qualquer número
    await expect(issue("c0000000-0000-4000-8000-000000000003")).rejects.toMatchObject({ code: "ALREADY_ISSUED", detail: { document: { number: 1 } } });
    expect(state.lastNumber).toBe(1);
  });

  it("refuses a request id that was already used for another account", async () => {
    await issue(REQUEST_A);
    expect(await code(issueNfce({ accountId: "99999999-9999-4999-8999-999999999999", requestId: REQUEST_A, actor: "synthetic-admin" }))).toBe("REQUEST_REUSED");
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
  });

  it("blocks when the account changed since the confirmation the person saw", async () => {
    const preview = await previewNfce(ACCOUNT);
    setBill({ version: 10 }, [line("minibar", WATER, "Água sem gás", 3, 500), line("pool_bar", SNACK, "Bolinho", 1, 6000)]);
    expect(await code(issue(REQUEST_A, { expectedAccountVersion: preview.accountVersion, expectedItemsHash: preview.itemsHash }))).toBe("ACCOUNT_CHANGED");
    expect(await code(issue(REQUEST_A, { expectedItemsHash: preview.itemsHash }))).toBe("ACCOUNT_CHANGED");
    expect(state.docs).toEqual([]);
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
  });

  it("valor confirmado (expectedAmountCents): se o valor de agora for outro, nada é enviado e a resposta leva o valor novo", async () => {
    const seen = await previewNfce(ACCOUNT);
    expect(seen.amountCents).toBe(7000);
    // entrou mais um item depois da confirmação
    setBill({ version: 10 }, [line("minibar", WATER, "Água sem gás", 3, 500), line("pool_bar", SNACK, "Bolinho", 1, 6000)]);
    const now = await previewNfce(ACCOUNT);
    await expect(issue(REQUEST_A, { expectedAmountCents: seen.amountCents, expectedItemsHash: seen.itemsHash })).rejects.toMatchObject({ code: "AMOUNT_CHANGED",
      detail: { text: "O valor da nota mudou para R$ 75,00. Confira e confirme de novo.",
        confirmation: { amountCents: 7500, itemsHash: now.itemsHash, accountVersion: 10 } } });
    expect(state.docs).toEqual([]);
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
    // confirmando o valor novo, a nota sai com ele
    expect(await issue(REQUEST_A, { expectedAmountCents: 7500, expectedItemsHash: now.itemsHash })).toMatchObject({ outcome: "issued", document: { amountCents: 7500 } });
  });

  it("valor igual mas itens diferentes do que a pessoa viu: também não envia", async () => {
    const seen = await previewNfce(ACCOUNT);
    // mesmo total (R$ 70,00), outra composição
    setBill({ version: 10 }, [line("minibar", WATER, "Água sem gás", 14, 500)]);
    await expect(issue(REQUEST_A, { expectedAmountCents: 7000, expectedItemsHash: seen.itemsHash })).rejects.toMatchObject({ code: "ACCOUNT_CHANGED",
      detail: { confirmation: { amountCents: 7000, accountVersion: 10 } } });
    expect(state.docs).toEqual([]);
  });

  it("com confirmação exigida (a rota), não emite sem o valor e o resumo da prévia: devolve o valor de agora", async () => {
    const seen = await previewNfce(ACCOUNT);
    for (const partial of [{}, { expectedAmountCents: 7000 }, { expectedItemsHash: seen.itemsHash }])
      await expect(issue(REQUEST_A, { requireConfirmation: true, ...partial })).rejects.toMatchObject({ code: "AMOUNT_CHANGED",
        detail: { text: "Confirme o valor da nota (R$ 70,00) antes de emitir.", confirmation: { amountCents: 7000, itemsHash: seen.itemsHash, accountVersion: 9 } } });
    expect(state.docs).toEqual([]);
    for (const expectedAmountCents of [0, -1, 70.5]) expect(await code(issue(REQUEST_A, { expectedAmountCents }))).toBe("INVALID_INPUT");
    expect(await issue(REQUEST_A, { requireConfirmation: true, expectedAmountCents: 7000, expectedItemsHash: seen.itemsHash })).toMatchObject({ outcome: "issued" });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
  });

  it("blocks when the account version changes at the instant of sending, and frees the number", async () => {
    state.beforeRecheck = () => { state.bill = { ...state.bill!, version: 10 }; };
    await expect(issue()).rejects.toMatchObject({ code: "ACCOUNT_CHANGED" });
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
    expect(doc()).toMatchObject({ status: "rejected", rejection_code: "ACCOUNT_CHANGED", transmission_started_at: null, access_key: null,
      rejection_message: "A conta mudou enquanto a nota era preparada. Nada foi enviado." });
    expect(doc().number_released_at).not.toBeNull();
    // a próxima emissão (conta já estável) reaproveita o número que nunca foi transmitido
    state.beforeRecheck = null;
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 1, accountVersion: 10 } });
    expect(state.lastNumber).toBe(1);
  });

  it("does not send when the account stops being paid or cannot be re-read at the instant of sending", async () => {
    state.beforeRecheck = () => { state.bill = { ...state.bill!, status: "open" }; };
    expect(await code(issue())).toBe("ACCOUNT_CHANGED");
    state.beforeRecheck = () => { state.billUnavailable = true; };
    setBill();
    expect(await code(issue(REQUEST_B))).toBe("SOURCE_UNAVAILABLE");
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
    expect(state.docs.map(item => item.status)).toEqual(["rejected", "rejected"]);
  });

  describe("R5: nunca sai nota de consumo de valor sem recebimento na reserva", () => {
    it("cobrança ainda não recebida (ou recebida em parte): pendente com a frase e o caminho; o pedido direto é recusado e nada é enviado", async () => {
      state.charges = [{ ...state.charges[0], distributedCents: 0 }];
      const preview = await previewNfce(ACCOUNT);
      expect(preview.canIssue).toBe(false);
      expect(preview.blocks).toEqual([{ code: "RECEIPT_MISSING", href: "/gestao/reservas/QA01",
        message: "Sem recebimento na reserva: a conta precisa estar paga e o recebimento lançado na reserva antes da nota. Recebido na reserva: R$ 0,00 de R$ 76,00." }]);
      // pedido montado à mão, com o valor e o resumo certos: o servidor recusa do mesmo jeito
      await expect(issue(REQUEST_A, { requireConfirmation: true, expectedAmountCents: 7000, expectedItemsHash: preview.itemsHash }))
        .rejects.toMatchObject({ code: "ISSUE_BLOCKED", detail: { text: expect.stringContaining("Sem recebimento na reserva") } });
      state.charges = [{ ...state.charges[0], distributedCents: 7599 }];
      expect((await previewNfce(ACCOUNT)).blocks[0].message).toContain("R$ 75,99 de R$ 76,00");
      expect(await code(issue(REQUEST_B))).toBe("ISSUE_BLOCKED");
      expect(state.docs).toEqual([]);
      expect(state.core.authorizeNfce).not.toHaveBeenCalled();
      // recebido por inteiro: a nota sai
      state.charges = [{ ...state.charges[0], distributedCents: 7600 }];
      expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued" });
    });

    it("cobrança cancelada, de outra reserva ou com valor diferente da conta: pendente, cada uma com a sua frase", async () => {
      state.charges = [{ ...state.charges[0], status: "cancelled", distributedCents: 0 }];
      state.reviews = [{ accountId: ACCOUNT, reservationExternalId: "stays-synthetic", reservationReference: "QA01", state: "linked", revision: 1 }];
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "RECEIPT_MISSING", message: expect.stringContaining("ainda não foi lançado na reserva") }]);
      setBill({ staysReservationId: "stays-synthetic" });
      state.charges = [{ ...state.charges[0], amountCents: 7000, distributedCents: 7000 }];
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "RECEIPT_MISSING",
        message: expect.stringContaining("Na reserva: R$ 70,00; na conta: R$ 76,00.") }]);
      expect(await code(issue())).toBe("ISSUE_BLOCKED");
      expect(state.docs).toEqual([]);
    });

    it("taxa dentro da nota (voutro): a nota vale o mesmo que a cobrança e sai quando ela está recebida", async () => {
      vi.stubEnv("FISCAL_NFCE_SERVICE_FEE_MODE", "voutro");
      expect(await previewNfce(ACCOUNT)).toMatchObject({ serviceFeeMode: "voutro", amountCents: 7600, serviceFeeCents: 600, canIssue: true });
      state.charges = [{ ...state.charges[0], distributedCents: 7000 }];
      expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "RECEIPT_MISSING" }]);
    });

    it("o recebimento desfeito no instante de enviar: nada é enviado e o número volta para a fila", async () => {
      state.beforeRecheck = () => { state.charges = [{ ...state.charges[0], distributedCents: 0 }]; };
      expect(await code(issue())).toBe("ACCOUNT_CHANGED");
      expect(state.core.authorizeNfce).not.toHaveBeenCalled();
      expect(doc()).toMatchObject({ status: "rejected", rejection_code: "ACCOUNT_CHANGED", transmission_started_at: null });
    });

    it("conta que já tem nota emitida continua valendo pela nota dela, sem o aviso de recebimento", async () => {
      expect(await issue()).toMatchObject({ outcome: "issued" });
      state.charges = [{ ...state.charges[0], distributedCents: 0 }];
      const preview = await previewNfce(ACCOUNT);
      expect(preview.blocks.map(block => block.code)).toEqual(["ALREADY_ISSUED"]);
      expect(preview.existing).toMatchObject({ status: "issued" });
    });
  });

  it("frees the number and sends nothing when the note cannot be built or signed", async () => {
    state.core.signNfceXml.mockImplementation(() => { throw new Error("CERTIFICATE_SIGNING_FAILED"); });
    expect(await code(issue())).toBe("PREPARATION_FAILED");
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
    expect(doc()).toMatchObject({ status: "rejected", rejection_code: "NOT_SENT", transmission_started_at: null });
    expect(doc().number_released_at).not.toBeNull();
  });

  it("does not send when the pre-send record cannot be written", async () => {
    state.failRpc = (name, args) => name === "transition_nfce_document" && args.next_status === "submitting" ? "FISCAL_FORBIDDEN" : null;
    expect(await code(issue())).toBe("FISCAL_UNAVAILABLE");
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
    expect(doc()).toMatchObject({ status: "submitting", revision: 1, transmission_started_at: null });
  });

  it("keeps the rejection code and reason, and frees the number only after the SEFAZ confirms the note is absent", async () => {
    state.core.authorizeNfce.mockResolvedValue({ outcome: "rejected", statusCode: "878", message: "Rejeição: Endereço do site da UF da Consulta por chave de acesso diverge do previsto",
      responseXml: "<retEnviNFe>878</retEnviNFe>" });
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "unknown", reason: "timeout", statusCode: null, message: null, responseXml: null });
    const result = await issue();
    expect(result).toMatchObject({ outcome: "rejected", document: { status: "rejected", state: "rejected", rejectionCode: "878", numberReleased: false,
      rejectionMessage: "Rejeição: Endereço do site da UF da Consulta por chave de acesso diverge do previsto" } });
    expect(result.message).toBe("A SEFAZ recusou a nota. Motivo: Rejeição: Endereço do site da UF da Consulta por chave de acesso diverge do previsto (código 878). Corrija e emita de novo.");
    expect(sealed().authorizationResponseXml).toBe("<retEnviNFe>878</retEnviNFe>");
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    // número ainda preso: a próxima tentativa usa outro
    expect(await issue(REQUEST_B)).toMatchObject({ document: { number: 2 } });
    // a consulta confirma que a nota 1 não consta: só agora o número volta a ficar livre
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "NF-e não consta na base de dados da SEFAZ", responseXml: "<retConsSitNFe>217</retConsSitNFe>" });
    expect(await queryNfce(String(doc(0).id), "synthetic-admin")).toMatchObject({ outcome: "rejected", document: { numberReleased: true, rejectionCode: "878" } });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(2);
  });

  it("número preso de nota recusada é reconferido antes de gastar um número novo, e volta a ser usado", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "rejected", statusCode: "778", message: "Rejeição: Informado NCM inexistente", responseXml: "<r>778</r>" });
    // a consulta logo depois da recusa falha: o número 1 fica preso
    state.core.queryNfceProtocol.mockRejectedValueOnce(new Error("timeout"));
    expect(await issue(REQUEST_A)).toMatchObject({ outcome: "rejected", document: { number: 1, numberReleased: false } });
    // na próxima emissão a SEFAZ confirma que a nota 1 não consta: o número volta para a fila e é reaproveitado
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q>217</q>" });
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 1 } });
    expect(state.docs.map(item => [item.status, item.number, item.number_released_at !== null])).toEqual([["rejected", 1, true], ["issued", 1, false]]);
    // só consulta, nunca reenvio da nota recusada
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(2);
    expect(state.core.queryNfceProtocol).toHaveBeenCalledTimes(2);
  });

  it("se a reconferência do número preso falhar, a emissão segue com número novo", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "rejected", statusCode: "778", message: "Rejeição: Informado NCM inexistente", responseXml: "<r>778</r>" });
    state.core.queryNfceProtocol.mockRejectedValue(new Error("timeout"));
    await issue(REQUEST_A);
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 2 } });
    expect(doc(0)).toMatchObject({ status: "rejected", number_released_at: null });
  });

  it("recusa ligada ao NÚMERO (inutilizado, denegado) nunca devolve o número à fila", async () => {
    for (const [index, statusCode] of ["206", "205", "218"].entries()) {
      state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "rejected", statusCode, message: "Rejeição ligada ao número", responseXml: "<r/>" });
      state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q/>" });
      const requestId = `c0000000-0000-4000-8000-00000000000${index}`;
      expect(await issue(requestId)).toMatchObject({ outcome: "rejected", document: { number: index + 1, rejectionCode: statusCode, numberReleased: false } });
      // nem a consulta manual libera
      expect(await queryNfce(String(doc(index).id), "synthetic-admin")).toMatchObject({ document: { numberReleased: false } });
    }
    // a próxima nota usa um número novo, e os três continuam presos
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 4 } });
    expect(state.docs.filter(item => item.status === "rejected").every(item => item.number_released_at === null)).toBe(true);
  });

  it("frees the number right away when the absence is confirmed in the same request", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "rejected", statusCode: "225", message: "Rejeição: Falha no Schema XML", responseXml: "<r/>" });
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q/>" });
    expect(await issue()).toMatchObject({ outcome: "rejected", document: { rejectionCode: "225", numberReleased: true } });
    // rejeitada é final: outra tentativa é outra linha, e reaproveita o número liberado
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 1 } });
    expect(state.docs.map(item => [item.status, item.number])).toEqual([["rejected", 1], ["issued", 1]]);
    // o mesmo pedido da nota recusada continua devolvendo a recusa, sem reenviar
    expect(await issue(REQUEST_A)).toMatchObject({ outcome: "rejected", document: { rejectionCode: "225" } });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(2);
  });

  it("falha com CERTEZA de que nada saiu (conexão que nem abriu, conferência local): encerra como não enviada e devolve o número", async () => {
    // 1) o transporte avisa que a conexão com a SEFAZ nem chegou a abrir
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "unknown", reason: "network", statusCode: null, message: "x", responseXml: null, notSent: true });
    const first = await issue();
    expect(first).toMatchObject({ outcome: "rejected", document: { status: "rejected", rejectionCode: "NOT_SENT", numberReleased: true, number: 1 } });
    expect(first.message).toContain("nada foi enviado");
    expect(first.message).toContain("Situação");
    expect(state.core.queryNfceProtocol).not.toHaveBeenCalled();
    // a conta não fica presa: a prévia volta a liberar e o próximo pedido reaproveita o número 1
    expect((await previewNfce(ACCOUNT)).canIssue).toBe(true);
    // 2) a conferência local do núcleo recusa antes de qualquer envio
    state.core.authorizeNfce.mockRejectedValueOnce(Object.assign(new Error("NFCE_XML_INVALID"), { name: "NfceNotTransmittedError" }));
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "rejected", document: { rejectionCode: "NOT_SENT", numberReleased: true, number: 1 } });
    // 3) falhas assim não contam para o limite do número: a terceira tentativa ainda usa o número 1 e emite
    const third = await issueNfce({ accountId: ACCOUNT, requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", actor: "synthetic-admin" });
    expect(third).toMatchObject({ outcome: "issued", document: { number: 1 } });
    // erro qualquer do envio continua sendo "pode ter chegado": nunca vira não enviada
  });

  it("número recusado 3 vezes depois de transmitido: a série para e pede a decisão de uma pessoa, nada é pulado em silêncio", async () => {
    const rejected = { outcome: "rejected", statusCode: "464", message: "Rejeição sintética de conteúdo", responseXml: "<r>464</r>" };
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q/>" });
    for (const [index, requestId] of ["aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002", "aaaaaaaa-0000-4000-8000-000000000003"].entries()) {
      state.core.authorizeNfce.mockResolvedValueOnce(rejected);
      expect(await issueNfce({ accountId: ACCOUNT, requestId, actor: "synthetic-admin" }), `tentativa ${index + 1}`)
        .toMatchObject({ outcome: "rejected", document: { number: 1, numberReleased: true } });
    }
    const sends = state.core.authorizeNfce.mock.calls.length;
    const blocked = await issueNfce({ accountId: ACCOUNT, requestId: "aaaaaaaa-0000-4000-8000-000000000004", actor: "synthetic-admin" }).catch(error => error);
    expect(blocked).toMatchObject({ code: "NUMBER_REVIEW" });
    expect(blocked.detail.text).toContain("O número 1 desta série foi recusado 3 vezes");
    expect(blocked.detail.text).toContain("Fiscal > Situação");
    // nada foi enviado e nenhum número novo foi gasto
    expect(state.core.authorizeNfce.mock.calls.length).toBe(sends);
    expect(state.lastNumber).toBe(1);
    expect(state.docs).toHaveLength(3);
  });

  it("marks an uncertain answer as unknown and never sends again without a protocol query", async () => {
    state.core.authorizeNfce.mockRejectedValueOnce(new Error("socket hang up"));
    const result = await issue();
    expect(result).toMatchObject({ outcome: "unknown", document: { status: "unknown", state: "processing", accessKey: keyFor(1) },
      message: "Não foi possível confirmar se a SEFAZ registrou a nota. Não emita de novo: use \"Consultar resultado\"." });
    // nada de consulta automática depois de um envio sem resposta
    expect(state.core.queryNfceProtocol).not.toHaveBeenCalled();
    // mesmo pedido, outro pedido, outro clique: ninguém reenvia
    expect(await issue(REQUEST_A)).toMatchObject({ outcome: "unknown" });
    await expect(issue(REQUEST_B)).rejects.toMatchObject({ code: "IN_PROGRESS" });
    expect((await previewNfce(ACCOUNT)).blocks).toMatchObject([{ code: "IN_PROGRESS" }]);
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    expect(state.docs).toHaveLength(1);
  });

  it("leaves unknown only through the protocol query: authorized becomes issued with the stored signed XML", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "unknown", reason: "timeout", statusCode: null, message: null, responseXml: null });
    await issue();
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "unknown", reason: "service_unavailable", statusCode: "108", message: "Serviço paralisado", responseXml: null });
    expect(await code(queryNfce(String(doc().id), "synthetic-admin"))).toBe("QUERY_PENDING");
    expect(doc().status).toBe("unknown");
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "authorized", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "2026-11-20T09:00:05-03:00",
      statusCode: "100", message: "Autorizado", protNFeXml: "<protNFe>q</protNFe>", responseXml: "<retConsSitNFe>100</retConsSitNFe>" });
    expect(await queryNfce(String(doc().id), "synthetic-admin")).toMatchObject({ outcome: "issued", document: { status: "issued", protocol: PROTOCOL, number: 1 } });
    expect(state.core.buildNfeProc).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`NFe${keyFor(1)}`), "<protNFe>q</protNFe>");
    expect(sealed()).toMatchObject({ nfeProcXml: expect.stringContaining("<protNFe>q</protNFe>"), queryResponseXml: "<retConsSitNFe>100</retConsSitNFe>" });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    expect(state.events.map(event => event.status)).toEqual(["submitting", "submitting", "unknown", "issued"]);
  });

  it("accepts 'absent' for an unanswered send only after the safety interval, then frees the account and the number", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "unknown", reason: "timeout", statusCode: null, message: null, responseXml: null });
    await issue();
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q/>" });
    // logo depois do envio a nota ainda pode estar a caminho: "não consta" não conclui nada
    vi.setSystemTime(new Date(Date.parse(String(doc().transmission_started_at)) + 60_000));
    expect(await code(queryNfce(String(doc().id), "synthetic-admin"))).toBe("QUERY_PENDING");
    expect(doc()).toMatchObject({ status: "unknown", number_released_at: null });
    vi.setSystemTime(new Date(Date.parse(String(doc().transmission_started_at)) + 6 * 60_000));
    expect(await queryNfce(String(doc().id), "synthetic-admin")).toMatchObject({ outcome: "rejected", document: { rejectionCode: "217", numberReleased: true } });
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 1 } });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(2);
  });

  it("resolves a 'duplicate' answer with an immediate protocol query, still without resending", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "unknown", reason: "duplicate", statusCode: "204", message: "Duplicidade de NF-e", responseXml: "<r>204</r>" });
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "authorized", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "2026-11-20T09:00:05-03:00",
      statusCode: "100", message: "Autorizado", protNFeXml: "<protNFe>q</protNFe>", responseXml: "<q>100</q>" });
    expect(await issue()).toMatchObject({ outcome: "issued", document: { status: "issued", protocol: PROTOCOL } });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
  });

  it("never frees a number the SEFAZ says already belongs to another note", async () => {
    // número 1 usado fora do sistema: a SEFAZ acusa duplicidade e a nossa chave não consta
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "unknown", reason: "duplicate", statusCode: "539", message: "Duplicidade de NF-e, com diferença na Chave de Acesso", responseXml: "<r>539</r>" });
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q>217</q>" });
    const first = await issue();
    expect(first).toMatchObject({ outcome: "rejected", document: { rejectionCode: "539", numberReleased: false },
      message: "A SEFAZ informou que já existe outra nota com este número. Nada foi emitido; a próxima tentativa usa outro número." });
    // consultar de novo não libera o número ocupado
    expect(await queryNfce(String(doc().id), "synthetic-admin")).toMatchObject({ outcome: "rejected", document: { numberReleased: false } });
    // a próxima tentativa anda para o número seguinte, em vez de repetir a duplicidade para sempre
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 2 } });
    // a mesma proteção quando a duplicidade chega como recusa direta
    state.docs = []; state.lastNumber = 0; setBill();
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "rejected", statusCode: "204", message: "Rejeição: Duplicidade de NF-e", responseXml: "<r>204</r>" });
    expect(await issue("c0000000-0000-4000-8000-000000000003")).toMatchObject({ outcome: "rejected", document: { rejectionCode: "204", numberReleased: false } });
    expect(await issue("c0000000-0000-4000-8000-000000000004")).toMatchObject({ outcome: "issued", document: { number: 2 } });
  });

  it("treats an authorization that does not match the sent note as uncertain", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ ...authorized(1), accessKey: keyFor(77) });
    expect(await issue()).toMatchObject({ outcome: "unknown", document: { status: "unknown", protocol: null } });
    state.core.authorizeNfce.mockResolvedValueOnce({ ...authorized(1), protocol: "123" });
    setBill();
    state.docs = []; state.lastNumber = 0;
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "unknown" });
  });

  it("recovers by query when the note was authorized but the result could not be recorded", async () => {
    state.failRpc = (name, args) => name === "transition_nfce_document" && args.next_status === "issued" ? "FISCAL_FORBIDDEN" : null;
    await expect(issue()).rejects.toMatchObject({ code: "NFCE_UNCERTAIN", detail: { document: { status: "submitting" } } });
    expect(doc()).toMatchObject({ status: "submitting", protocol: null });
    expect(doc().transmission_started_at).not.toBeNull();
    state.failRpc = null;
    await expect(issue(REQUEST_B)).rejects.toMatchObject({ code: "IN_PROGRESS" });
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "authorized", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "2026-11-20T09:00:05-03:00",
      statusCode: "100", message: "Autorizado", protNFeXml: "<protNFe>q</protNFe>", responseXml: "<q>100</q>" });
    expect(await queryNfce(String(doc().id), "synthetic-admin")).toMatchObject({ outcome: "issued" });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
  });

  it("closes a number reservation that never reached the SEFAZ, but not while it may still be in progress", async () => {
    state.failRpc = (name, args) => name === "transition_nfce_document" && args.next_status === "submitting" ? "FISCAL_FORBIDDEN" : null;
    await issue().catch(() => undefined);
    state.failRpc = null;
    expect(await issue(REQUEST_A)).toMatchObject({ outcome: "processing", document: { status: "submitting" } });
    expect(await code(queryNfce(String(doc().id), "synthetic-admin"))).toBe("NFCE_PREPARING");
    vi.setSystemTime(new Date(Date.parse(String(doc().created_at)) + 3 * 60_000));
    expect(await queryNfce(String(doc().id), "synthetic-admin")).toMatchObject({ outcome: "rejected",
      document: { rejectionCode: "NOT_SENT", numberReleased: true }, message: "A nota não chegou a ser enviada para a SEFAZ. A conta pode ter a nota emitida de novo." });
    expect(state.core.queryNfceProtocol).not.toHaveBeenCalled();
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 1 } });
  });

  it("records a denial reported by the query as rejected without freeing the number", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "unknown", reason: "timeout", statusCode: null, message: null, responseXml: null });
    await issue();
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "denied", statusCode: "302", message: "Uso Denegado: Irregularidade fiscal do destinatário", responseXml: "<q>302</q>" });
    expect(await queryNfce(String(doc().id), "synthetic-admin")).toMatchObject({ outcome: "rejected", document: { rejectionCode: "302", numberReleased: false } });
  });

  it("validates the request before anything else", async () => {
    expect(await code(issue("not-a-uuid"))).toBe("INVALID_INPUT");
    expect(await code(issueNfce({ accountId: "x", requestId: REQUEST_A, actor: "synthetic-admin" }))).toBe("INVALID_INPUT");
    expect(await code(issue(REQUEST_A, { actor: " " }))).toBe("INVALID_INPUT");
    expect(await code(issue(REQUEST_A, { consumerCpf: "52998224724" }))).toBe("CONSUMER_INVALID");
    expect(await code(issue(REQUEST_A, { consumerCpf: "11222333000181" }))).toBe("CONSUMER_INVALID");
    expect(await code(issue(REQUEST_A, { expectedItemsHash: "abc" }))).toBe("INVALID_INPUT");
    expect(state.docs).toEqual([]);
    // sem CPF a nota sai sem consumidor identificado
    expect(await issue(REQUEST_A, { consumerCpf: "" })).toMatchObject({ document: { consumerIdentified: false } });
    expect(sealed().consumer).toEqual({ cpf: null });
  });
});

describe("NFC-e cancellation, files and service probe", () => {
  const REASON = "Nota emitida com item lançado por engano";

  it("cancels an issued note by event, recording the request before sending it", async () => {
    await issue();
    state.core.sendCancelEvent.mockImplementation(async (eventXml: string) => {
      // o evento ASSINADO é gravado antes do envio, e é exatamente ele que segue para a SEFAZ
      expect(eventXml).toBe(`<evento>${keyFor(1)}<Signature>synthetic</Signature></evento>`);
      expect(sealed().cancellation).toMatchObject({ reason: REASON, eventXml });
      expect(doc()).toMatchObject({ status: "issued", revision: 4 });
      return { outcome: "cancelled", statusCode: "135", message: "Evento registrado e vinculado a NF-e", protocol: "124260000000099",
        registeredAt: "2026-11-20T09:20:00-03:00", procEventoXml: "<procEventoNFe>synthetic</procEventoNFe>", responseXml: "<retEnvEvento>135</retEnvEvento>" };
    });
    const result = await cancelNfce(String(doc().id), `  ${REASON}  `, "synthetic-admin");
    expect(result).toMatchObject({ outcome: "cancelled", message: "Nota de teste nº 1 cancelada no ambiente de teste.",
      document: { status: "cancelled", state: "cancelled", cancellationReason: REASON, cancellationProtocol: "124260000000099", protocol: PROTOCOL } });
    expect(state.core.buildCancelEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ environment: "homologation", cnpj: SYNTHETIC_CNPJ,
      accessKey: keyFor(1), protocol: PROTOCOL, reason: REASON }));
    expect(sealed().cancellation).toMatchObject({ procEventoXml: "<procEventoNFe>synthetic</procEventoNFe>", protocol: "124260000000099" });
    // cancelada é final: cancelar de novo não envia outro evento; a conta pode ter nova nota
    expect(await cancelNfce(String(doc().id), REASON, "synthetic-admin")).toMatchObject({ outcome: "cancelled" });
    expect(state.core.sendCancelEvent).toHaveBeenCalledTimes(1);
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { number: 2 } });
  });

  it("requires a 15 to 255 character reason and an issued note, and the issuance switch on", async () => {
    await issue();
    const id = String(doc().id);
    expect(await code(cancelNfce(id, "curto", "synthetic-admin"))).toBe("CANCEL_REASON_INVALID");
    expect(await code(cancelNfce(id, "x".repeat(256), "synthetic-admin"))).toBe("CANCEL_REASON_INVALID");
    expect(await code(cancelNfce("d0000000-0000-4000-8000-999999999999", REASON, "synthetic-admin"))).toBe("NFCE_NOT_FOUND");
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "false");
    expect(await code(cancelNfce(id, REASON, "synthetic-admin"))).toBe("ISSUANCE_DISABLED");
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "true");
    state.docs[0] = { ...doc(), status: "unknown", protocol: null };
    expect(await code(cancelNfce(id, REASON, "synthetic-admin"))).toBe("NOT_ISSUED");
    expect(state.core.sendCancelEvent).not.toHaveBeenCalled();
  });

  it("keeps the note issued when the SEFAZ refuses or does not answer the cancellation", async () => {
    await issue();
    const id = String(doc().id);
    state.core.sendCancelEvent.mockResolvedValueOnce({ outcome: "rejected", statusCode: "501", message: "Rejeição: Pedido de Cancelamento intempestivo", responseXml: "<r>501</r>" });
    await expect(cancelNfce(id, REASON, "synthetic-admin")).rejects.toMatchObject({ code: "CANCEL_REJECTED",
      detail: { text: "A SEFAZ não aceitou o cancelamento. Motivo: Rejeição: Pedido de Cancelamento intempestivo (código 501). A nota continua emitida." } });
    expect(doc().status).toBe("issued");
    expect(sealed().cancellation).toMatchObject({ responseXml: "<r>501</r>" });
    state.core.sendCancelEvent.mockRejectedValueOnce(new Error("timeout"));
    expect(await code(cancelNfce(id, REASON, "synthetic-admin"))).toBe("CANCEL_UNCERTAIN");
    expect(doc().status).toBe("issued");
    // a consulta descobre o cancelamento que ficou sem resposta
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "cancelled", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "2026-11-20T09:00:05-03:00",
      statusCode: "101", message: "Cancelamento de NF-e homologado", protNFeXml: "<protNFe/>", responseXml: "<q>101</q>",
      cancellation: { protocol: "124260000000099", registeredAt: "2026-11-20T09:20:00-03:00", procEventoXml: "<procEventoNFe>q</procEventoNFe>" } });
    expect(await queryNfce(id, "synthetic-admin")).toMatchObject({ outcome: "cancelled", document: { status: "cancelled", cancellationReason: REASON, cancellationProtocol: "124260000000099" } });
  });

  it("cancelar exige o servidor no MESMO ambiente da nota; nada é enviado com ambiente diferente ou ausente", async () => {
    await issue();
    const id = String(doc().id);
    // nota de teste, servidor agora em produção
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
    await expect(cancelNfce(id, REASON, "synthetic-admin")).rejects.toMatchObject({ code: "ENVIRONMENT_MISMATCH",
      detail: { text: "Esta nota foi emitida no ambiente de teste, mas o servidor está configurado para o ambiente de produção. "
        + "O cancelamento só é feito com o servidor no mesmo ambiente da nota. Nada foi enviado." } });
    // nota de produção (emitida com o servidor em produção), servidor depois trocado para teste
    expect(await issue(REQUEST_B)).toMatchObject({ outcome: "issued", document: { environment: "production", state: "issued" } });
    const productionId = String(doc(1).id);
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "homologation");
    await expect(cancelNfce(productionId, REASON, "synthetic-admin")).rejects.toMatchObject({ code: "ENVIRONMENT_MISMATCH",
      detail: { text: expect.stringContaining("emitida no ambiente de produção, mas o servidor está configurado para o ambiente de teste") } });
    // ambiente não configurado: nada é enviado, mesmo que a leitura das telas caia em "produção"
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "");
    expect(await code(cancelNfce(productionId, REASON, "synthetic-admin"))).toBe("CONFIGURATION_MISSING");
    expect(await code(cancelNfce(id, REASON, "synthetic-admin"))).toBe("CONFIGURATION_MISSING");
    expect(state.core.buildCancelEvent).not.toHaveBeenCalled();
    expect(state.core.sendCancelEvent).not.toHaveBeenCalled();
    expect(doc(0)).toMatchObject({ status: "issued", revision: 3 });
    expect(doc(1)).toMatchObject({ status: "issued", revision: 3 });
    // com o servidor de volta no ambiente da nota, o cancelamento segue normalmente
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
    state.core.sendCancelEvent.mockResolvedValueOnce({ outcome: "cancelled", statusCode: "135", message: "Evento registrado", protocol: "124260000000099",
      registeredAt: "2026-11-20T09:20:00-03:00", procEventoXml: "<procEventoNFe>synthetic</procEventoNFe>", responseXml: "<r>135</r>" });
    expect(await cancelNfce(productionId, REASON, "synthetic-admin")).toMatchObject({ outcome: "cancelled" });
    expect(state.core.sendCancelEvent).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.anything(), "production");
  });

  it("consultar exige a chave ligada e usa sempre o ambiente gravado na nota", async () => {
    await issue();
    const id = String(doc().id);
    const before = structuredClone(doc());
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "false");
    await expect(queryNfce(id, "synthetic-admin")).rejects.toMatchObject({ code: "ISSUANCE_DISABLED",
      detail: { text: "A emissão de notas de consumo está desligada no servidor. Nenhuma consulta foi feita e a nota não foi alterada." } });
    expect(state.core.queryNfceProtocol).not.toHaveBeenCalled();
    expect(doc()).toEqual(before);
    // servidor em produção, nota de teste: a consulta segue no ambiente da nota
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "true");
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "authorized", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "x", statusCode: "100", message: "ok", protNFeXml: "<p/>", responseXml: "<q/>" });
    expect(await queryNfce(id, "synthetic-admin")).toMatchObject({ outcome: "issued" });
    expect(state.core.queryNfceProtocol).toHaveBeenCalledExactlyOnceWith(keyFor(1), expect.anything(), "homologation");
  });

  it("repetir o cancelamento depois de uma resposta incerta nunca grava 'cancelada' sem protocolo nem documento do evento", async () => {
    await issue();
    const id = String(doc().id);
    // 1) o evento chega à SEFAZ, mas a resposta se perde
    state.core.sendCancelEvent.mockRejectedValueOnce(new Error("timeout"));
    state.core.queryNfceProtocol.mockRejectedValueOnce(new Error("timeout"));
    expect(await code(cancelNfce(id, REASON, "synthetic-admin"))).toBe("CANCEL_UNCERTAIN");
    expect(doc().status).toBe("issued");
    // 2) a pessoa clica em cancelar de novo: a SEFAZ responde "já registrado" (573), sem protocolo nem documento.
    //    A consulta também não responde: a nota continua emitida, nunca "cancelada" pela metade.
    const duplicate = { outcome: "cancelled", statusCode: "573", message: "Rejeição: Duplicidade de Evento", protocol: null, registeredAt: null, procEventoXml: null, responseXml: "<r>573</r>" };
    state.core.sendCancelEvent.mockResolvedValueOnce(duplicate);
    state.core.queryNfceProtocol.mockRejectedValueOnce(new Error("timeout"));
    expect(await code(cancelNfce(id, REASON, "synthetic-admin"))).toBe("CANCEL_UNCERTAIN");
    expect(doc()).toMatchObject({ status: "issued", cancelled_at: null, cancellation_protocol: null });
    // 3) de novo, e agora a consulta traz o cancelamento completo: aí sim fica cancelada, com protocolo e documento
    state.core.sendCancelEvent.mockResolvedValueOnce(duplicate);
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "cancelled", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "2026-11-20T09:00:05-03:00",
      statusCode: "101", message: "Cancelamento de NF-e homologado", protNFeXml: "<protNFe/>", responseXml: "<q>101</q>",
      cancellation: { protocol: "124260000000099", registeredAt: "2026-11-20T09:20:00-03:00", procEventoXml: "<procEventoNFe>q</procEventoNFe>" } });
    expect(await cancelNfce(id, REASON, "synthetic-admin")).toMatchObject({ outcome: "cancelled",
      document: { status: "cancelled", cancellationProtocol: "124260000000099", cancellationReason: REASON } });
    expect(sealed().cancellation).toMatchObject({ procEventoXml: "<procEventoNFe>q</procEventoNFe>", protocol: "124260000000099" });
    expect((await getNfceXml(id, "cancellation")).xml).toBe("<procEventoNFe>q</procEventoNFe>");
  });

  it("cancelamento registrado pela consulta sem o arquivo do evento: a consulta seguinte completa o arquivo, sem mudar data nem motivo", async () => {
    await issue();
    const id = String(doc().id);
    const cancelledOutside = (procEventoXml: string | null) => ({ outcome: "cancelled", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "2026-11-20T09:00:05-03:00",
      statusCode: "101", message: "Cancelamento de NF-e homologado", protNFeXml: "<protNFe/>", responseXml: "<q>101</q>",
      cancellation: { protocol: "124260000000099", registeredAt: "2026-11-20T09:20:00-03:00", procEventoXml } });
    state.core.queryNfceProtocol.mockResolvedValueOnce(cancelledOutside(null));
    expect(await queryNfce(id, "synthetic-admin")).toMatchObject({ outcome: "cancelled", document: { status: "cancelled", cancellationProtocol: "124260000000099" } });
    const recorded = structuredClone(doc());
    // sem o arquivo, o download avisa o que fazer
    await expect(getNfceXml(id, "cancellation")).rejects.toMatchObject({ code: "DOCUMENT_UNAVAILABLE", detail: { text: expect.stringContaining("Consultar resultado") } });
    // a SEFAZ ainda não devolve o arquivo: nada muda
    state.core.queryNfceProtocol.mockResolvedValueOnce(cancelledOutside(null));
    const waiting = await queryNfce(id, "synthetic-admin");
    expect(waiting.message).toContain("ainda não devolveu o arquivo do cancelamento");
    expect(doc()).toEqual(recorded);
    // agora devolve: só o conteúdo guardado muda
    state.core.queryNfceProtocol.mockResolvedValueOnce(cancelledOutside("<procEventoNFe>completo</procEventoNFe>"));
    const completed = await queryNfce(id, "synthetic-admin");
    expect(completed).toMatchObject({ outcome: "cancelled", document: { status: "cancelled", cancellationProtocol: "124260000000099" } });
    expect(completed.message).toContain("O arquivo do cancelamento foi guardado");
    expect(doc()).toMatchObject({ status: "cancelled", cancelled_at: recorded.cancelled_at, cancellation_reason: recorded.cancellation_reason, revision: Number(recorded.revision) + 1 });
    expect((await getNfceXml(id, "cancellation")).xml).toBe("<procEventoNFe>completo</procEventoNFe>");
    // com o arquivo guardado, consultar de novo não fala mais com a SEFAZ
    const calls = state.core.queryNfceProtocol.mock.calls.length;
    await queryNfce(id, "synthetic-admin");
    expect(state.core.queryNfceProtocol.mock.calls.length).toBe(calls);
  });

  it("recusa por causa do NÚMERO não tem o que conferir: a consulta responde sem falar com a SEFAZ", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "rejected", statusCode: "206", message: "Rejeição: número inutilizado", responseXml: "<r>206</r>" });
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q/>" });
    expect(await issue()).toMatchObject({ outcome: "rejected", document: { rejectionCode: "206", numberReleased: false } });
    const calls = state.core.queryNfceProtocol.mock.calls.length;
    expect(await queryNfce(String(doc().id), "synthetic-admin")).toMatchObject({ outcome: "rejected", document: { numberReleased: false } });
    expect(state.core.queryNfceProtocol.mock.calls.length).toBe(calls);
  });

  it("confirms an issued note by query without changing it, and refuses to guess on a contradictory answer", async () => {
    await issue();
    const id = String(doc().id);
    const before = structuredClone(doc());
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "authorized", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "x", statusCode: "100", message: "ok", protNFeXml: "<p/>", responseXml: "<q/>" });
    expect(await queryNfce(id, "synthetic-admin")).toMatchObject({ outcome: "issued" });
    expect(doc()).toEqual(before);
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q/>" });
    expect(await code(queryNfce(id, "synthetic-admin"))).toBe("NFCE_INCONSISTENT");
    state.core.queryNfceProtocol.mockRejectedValueOnce(new Error("network"));
    expect(await code(queryNfce(id, "synthetic-admin"))).toBe("QUERY_UNAVAILABLE");
    expect(doc()).toEqual(before);
  });

  it("serves the PDF and the XML only for issued or cancelled notes, opening the sealed content", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "unknown", reason: "timeout", statusCode: null, message: null, responseXml: null });
    await issue();
    const id = String(doc().id);
    expect(await code(getNfcePdf(id))).toBe("NOT_ISSUED");
    expect(await code(getNfceXml(id))).toBe("NOT_ISSUED");
    state.core.queryNfceProtocol.mockResolvedValueOnce({ outcome: "authorized", accessKey: keyFor(1), protocol: PROTOCOL, receivedAt: "2026-11-20T09:00:05-03:00",
      statusCode: "100", message: "ok", protNFeXml: "<protNFe>q</protNFe>", responseXml: "<q/>" });
    await queryNfce(id, "synthetic-admin");
    const pdf = await getNfcePdf(id);
    expect(pdf).toMatchObject({ filename: "nfce-1-serie-1.pdf", cancelled: false });
    expect([...pdf.pdf]).toEqual([37, 80, 68, 70]);
    expect(state.core.renderDanfeNfcePdf).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("<nfeProc>"), { cancelled: false });
    expect(await getNfceXml(id)).toEqual({ filename: `nfce-${keyFor(1)}.xml`, xml: expect.stringContaining("<protNFe>q</protNFe>") });
    expect(await code(getNfceXml(id, "cancellation"))).toBe("DOCUMENT_UNAVAILABLE");
    expect(await code(getNfcePdf("d0000000-0000-4000-8000-999999999999"))).toBe("NFCE_NOT_FOUND");
    expect(await code(getNfcePdf("not-a-uuid"))).toBe("NFCE_NOT_FOUND");
  });

  it("probes the SEFAZ service only when configured, and caches the answer", async () => {
    state.core.nfceServiceStatus.mockResolvedValue({ environment: "homologation", state: "online", statusCode: "107", message: "Serviço em Operação", checkedAt: "2026-11-20T12:00:00Z" });
    expect(await getNfceServiceStatus()).toMatchObject({ state: "online", statusCode: "107" });
    expect(await getNfceServiceStatus()).toMatchObject({ state: "online" });
    expect(state.core.nfceServiceStatus).toHaveBeenCalledTimes(1);
    expect(state.core.nfceServiceStatus.mock.calls[0][0]).toBe("homologation");
    clearNfceServiceStatusCache();
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", "");
    expect(await getNfceServiceStatus()).toMatchObject({ environment: "homologation", state: "unconfigured" });
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "");
    expect(await getNfceServiceStatus()).toMatchObject({ environment: "production", state: "unconfigured" });
    expect(state.core.nfceServiceStatus).toHaveBeenCalledTimes(1);
  });

  it("turns every error into a plain sentence and never leaks raw text", () => {
    expect(nfceErrorMessage(new NfceError("ISSUANCE_DISABLED"))).toEqual({ code: "ISSUANCE_DISABLED", message: "A emissão de notas de consumo ainda não foi ligada no servidor. Nada foi enviado." });
    expect(nfceErrorMessage(new NfceError("ISSUE_BLOCKED", { text: "Falta vincular o produto \"X\"." }))).toEqual({ code: "ISSUE_BLOCKED", message: "Falta vincular o produto \"X\"." });
    expect(nfceErrorMessage(new Error("relation gestao.nfce_documents does not exist"))).toEqual({ code: "FISCAL_UNAVAILABLE",
      message: "Não foi possível concluir. Atualize a página e confira a situação da nota antes de tentar de novo." });
  });
});

describe("NFC-e com o cliente identificado: CPF ou CNPJ e nome (tudo opcional)", () => {
  // CNPJ de exemplo dos manuais do dígito verificador; empresa e hóspede inventados.
  const CNPJ = "11444777000161";
  const COMPANY = "EMPRESA SINTETICA DE TESTES LTDA";
  /** O que o núcleo recebia para montar a nota antes de existir CNPJ e nome: nenhuma chave a mais. */
  const LEGACY_BUILD_KEYS = ["consumerCpf", "emitter", "environment", "issuedAt", "items", "number", "payments", "qr", "series", "softwareVersion", "urlChave"];
  const built = () => state.core.buildNfceXml.mock.calls[0][0] as Record<string, unknown>;

  it("CNPJ e razão social: vão para o núcleo, ficam só no conteúdo cifrado e a nota fica marcada como identificada", async () => {
    const result = await issue(REQUEST_A, { consumerDocument: "11.444.777/0001-61", consumerName: `  EMPRESA SINTETICA\tDE TESTES LTDA ` });
    expect(result).toMatchObject({ outcome: "issued", document: { status: "issued", number: 1, consumerIdentified: true, amountCents: 7000 } });
    expect(state.core.buildNfceXml).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ consumerCpf: null, consumerDocument: CNPJ, consumerName: COMPANY,
      environment: "homologation", number: 1, payments: [{ tPag: "20", amountCents: 7000 }] }));
    expect(Object.keys(built()).sort()).toEqual([...LEGACY_BUILD_KEYS, "consumerDocument", "consumerName"].sort());
    expect(sealed().consumer).toEqual({ cpf: null, cnpj: CNPJ, name: COMPANY });
    // fora do conteúdo cifrado (a linha da nota e o histórico) não há documento nem nome
    for (const plain of [JSON.stringify(doc()), JSON.stringify(state.events), JSON.stringify(result)]) {
      expect(plain).not.toContain(CNPJ);
      expect(plain).not.toContain("EMPRESA SINTETICA DE TESTES");
    }
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
  });

  it("CPF e nome pelo campo novo: o CPF segue no campo de sempre do núcleo e o nome vai junto", async () => {
    const result = await issue(REQUEST_A, { consumerDocument: "529.982.247-25", consumerName: "Hóspede Sintético" });
    expect(result).toMatchObject({ outcome: "issued", document: { consumerIdentified: true } });
    expect(built()).toMatchObject({ consumerCpf: CPF, consumerName: "Hóspede Sintético" });
    expect(Object.keys(built()).sort()).toEqual([...LEGACY_BUILD_KEYS, "consumerName"].sort());
    expect(sealed().consumer).toEqual({ cpf: CPF, name: "Hóspede Sintético" });
    expect(JSON.stringify(doc())).not.toContain(CPF);
    expect(JSON.stringify(doc())).not.toContain("Hóspede Sintético");
  });

  it("nota SEM documento: o núcleo recebe exatamente o pedido de antes e o conteúdo guardado é o de antes", async () => {
    const result = await issue(REQUEST_A);
    expect(result).toMatchObject({ outcome: "issued", document: { consumerIdentified: false } });
    expect(Object.keys(built()).sort()).toEqual(LEGACY_BUILD_KEYS);
    expect(built().consumerCpf).toBeNull();
    expect(sealed().consumer).toEqual({ cpf: null });
    expect(Object.keys(sealed().consumer)).toEqual(["cpf"]);
    expect(doc().consumer_identified).toBe(false);
  });

  it("os campos novos vazios ou nulos também são nota sem documento, igual à de antes", async () => {
    const result = await issue(REQUEST_A, { consumerDocument: "", consumerName: "   ", consumerCpf: null });
    expect(result).toMatchObject({ outcome: "issued", document: { consumerIdentified: false } });
    expect(Object.keys(built()).sort()).toEqual(LEGACY_BUILD_KEYS);
    expect(built().consumerCpf).toBeNull();
    expect(sealed().consumer).toEqual({ cpf: null });
  });

  it("só CPF, pelo campo antigo ou pelo novo: o pedido ao núcleo e o conteúdo guardado são os de antes", async () => {
    await issue(REQUEST_A, { consumerCpf: "529.982.247-25" });
    expect(Object.keys(built()).sort()).toEqual(LEGACY_BUILD_KEYS);
    expect(built().consumerCpf).toBe(CPF);
    expect(sealed().consumer).toEqual({ cpf: CPF });
    expect(Object.keys(sealed().consumer)).toEqual(["cpf"]);
  });

  it("documento ou nome que não servem: a frase diz o que corrigir, e nada é reservado nem enviado", async () => {
    const message = async (extra: Row) => issue(REQUEST_A, extra).then(() => "emitiu", error => nfceErrorMessage(error));
    const generic = { code: "CONSUMER_INVALID", message: "Confira o CPF ou CNPJ do cliente, ou deixe o campo em branco." };
    expect(await message({ consumerDocument: "11444777000160" })).toEqual(generic);
    expect(await message({ consumerDocument: "52998224724" })).toEqual(generic);
    expect(await message({ consumerDocument: "123" })).toEqual(generic);
    expect(await message({ consumerDocument: 11444777000161 })).toEqual(generic);
    // o campo antigo continua só de CPF
    expect(await message({ consumerCpf: CNPJ })).toEqual(generic);
    expect(await message({ consumerCpf: CPF, consumerDocument: CNPJ })).toMatchObject({ code: "CONSUMER_INVALID", message: expect.stringContaining("dois documentos diferentes") });
    expect(await message({ consumerName: "Hóspede Sintético" })).toEqual({ code: "CONSUMER_INVALID",
      message: "Para colocar o nome na nota, informe também o CPF ou CNPJ do cliente. Ou apague o nome." });
    expect(await message({ consumerDocument: CPF, consumerName: "J" })).toMatchObject({ code: "CONSUMER_INVALID", message: expect.stringContaining("pelo menos 2 letras") });
    expect(await message({ consumerDocument: CPF, consumerName: "A".repeat(151) })).toMatchObject({ code: "CONSUMER_INVALID", message: expect.stringContaining("grande demais") });
    expect(state.docs).toEqual([]);
    expect(state.core.buildNfceXml).not.toHaveBeenCalled();
    expect(state.core.authorizeNfce).not.toHaveBeenCalled();
  });

  it("razão social comprida é cortada em 60 letras, que é o que cabe no nome da nota", async () => {
    const long = "EMPRESA SINTETICA DE HOSPEDAGEM TURISMO EVENTOS E PARTICIPACOES DO NORDESTE LTDA";
    await issue(REQUEST_A, { consumerDocument: CNPJ, consumerName: long });
    const name = built().consumerName as string;
    expect(name).toBe(long.slice(0, 60).trim());
    expect(name.length).toBeLessThanOrEqual(60);
    expect(sealed().consumer).toEqual({ cpf: null, cnpj: CNPJ, name });
  });

  it("o cliente não entra na conferência da prévia: com ou sem ele, o valor e o resumo dos itens são os mesmos", async () => {
    const preview = await previewNfce(ACCOUNT);
    const result = await issue(REQUEST_A, { consumerDocument: CNPJ, consumerName: COMPANY, expectedAmountCents: preview.amountCents, expectedItemsHash: preview.itemsHash, requireConfirmation: true });
    expect(result).toMatchObject({ outcome: "issued", document: { itemsHash: preview.itemsHash, amountCents: preview.amountCents, consumerIdentified: true } });
  });

  it("o mesmo pedido repetido devolve a mesma nota, sem montar nem enviar de novo", async () => {
    const first = await issue(REQUEST_A, { consumerDocument: CNPJ, consumerName: COMPANY });
    const again = await issue(REQUEST_A, { consumerDocument: CNPJ, consumerName: COMPANY });
    expect(again.document.id).toBe(first.document.id);
    expect(state.core.buildNfceXml).toHaveBeenCalledTimes(1);
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    expect(state.docs).toHaveLength(1);
  });
});

describe("trava do CNPJ na nota de consumo: recusa de nota com CNPJ nunca para as notas de consumo", () => {
  const CNPJ = "11444777000161";
  const COMPANY = "EMPRESA SINTETICA LTDA";
  const request = (index: number) => `aaaaaaaa-0000-4000-8000-00000000000${index}`;
  const refusal = { outcome: "rejected", statusCode: "999", message: "Rejeição sintética do destinatário", responseXml: "<r>999</r>" };
  const failure = (extra: Row, requestId: string) => issue(requestId, extra).then(() => "emitiu", error => nfceErrorMessage(error));
  beforeEach(() => {
    state.numberingUnavailable = false;
    state.core.queryNfceProtocol.mockResolvedValue({ outcome: "absent", statusCode: "217", message: "não consta", responseXml: "<q/>" });
  });

  it("O CASO DO DONO: a SEFAZ recusa a nota com CNPJ; insistir com o CNPJ não envia mais nada, e a nota sem CNPJ sai com o mesmo número", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce(refusal);
    expect(await issue(request(1), { consumerDocument: CNPJ, consumerName: COMPANY }))
      .toMatchObject({ outcome: "rejected", document: { number: 1, numberReleased: true, rejectionCode: "999" } });
    // segunda e terceira tentativas com o mesmo CNPJ: nada é reservado, montado nem enviado, e a frase diz o que fazer
    for (const index of [2, 3, 4]) {
      expect(await failure({ consumerDocument: CNPJ, consumerName: COMPANY }, request(index))).toEqual({ code: "ISSUE_BLOCKED",
        message: "Nada foi enviado. A SEFAZ recusou a última nota de consumo, e outra recusa pode parar todas as notas de consumo. Emita esta nota sem CNPJ." });
    }
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    expect(state.docs).toHaveLength(1);
    // a frase não repete o documento
    expect(JSON.stringify(await failure({ consumerDocument: CNPJ, consumerName: COMPANY }, request(5)))).not.toContain(CNPJ);
    // sem CNPJ (ou com CPF) a nota segue como sempre, reaproveita o número 1 e a série não para
    expect(await issue(request(6), { consumerDocument: CPF })).toMatchObject({ outcome: "issued", document: { number: 1, consumerIdentified: true } });
    expect(state.lastNumber).toBe(1);
  });

  it("depois que o número recusado é usado por uma nota aceita, o CNPJ volta a poder ser tentado em outra conta", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce(refusal);
    await issue(request(1), { consumerDocument: CNPJ, consumerName: COMPANY });
    expect(await issue(request(2))).toMatchObject({ outcome: "issued", document: { number: 1 } });
    // outra conta de consumo, com CNPJ: a fila de números está vazia, então a nota é enviada
    const OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222";
    setBill({ accountId: OTHER_ACCOUNT });
    state.charges = state.charges.map(charge => ({ ...charge, accountId: OTHER_ACCOUNT }));
    expect(await issueNfce({ accountId: OTHER_ACCOUNT, requestId: request(3), actor: "synthetic-admin", consumerDocument: CNPJ, consumerName: COMPANY }))
      .toMatchObject({ outcome: "issued", document: { number: 2, consumerIdentified: true } });
  });

  it("recusa de nota SEM CNPJ também segura o CNPJ seguinte (o número já carrega uma recusa); nota sem CNPJ nunca passa pela trava", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce(refusal).mockResolvedValueOnce(refusal);
    await issue(request(1));
    expect(await failure({ consumerDocument: CNPJ, consumerName: COMPANY }, request(2))).toMatchObject({ code: "ISSUE_BLOCKED", message: expect.stringContaining("Emita esta nota sem CNPJ.") });
    // a nota sem CNPJ continua indo até o limite de sempre, mesmo com a leitura do contador da série fora do ar
    state.numberingUnavailable = true;
    expect(await issue(request(3), { consumerDocument: CPF })).toMatchObject({ outcome: "rejected", document: { number: 1 } });
    expect(await issue(request(4))).toMatchObject({ outcome: "issued", document: { number: 1 } });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(3);
  });

  it("tentativa que nem saiu do servidor não conta: o CNPJ pode ser tentado de novo; sem conseguir ler a fila, nota com CNPJ não é enviada", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce({ outcome: "unknown", reason: "network", statusCode: null, message: "x", responseXml: null, notSent: true });
    expect(await issue(request(1), { consumerDocument: CNPJ, consumerName: COMPANY })).toMatchObject({ outcome: "rejected", document: { rejectionCode: "NOT_SENT", numberReleased: true } });
    state.numberingUnavailable = true;
    expect(await failure({ consumerDocument: CNPJ, consumerName: COMPANY }, request(2))).toMatchObject({ code: "FISCAL_UNAVAILABLE" });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(1);
    state.numberingUnavailable = false;
    expect(await issue(request(3), { consumerDocument: CNPJ, consumerName: COMPANY })).toMatchObject({ outcome: "issued", document: { number: 1, consumerIdentified: true } });
  });

  it("com o número já parado por 3 recusas, vale a frase da revisão do número, com ou sem CNPJ", async () => {
    state.core.authorizeNfce.mockResolvedValueOnce(refusal).mockResolvedValueOnce(refusal).mockResolvedValueOnce(refusal);
    for (const index of [1, 2, 3]) await issue(request(index));
    expect(await failure({ consumerDocument: CNPJ, consumerName: COMPANY }, request(4))).toMatchObject({ code: "NUMBER_REVIEW" });
    expect(await failure({}, request(5))).toMatchObject({ code: "NUMBER_REVIEW" });
    expect(state.core.authorizeNfce).toHaveBeenCalledTimes(3);
  });
});
