import { describe, expect, it } from "vitest";
import {
  blockLink, cancelReasonError, classifyFiscalResponse, cleanCancelReason, consumerLabel, consumptionAccountActions, consumptionFeedback, feedbackForState,
  fiscalFailureMessage, formatTaxDocument, issueConfirmationSentence, lodgingActions, lodgingAlreadyCoversConsumption, lodgingBlocks,
  newRequestId, normalizeNoteDocument, normalizeNotePreview, normalizeReservationNotesPanel, parseConsumerCpf, previewBlocks, recipientLabel,
  safeAreaHref, serviceFeeLine, UNCERTAIN_MESSAGE,
  type ConsumptionAccountPanel, type LodgingNotePanel,
} from "./reservation-notes-model";

// Valores fictícios: CPF e CNPJ de exemplo com dígitos verificadores válidos, ids sintéticos.
const CPF = "52998224725";
const CNPJ = "11222333000181";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const DOCUMENT = "22222222-2222-4222-8222-222222222222";
const INVOICE = "33333333-3333-4333-8333-333333333333";
const plain = (value: string) => value.replace(/\s/g, " ");

const item = (extra: Record<string, unknown> = {}) => ({ lineNumber: 1, category: "pool_bar", productId: "p1", description: "Suco sintético",
  quantity: 2, unitPriceCents: 1500, totalCents: 3000, classification: null, blocks: [], ...extra });
const preview = (extra: Record<string, unknown> = {}) => ({ accountId: ACCOUNT, reservationExternalId: "r1", reservationReference: "R1",
  environment: "production", suiteLabel: "Suíte 03", accountStatus: "paid", accountVersion: 4, itemsHash: "a".repeat(64), items: [item()],
  productsCents: 3000, serviceFeeCents: 300, serviceFeeMode: "excluded", amountCents: 3000, paidCents: 3300,
  payment: { method: "pix", label: "Pix", tPag: "17" }, paidAt: "2026-11-20T15:00:00-03:00", blocks: [], canIssue: true, existing: null, ...extra });
const document = (extra: Record<string, unknown> = {}) => ({ id: DOCUMENT, environment: "production", series: 1, number: 12,
  accessKey: "2".repeat(44), accountId: ACCOUNT, status: "issued", amountCents: 3000, serviceFeeCents: 300, serviceFeeMode: "excluded",
  consumerIdentified: true, protocol: "123456789012345", issuedAt: "2026-11-20T18:00:00Z", ...extra });
const response = (extra: Record<string, unknown> = {}) => ({ ok: true, canWrite: true,
  lodging: { state: "pending", status: null, invoiceId: null, revision: 0, amountCents: 150000, scope: "lodging_only",
    recipient: { document: "", name: "", email: "" }, eligible: true, configured: true, blocks: [] },
  consumption: { state: "pending", environment: "production", accounts: [{ accountId: ACCOUNT, label: "Suíte 03", state: "pending", preview: preview(), document: null }] },
  ...extra });

describe("leitura da resposta da rota de notas da reserva", () => {
  it("lê hospedagem e contas de consumo com prévia", () => {
    const data = normalizeReservationNotesPanel(response())!;
    expect(data.canWrite).toBe(true);
    expect(data.lodging).toMatchObject({ state: "pending", revision: 0, amountCents: 150000, scope: "lodging_only", eligible: true, configured: true });
    expect(data.consumption.environment).toBe("production");
    expect(data.consumption.accounts).toHaveLength(1);
    expect(data.consumption.accounts[0]).toMatchObject({ accountId: ACCOUNT, label: "Suíte 03", state: "pending" });
    expect(data.consumption.accounts[0].preview).toMatchObject({ amountCents: 3000, serviceFeeCents: 300, paymentLabel: "Pix", canIssue: true });
  });

  it("não aceita resposta de erro, vazia ou sem as duas partes", () => {
    for (const raw of [null, "texto", [], {}, { ok: false, code: "X", message: "Falhou" }, { ok: true }, { ok: true, lodging: "x" }])
      expect(normalizeReservationNotesPanel(raw)).toBeNull();
  });

  it("aceita as contas na raiz e a última nota em existing ou dentro da prévia", () => {
    const rootAccounts = normalizeReservationNotesPanel({ ok: true, lodging: { state: "issued" }, accounts: [{ accountId: ACCOUNT, existing: document() }] })!;
    expect(rootAccounts.consumption.accounts[0]).toMatchObject({ state: "issued", document: { id: DOCUMENT, number: 12 } });
    expect(rootAccounts.consumption.state).toBe("issued");
    const inPreview = normalizeReservationNotesPanel(response({ consumption: { accounts: [{ preview: preview({ existing: document({ status: "unknown" }) }) }] } }))!;
    expect(inPreview.consumption.accounts[0]).toMatchObject({ accountId: ACCOUNT, state: "processing", label: "Suíte 03" });
    expect(inPreview.consumption.state).toBe("processing");
  });

  it("falha fechado: sem estado legível fica indisponível, e sem prévia confiável não libera emissão", () => {
    const data = normalizeReservationNotesPanel({ ok: true, lodging: { state: "inventado", revision: -3 },
      consumption: { accounts: [{ accountId: ACCOUNT }, { accountId: "não é id" }] } })!;
    expect(data.lodging.state).toBe("unavailable");
    expect(data.lodging.revision).toBe(0);
    expect(data.consumption.state).toBe("unavailable");
    expect(data.consumption.accounts).toHaveLength(1);
    expect(data.consumption.accounts[0].state).toBe("unavailable");
    expect(consumptionAccountActions(data.consumption.accounts[0], true).issue).toBe(false);
    const withoutConsumption = normalizeReservationNotesPanel({ ok: true, lodging: { state: "pending" } })!;
    expect(withoutConsumption.consumption.state).toBe("unavailable");
  });

  it("sem contas, o consumo não se aplica; canWrite só cai com false explícito", () => {
    const data = normalizeReservationNotesPanel(response({ canWrite: undefined, consumption: { accounts: [] } }))!;
    expect(data.consumption.state).toBe("not_applicable");
    expect(data.canWrite).toBe(true);
    expect(normalizeReservationNotesPanel(response({ canWrite: false }))!.canWrite).toBe(false);
  });

  it("descobre o ambiente de teste pela prévia ou pela nota quando a rota não o informa", () => {
    const data = normalizeReservationNotesPanel(response({ consumption: { accounts: [{ accountId: ACCOUNT, preview: preview({ environment: "homologation" }) }] } }))!;
    expect(data.consumption.environment).toBe("homologation");
  });

  it("guarda o tomador só com dígitos no documento e o endereço do XML só quando é interno", () => {
    const data = normalizeReservationNotesPanel(response({ lodging: { state: "issued", status: "issued", invoiceId: INVOICE, revision: 5, number: "321",
      recipient: { document: "11.222.333/0001-81", name: "  Empresa   Sintética Ltda ", email: "fiscal@example.invalid" },
      xmlHref: "/api/fiscal/emitidas/x/xml", description: "Serviços de hospedagem da reserva R1." } }))!;
    expect(data.lodging.recipient).toEqual({ document: CNPJ, name: "Empresa Sintética Ltda", email: "fiscal@example.invalid" });
    expect(data.lodging.xmlHref).toBe("/gestao/api/fiscal/emitidas/x/xml");
    expect(data.lodging.invoiceId).toBe(INVOICE);
    expect(normalizeReservationNotesPanel(response({ lodging: { state: "issued", xmlHref: "https://example.invalid/x.xml" } }))!.lodging.xmlHref).toBeNull();
  });
});

describe("formato devolvido pela rota de notas da reserva", () => {
  const routeResponse = (extra: Record<string, unknown> = {}) => ({ ok: true, canIssue: true, reference: "R1", reservationExternalId: "r1",
    lodging: { available: true, state: "pending", stateLabel: "Pendente",
      invoice: { id: INVOICE, status: "draft", revision: 2, number: null, amountCents: 140000, scope: "lodging_only" },
      amountCents: 150000, consumptionOutsideCents: 8450, recipient: { name: "Empresa Sintética Ltda", document: CNPJ },
      blocks: [{ code: "TOTAL_CHANGED", message: "Os dados da reserva mudaram depois da preparação. Salve a preparação de novo.", href: "/gestao/fiscal/emissao?reserva=R1" }],
      manageHref: "/gestao/fiscal/emissao?reserva=R1", pdfHref: null },
    consumption: { available: true, environment: "homologation", issuanceReady: true, state: "pending", stateLabel: "Pendente", truncated: false,
      accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "pending", stateLabel: "Pendente", preview: preview({ environment: "homologation" }),
        previewError: null, document: null, history: [], serviceFeeNote: "Taxa de serviço (fora da nota): R$ 3,00",
        actions: { issue: true, query: false, cancel: false, download: false }, pdfHref: null, xmlHref: null }] },
    ...extra });

  it("lê a linha da nota de hospedagem aninhada em invoice e o valor que será emitido", () => {
    const data = normalizeReservationNotesPanel(routeResponse())!;
    expect(data.canWrite).toBe(true);
    expect(data.lodging).toMatchObject({ state: "pending", status: "draft", invoiceId: INVOICE, revision: 2, amountCents: 150000, scope: "lodging_only",
      consumptionOutsideCents: 8450, manageHref: "/gestao/fiscal/emissao?reserva=R1" });
    expect(data.lodging.recipient).toEqual({ document: CNPJ, name: "Empresa Sintética Ltda", email: "" });
    expect(normalizeReservationNotesPanel(routeResponse({ canIssue: false }))!.canWrite).toBe(false);
  });

  it("recipient nulo quer dizer sem tomador identificado; sem conferência da reserva, fica como não informado", () => {
    const base = routeResponse();
    const none = normalizeReservationNotesPanel({ ...base, lodging: { ...base.lodging, recipient: null } })!;
    expect(none.lodging.recipient).toEqual({ document: "", name: "", email: "" });
    const unchecked = normalizeReservationNotesPanel({ ...base, lodging: { ...base.lodging, recipient: null,
      blocks: [{ code: "SOURCE_UNAVAILABLE", message: "Não foi possível conferir os valores desta reserva agora." }] } })!;
    expect(unchecked.lodging.recipient).toBeNull();
    expect(lodgingBlocks(unchecked.lodging, true).map(entry => entry.code)).toEqual(["SOURCE_UNAVAILABLE"]);
  });

  it("avisos que o botão único já resolve (dados mudaram, recusada, em andamento) não travam a emissão", () => {
    const data = normalizeReservationNotesPanel(routeResponse())!;
    expect(data.lodging.blocks.map(entry => entry.code)).toEqual(["TOTAL_CHANGED"]);
    expect(lodgingBlocks(data.lodging, true)).toEqual([]);
    expect(lodgingActions(data.lodging, data.canWrite, lodgingBlocks(data.lodging, true).length > 0).issue).toBe(true);
    const base = routeResponse();
    const early = normalizeReservationNotesPanel({ ...base, lodging: { ...base.lodging, blocks: [
      { code: "INVOICE_REJECTED", message: "A nota de hospedagem foi recusada." },
      { code: "CHECKOUT_REQUIRED", message: "A nota de hospedagem só pode ser emitida depois do check-out." },
      { code: "ISSUANCE_DISABLED", message: "A emissão de notas de hospedagem ainda não foi ligada no servidor.", href: "/gestao/fiscal/situacao" }] } })!;
    expect(lodgingBlocks(early.lodging, false).map(entry => entry.code)).toEqual(["CHECKOUT_REQUIRED", "ISSUANCE_DISABLED"]);
  });

  it("lê as contas com o nome da suíte, a prévia, o que o servidor permite e o ambiente de teste", () => {
    const data = normalizeReservationNotesPanel(routeResponse())!;
    expect(data.consumption).toMatchObject({ state: "pending", environment: "homologation", truncated: false, blocks: [] });
    const [entry] = data.consumption.accounts;
    expect(entry).toMatchObject({ accountId: ACCOUNT, label: "Suíte 03", state: "pending", previewError: null,
      serverActions: { issue: true, query: false, cancel: false, download: false } });
    expect(entry.preview).toMatchObject({ accountVersion: 4, itemsHash: "a".repeat(64), canIssue: true });
    expect(consumptionAccountActions(entry, true).issue).toBe(true);
  });

  it("o que o servidor nega nunca é liberado; a consulta de nota recusada só aparece quando ele pede", () => {
    const base = routeResponse();
    const [raw] = base.consumption.accounts;
    const denied = normalizeReservationNotesPanel({ ...base, consumption: { ...base.consumption, accounts: [{ ...raw, actions: { issue: false, query: false, cancel: false, download: false } }] } })!;
    expect(consumptionAccountActions(denied.consumption.accounts[0], true).issue).toBe(false);
    const rejected = (query: boolean) => normalizeReservationNotesPanel({ ...base, consumption: { ...base.consumption, accounts: [{ ...raw, state: "rejected",
      document: document({ status: "rejected" }), actions: { issue: true, query, cancel: false, download: false } }] } })!.consumption.accounts[0];
    expect(consumptionAccountActions(rejected(true), true)).toMatchObject({ issue: true, query: true });
    expect(consumptionAccountActions(rejected(false), true)).toMatchObject({ issue: true, query: false });
    expect(consumptionAccountActions(rejected(true), false)).toMatchObject({ issue: false, query: false });
    const issued = normalizeReservationNotesPanel({ ...base, consumption: { ...base.consumption, accounts: [{ ...raw, state: "issued", document: document(),
      actions: { issue: false, query: true, cancel: false, download: true } }] } })!.consumption.accounts[0];
    expect(consumptionAccountActions(issued, true)).toEqual({ issue: false, query: false, files: true, cancel: false });
  });

  it("mostra o motivo quando a prévia não pôde ser montada e numera contas com o mesmo nome", () => {
    const base = routeResponse();
    const [raw] = base.consumption.accounts;
    const other = "55555555-5555-4555-8555-555555555555";
    const data = normalizeReservationNotesPanel({ ...base, consumption: { ...base.consumption, truncated: true, accounts: [
      raw, { ...raw, accountId: other, preview: null, previewError: { code: "SOURCE_UNAVAILABLE", message: "Não foi possível ler a conta de consumo agora." }, state: "unavailable" }] } })!;
    expect(data.consumption.accounts.map(entry => entry.label)).toEqual(["Suíte 03 · conta 1", "Suíte 03 · conta 2"]);
    expect(data.consumption.accounts[1].previewError).toBe("Não foi possível ler a conta de consumo agora.");
    expect(data.consumption.truncated).toBe(true);
  });

  it("emissão de consumo desligada vira um aviso só no topo, sem repetir o que a conta já explica", () => {
    const base = routeResponse();
    const [raw] = base.consumption.accounts;
    const off = normalizeReservationNotesPanel({ ...base, consumption: { ...base.consumption, issuanceReady: false } })!;
    expect(off.consumption.blocks.map(entry => entry.code)).toEqual(["ISSUANCE_DISABLED"]);
    const explained = normalizeReservationNotesPanel({ ...base, consumption: { ...base.consumption, issuanceReady: false, accounts: [{ ...raw,
      preview: preview({ canIssue: false, blocks: [{ code: "ISSUANCE_DISABLED", message: "A emissão de notas de consumo está desligada." }] }) }] } })!;
    expect(explained.consumption.blocks).toEqual([]);
  });

  it("sem estado geral, contas ilegíveis deixam o consumo indisponível, não 'sem consumo'", () => {
    const data = normalizeReservationNotesPanel({ ok: true, lodging: { state: "pending" }, consumption: { accounts: [{ accountId: ACCOUNT }] } })!;
    expect(data.consumption.state).toBe("unavailable");
    const empty = normalizeReservationNotesPanel({ ok: true, lodging: { state: "pending" },
      consumption: { accounts: [{ accountId: ACCOUNT, state: "not_applicable", preview: preview({ items: [], amountCents: 0, canIssue: false }) }] } })!;
    expect(empty.consumption.state).toBe("not_applicable");
  });
});

describe("prévia e documento da nota de consumo", () => {
  it("só libera a emissão com canIssue verdadeiro, itens legíveis e nenhum bloqueio", () => {
    expect(normalizeNotePreview(preview())!.canIssue).toBe(true);
    expect(normalizeNotePreview(preview({ canIssue: false }))!.canIssue).toBe(false);
    expect(normalizeNotePreview(preview({ items: [] }))!.canIssue).toBe(false);
    const blocked = normalizeNotePreview(preview({ items: [item({ blocks: [{ code: "PRODUCT_UNMAPPED", message: "Falta vincular o produto Suco sintético.", productId: "p1" }] })] }))!;
    expect(blocked.canIssue).toBe(false);
    expect(previewBlocks(blocked)).toHaveLength(1);
    const accountBlocked = normalizeNotePreview(preview({ blocks: [{ code: "ACCOUNT_NOT_PAID", message: "A conta ainda não foi paga." }] }))!;
    expect(accountBlocked.canIssue).toBe(false);
  });

  it("linha de item ilegível trava a emissão em vez de sumir da prévia", () => {
    const broken = normalizeNotePreview(preview({ items: [item(), { description: "Sem valores" }] }))!;
    expect(broken.items).toHaveLength(1);
    expect(broken.canIssue).toBe(false);
    expect(broken.blocks.map(entry => entry.code)).toContain("PREVIEW_UNREADABLE");
  });

  it("recusa prévia sem conta, sem itens ou sem valor", () => {
    expect(normalizeNotePreview(preview({ accountId: "x" }))).toBeNull();
    expect(normalizeNotePreview(preview({ items: "x" }))).toBeNull();
    expect(normalizeNotePreview(preview({ amountCents: -1 }))).toBeNull();
    expect(normalizeNotePreview(null)).toBeNull();
  });

  it("não repete o mesmo bloqueio de produto em duas linhas", () => {
    const repeated = { code: "PRODUCT_UNMAPPED", message: "Falta vincular o produto Suco sintético.", productId: "p1" };
    const parsed = normalizeNotePreview(preview({ items: [item({ blocks: [repeated] }), item({ lineNumber: 2, blocks: [repeated] })] }))!;
    expect(previewBlocks(parsed)).toHaveLength(1);
    expect(previewBlocks(null)).toEqual([]);
  });

  it("lê o documento e deriva o estado; chave fora do padrão não é mostrada", () => {
    expect(normalizeNoteDocument(document())).toMatchObject({ id: DOCUMENT, state: "issued", number: 12, series: 1, consumerIdentified: true });
    expect(normalizeNoteDocument(document({ status: "submitting" }))!.state).toBe("processing");
    expect(normalizeNoteDocument(document({ accessKey: "123" }))!.accessKey).toBeNull();
    expect(normalizeNoteDocument(document({ status: "draft" }))).toBeNull();
    expect(normalizeNoteDocument(document({ id: "1" }))).toBeNull();
  });
});

describe("o que cada estado permite", () => {
  const account = (extra: Partial<ConsumptionAccountPanel> = {}): ConsumptionAccountPanel =>
    ({ accountId: ACCOUNT, label: "Suíte 03", state: "pending", preview: normalizeNotePreview(preview()), document: null, ...extra });
  const lodging = (extra: Partial<LodgingNotePanel> = {}): LodgingNotePanel => ({ state: "pending", status: null, invoiceId: null, revision: 0, number: null,
    amountCents: 150000, scope: "lodging_only", recipient: null, description: null, eligible: true, configured: true, xmlHref: null, blocks: [], ...extra });

  it("conta de consumo: emitir só quando pendente, rejeitada ou cancelada e sem nota viva", () => {
    expect(consumptionAccountActions(account(), true)).toEqual({ issue: true, query: false, files: false, cancel: false });
    expect(consumptionAccountActions(account(), false).issue).toBe(false);
    expect(consumptionAccountActions(account({ state: "issued", document: normalizeNoteDocument(document()) }), true))
      .toEqual({ issue: false, query: false, files: true, cancel: true });
    expect(consumptionAccountActions(account({ state: "issued", document: normalizeNoteDocument(document()) }), false))
      .toEqual({ issue: false, query: false, files: true, cancel: false });
    expect(consumptionAccountActions(account({ state: "processing", document: normalizeNoteDocument(document({ status: "unknown" })) }), true))
      .toEqual({ issue: false, query: true, files: false, cancel: false });
    expect(consumptionAccountActions(account({ state: "rejected", document: normalizeNoteDocument(document({ status: "rejected" })) }), true).issue).toBe(true);
    expect(consumptionAccountActions(account({ state: "cancelled", document: normalizeNoteDocument(document({ status: "cancelled" })) }), true))
      .toEqual({ issue: true, query: false, files: true, cancel: false });
    // Estado e documento em desacordo: nota viva sempre impede outra emissão.
    expect(consumptionAccountActions(account({ state: "pending", document: normalizeNoteDocument(document()) }), true).issue).toBe(false);
    expect(consumptionAccountActions(account({ preview: null }), true).issue).toBe(false);
  });

  it("hospedagem: bloqueio, falta de permissão ou envio em andamento impedem emitir", () => {
    expect(lodgingActions(lodging(), true, false).issue).toBe(true);
    expect(lodgingActions(lodging(), true, true).issue).toBe(false);
    expect(lodgingActions(lodging(), false, false).issue).toBe(false);
    expect(lodgingActions(lodging({ state: "processing", status: "unknown" }), true, false)).toEqual({ issue: false, query: true, files: false, cancel: false });
    expect(lodgingActions(lodging({ state: "issued", status: "issued", invoiceId: INVOICE }), true, false)).toEqual({ issue: false, query: false, files: true, cancel: true });
    expect(lodgingActions(lodging({ state: "cancelled", status: "cancelled", invoiceId: INVOICE }), true, false)).toEqual({ issue: true, query: false, files: true, cancel: false });
    expect(lodgingActions(lodging({ state: "pending", status: "submitting" }), true, false).issue).toBe(false);
  });

  it("hospedagem: explica o bloqueio de check-out e de emissão desligada sem repetir o que a rota já disse", () => {
    expect(lodgingBlocks(lodging(), true)).toEqual([]);
    expect(lodgingBlocks(lodging({ eligible: false }), true).map(entry => entry.code)).toEqual(["CHECKOUT_REQUIRED"]);
    expect(lodgingBlocks(lodging({ eligible: null }), false).map(entry => entry.code)).toEqual(["CHECKOUT_REQUIRED"]);
    expect(lodgingBlocks(lodging({ eligible: true }), false)).toEqual([]);
    expect(lodgingBlocks(lodging({ configured: false }), true).map(entry => entry.code)).toEqual(["ISSUANCE_DISABLED"]);
    const fromRoute = lodgingBlocks(lodging({ eligible: false, blocks: [{ code: "CHECKOUT_REQUIRED", message: "Só depois do check-out." }] }), true);
    expect(fromRoute).toHaveLength(1);
    expect(fromRoute[0].message).toBe("Só depois do check-out.");
  });

  it("avisa quando a nota de hospedagem antiga já levou o consumo", () => {
    expect(lodgingAlreadyCoversConsumption({ state: "issued", scope: "total" })).toBe(true);
    expect(lodgingAlreadyCoversConsumption({ state: "issued", scope: "lodging_only" })).toBe(false);
    expect(lodgingAlreadyCoversConsumption({ state: "cancelled", scope: "total" })).toBe(false);
  });
});

describe("campos digitados", () => {
  it("CPF na nota é opcional e, preenchido, precisa ser válido", () => {
    expect(parseConsumerCpf("")).toEqual({ ok: true, cpf: null });
    expect(parseConsumerCpf("   ")).toEqual({ ok: true, cpf: null });
    expect(parseConsumerCpf("529.982.247-25")).toEqual({ ok: true, cpf: CPF });
    expect(parseConsumerCpf(CPF)).toEqual({ ok: true, cpf: CPF });
    for (const wrong of ["529.982.247-26", "111.111.111-11", "5299822472", "529982247250", CNPJ, "abc"]) {
      const result = parseConsumerCpf(wrong);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toMatch(/CPF/);
    }
  });

  it("motivo do cancelamento precisa de 15 a 255 caracteres úteis", () => {
    expect(cancelReasonError("")).toMatch(/pelo menos 15/);
    expect(cancelReasonError("curto demais")).toMatch(/faltam 3/);
    expect(cancelReasonError("   a   b   c   d   ")).toMatch(/pelo menos 15/);
    expect(cancelReasonError("CPF errado na nota")).toBeNull();
    expect(cancelReasonError("x".repeat(255))).toBeNull();
    expect(cancelReasonError("x".repeat(256))).toMatch(/no máximo 255/);
    expect(cleanCancelReason("  nota   com\n CPF errado ")).toBe("nota com CPF errado");
  });
});

describe("textos da tela", () => {
  it("a confirmação diz o valor, para quem e se a nota é de verdade ou de teste", () => {
    expect(plain(issueConfirmationSentence({ amountCents: 8450, target: consumerLabel(CPF) })))
      .toBe("Você vai emitir uma nota fiscal de verdade de R$ 84,50 para CPF 529.982.247-25.");
    expect(plain(issueConfirmationSentence({ amountCents: 8450, target: consumerLabel(null), test: true })))
      .toBe("Você vai emitir uma nota de teste de R$ 84,50 para consumidor sem CPF na nota. Ela não tem valor fiscal.");
    expect(issueConfirmationSentence({ amountCents: null, target: recipientLabel(null) }))
      .toBe("Você vai emitir uma nota fiscal de verdade para tomador não identificado.");
  });

  it("identifica quem recebe a nota de hospedagem só com documento e nome", () => {
    expect(recipientLabel({ document: CNPJ, name: "Empresa Sintética Ltda", email: "" })).toBe("Empresa Sintética Ltda (11.222.333/0001-81)");
    expect(recipientLabel({ document: "", name: "", email: "" })).toBe("tomador não identificado");
    expect(formatTaxDocument(CPF)).toBe("529.982.247-25");
    expect(formatTaxDocument("123")).toBe("123");
  });

  it("mostra a taxa de serviço fora da nota para não parecer erro", () => {
    expect(serviceFeeLine(0, "excluded")).toBeNull();
    expect(plain(serviceFeeLine(300, "excluded")!.value)).toBe("R$ 3,00");
    expect(serviceFeeLine(300, "excluded")!.label).toBe("Taxa de serviço (fora da nota)");
    expect(serviceFeeLine(300, "voutro")!.label).toBe("Taxa de serviço (incluída na nota)");
  });

  it("leva cada bloqueio ao lugar certo e nunca a um endereço de fora", () => {
    expect(blockLink({ code: "PRODUCT_UNMAPPED", message: "Falta vincular o produto X." })).toEqual({ href: "/gestao/fiscal/produtos", label: "Resolver em Produtos" });
    expect(blockLink({ code: "ISSUANCE_DISABLED", message: "Emissão desligada." })).toEqual({ href: "/gestao/fiscal/situacao", label: "Ver em Situação" });
    expect(blockLink({ code: "ACCOUNT_NOT_PAID", message: "A conta ainda não foi paga." })).toBeNull();
    expect(blockLink({ code: "OUTRO", message: "Veja.", href: "/gestao/consumo" })).toEqual({ href: "/gestao/consumo", label: "Resolver" });
    expect(safeAreaHref("/gestao/fiscal/produtos?produto=1")).toBe("/gestao/fiscal/produtos?produto=1");
    expect(safeAreaHref("/fiscal/produtos")).toBe("/gestao/fiscal/produtos");
    for (const unsafe of ["https://example.invalid", "//example.invalid/x", "javascript:alert(1)", "/gestao/../admin", "fiscal/produtos", 12, null])
      expect(safeAreaHref(unsafe)).toBeNull();
    const parsed = normalizeNotePreview(preview({ blocks: [{ code: "PRODUCT_UNMAPPED", message: "Falta vincular.", href: "https://example.invalid/roubo" }] }))!;
    expect(blockLink(parsed.blocks[0])!.href).toBe("/gestao/fiscal/produtos");
  });

  it("depois do pedido, fala do estado em que a nota ficou", () => {
    expect(feedbackForState("lodging", "issued")).toEqual({ tone: "success", message: "Nota de hospedagem emitida." });
    expect(feedbackForState("consumption", "issued", { test: true }).message).toBe("Nota de consumo de teste emitida. Ela não tem valor fiscal.");
    expect(feedbackForState("consumption", "processing")).toMatchObject({ tone: "pending" });
    expect(feedbackForState("consumption", "processing").message).toMatch(/Não envie de novo/);
    expect(feedbackForState("consumption", "rejected", { rejection: "CPF do consumidor inválido" }))
      .toEqual({ tone: "danger", message: "A nota foi recusada: CPF do consumidor inválido" });
    expect(feedbackForState("consumption", "cancelled").message).toBe("Nota de consumo cancelada.");
    expect(feedbackForState("lodging", null).tone).toBe("pending");
  });

  it("na nota de consumo, usa a frase da rota com o tom do estado e nunca esquece o aviso de teste", () => {
    expect(consumptionFeedback("issued", { serverMessage: "Nota de consumo nº 12 emitida." })).toEqual({ tone: "success", message: "Nota de consumo nº 12 emitida." });
    expect(consumptionFeedback("issued", { serverMessage: "Nota de consumo nº 12 emitida.", test: true }).message)
      .toBe("Nota de consumo nº 12 emitida. É uma nota de teste, sem valor fiscal.");
    expect(consumptionFeedback("processing", { serverMessage: "A SEFAZ ainda não confirmou a nota." })).toEqual({ tone: "pending", message: "A SEFAZ ainda não confirmou a nota." });
    expect(consumptionFeedback("rejected", { serverMessage: "A SEFAZ recusou a nota: CPF inválido." }).tone).toBe("danger");
    expect(consumptionFeedback("issued", { serverMessage: "   " }).message).toBe("Nota de consumo emitida.");
    expect(consumptionFeedback("cancelled").message).toBe("Nota de consumo cancelada.");
  });
});

describe("respostas das rotas", () => {
  it("usa a mensagem da rota (message ou error) e nunca texto técnico solto", () => {
    expect(fiscalFailureMessage({ ok: false, code: "X", message: "Falta vincular o produto X." }, "padrão")).toBe("Falta vincular o produto X.");
    expect(fiscalFailureMessage({ error: "A emissão só é permitida depois do check-out." }, "padrão")).toBe("A emissão só é permitida depois do check-out.");
    expect(fiscalFailureMessage({ message: 42 }, "padrão")).toBe("padrão");
    expect(fiscalFailureMessage("<html>", "padrão")).toBe("padrão");
  });

  it("sucesso só com HTTP 2xx e sem ok:false; sem resposta legível o resultado é incerto", () => {
    expect(classifyFiscalResponse(200, { ok: true, document: { id: DOCUMENT } }, "padrão")).toMatchObject({ ok: true });
    expect(classifyFiscalResponse(200, { ok: false, code: "ACCOUNT_CHANGED", message: "A conta mudou." }, "padrão"))
      .toMatchObject({ ok: false, answered: true, message: "A conta mudou." });
    expect(classifyFiscalResponse(409, { error: "Esta nota foi atualizada." }, "padrão")).toMatchObject({ ok: false, answered: true, message: "Esta nota foi atualizada." });
    expect(classifyFiscalResponse(409, {}, "padrão")).toEqual({ ok: false, answered: true, message: "padrão", body: {} });
    expect(classifyFiscalResponse(504, null, "padrão")).toEqual({ ok: false, answered: false, message: UNCERTAIN_MESSAGE, body: null });
    expect(classifyFiscalResponse(200, null, "padrão")).toEqual({ ok: false, answered: false, message: UNCERTAIN_MESSAGE, body: null });
    expect(classifyFiscalResponse(401, null, "padrão")).toMatchObject({ ok: false, answered: true });
    // Nota recusada ou sem confirmação: a rota responde com erro, mas manda a nota junto para a tela mostrar a situação.
    const refused = classifyFiscalResponse(409, { ok: false, code: "NFCE_REJECTED", message: "A SEFAZ recusou a nota.", document: { id: DOCUMENT, status: "rejected" } }, "padrão");
    expect(refused).toMatchObject({ ok: false, answered: true, message: "A SEFAZ recusou a nota.", body: { document: { status: "rejected" } } });
    expect(classifyFiscalResponse(403, { error: "Você não tem permissão para emitir notas." }, "padrão").ok).toBe(false);
    expect(classifyFiscalResponse(403, null, "padrão")).toMatchObject({ ok: false, message: "Seu acesso não permite esta ação." });
  });

  it("gera um identificador de pedido novo a cada chamada, no formato esperado pelo banco", () => {
    const first = newRequestId(); const second = newRequestId();
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).not.toBe(first);
  });
});
