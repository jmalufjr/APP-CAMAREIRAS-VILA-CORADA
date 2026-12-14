import { describe, expect, it } from "vitest";
import {
  AWAITING_PAYMENT_MESSAGE, INCLUDED_IN_OLD_LODGING_NOTE, OLD_ACCOUNT_WARNING, OLD_LODGING_NOTE_CHECK_MESSAGE, consumptionAccountState, consumptionChargeAccountId,
  consumptionNoteKey, consumptionReasonSentence, isHandAdjustedCharge, itemizedConsumptionLines, lodgingNoteAmount, lodgingNoteCoversConsumption,
  lodgingNoteExpectedCents, lodgingNoteMayCarryConsumption, lodgingTextMentionsConsumption, nfceMode, nfceProductionActive, nfceStartDate, oldLodgingNoteCoverage,
  pousadaDay, productAwaitingAccountantMessage, productUnlinkedMessage, routeConsumptionCharge, wasInsideLodgingOnlyNote, type RoutingCharge,
  RECEIPT_GATE_MESSAGES, RECEIPT_PENDING_MESSAGE, consumptionNoteBaseCents, consumptionReceiptGate, EXTERNAL_LODGING_NOTE_NUMBER,
} from "./consumption-note-routing";

// Dados inventados: nenhum id, valor ou produto daqui existe de verdade.
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const MANUAL_ID = "33333333-3333-4333-8333-333333333333";
const PRODUCT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PRODUCT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const imported = (extra: Partial<RoutingCharge> = {}): RoutingCharge => ({ kind: "consumption", source: "consumption_api", status: "active",
  amountCents: 2500, sourceAmountCents: 2500, localItems: null, sourceKey: `consumption-account:${ACCOUNT}`, ...extra });
const manual = (extra: Partial<RoutingCharge> = {}): RoutingCharge => ({ id: MANUAL_ID, kind: "consumption", source: "manual", status: "active", amountCents: 700, ...extra });
const lodging: RoutingCharge = { kind: "lodging", source: "stays", status: "active", amountCents: 10000 };
const extra: RoutingCharge = { kind: "extra", source: "manual", status: "active", amountCents: 300 };
// total da estadia: 10000 de hospedagem + 300 de extra + 2500 do aplicativo + 700 lançados à mão
const STAY_TOTAL = 13500;
const LODGING_ONLY = 10300;
const document = (status: "submitting" | "unknown" | "rejected" | "issued" | "cancelled", environment: "production" | "homologation" = "production", createdAt = "2026-11-20T12:00:00Z") =>
  ({ status, environment, createdAt });
const item = (product: string, quantity: number, totalCents: number, category: "minibar" | "pool_bar" = "minibar", more: Record<string, unknown> = {}) =>
  ({ id: `${category}:${product}`, category, description: "Produto de teste", quantity, totalCents, ...more });
const ON = { nfceProduction: true };

describe("chave da regra: como a nota de consumo está no servidor", () => {
  it("produção só com a emissão ligada E o ambiente em produção; em teste e desligada são modos próprios", () => {
    expect(nfceProductionActive({ FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "production" })).toBe(true);
    expect(nfceMode({ FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "production" })).toBe("production");
    expect(nfceMode({ FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "homologation" })).toBe("test");
    for (const env of [{}, { FISCAL_NFCE_ISSUANCE_ENABLED: "true" }, { FISCAL_NFCE_ENVIRONMENT: "production" },
      { FISCAL_NFCE_ISSUANCE_ENABLED: "TRUE", FISCAL_NFCE_ENVIRONMENT: "production" },
      { FISCAL_NFCE_ISSUANCE_ENABLED: "false", FISCAL_NFCE_ENVIRONMENT: "production" }]) {
      expect(nfceProductionActive(env)).toBe(false);
      expect(nfceMode(env)).toBe("off");
    }
  });
});

describe("R1: a nota de hospedagem NOVA é sempre só de hospedagem", () => {
  it("nenhum consumo entra no valor: do aplicativo, lançado à mão ou ajustado à mão, com a nota de consumo ligada ou não", () => {
    const adjusted = imported({ amountCents: 2000 });
    for (const charges of [[lodging, extra, imported(), manual()], [lodging, extra, adjusted, manual({ amountCents: 1200 })]]) {
      const consumption = charges.filter(charge => charge.kind === "consumption").reduce((sum, charge) => sum + charge.amountCents, 0);
      expect(lodgingNoteAmount(LODGING_ONLY + consumption, charges)).toEqual({ scope: "lodging_only", consumptionOutsideCents: consumption,
        importedConsumptionCents: consumption, amountCents: LODGING_ONLY });
    }
    // Sem consumo nenhum: a nota é o total da estadia, ainda "lodging_only".
    expect(lodgingNoteAmount(LODGING_ONLY, [lodging, extra])).toMatchObject({ scope: "lodging_only", amountCents: LODGING_ONLY, consumptionOutsideCents: 0 });
  });
  it("consumo cancelado não conta: não é consumo ativo", () => {
    expect(lodgingNoteAmount(LODGING_ONLY + 700, [lodging, extra, imported({ status: "cancelled" }), manual()])).toMatchObject({ amountCents: LODGING_ONLY, consumptionOutsideCents: 700 });
  });
  it("a nota de consumo desligada ou em teste não devolve consumo para a hospedagem: ele fica pendente", () => {
    for (const context of [{ nfceProduction: false }, { nfceProduction: false, nfceMode: "test" as const }, { nfceProduction: false, nfceMode: "off" as const }]) {
      const decision = routeConsumptionCharge(imported(), context);
      expect(decision.route).toBe("consumption_note");
      expect(consumptionAccountState({ charge: imported(), documents: [] }, context).state).toBe("pending");
    }
  });
});

describe("R1 histórico: nota de hospedagem antiga que já saiu com o consumo dentro", () => {
  it("nota 'total' emitida: o consumo aparece como incluído na nota antiga e a nota de consumo fica bloqueada", () => {
    const context = { ...ON, lodgingInvoice: { status: "issued" as const, scope: "total" as const, number: "42" } };
    for (const charge of [imported(), manual(), imported({ amountCents: 2000 })]) {
      expect(routeConsumptionCharge(charge, context)).toEqual({ route: "lodging_note", reason: "lodging_note_total", message: INCLUDED_IN_OLD_LODGING_NOTE,
        nfceBlocked: true, resolve: null, paymentChoiceRequired: false, warning: null });
      expect(consumptionAccountState({ charge, documents: [] }, context)).toMatchObject({ state: "included_in_lodging", message: "Incluído na hospedagem (nota antiga)" });
    }
  });
  it("enviada e ainda sem confirmação também bloqueia: a nota pode ter sido registrada", () => {
    for (const status of ["submitting", "unknown"] as const) expect(lodgingNoteCoversConsumption({ status, scope: "total" })).toBe(true);
  });
  it("nota de hospedagem emitida fora do sistema (até 30/11) cobre o consumo: não se aplica nota de consumo", () => {
    const external = { status: "issued", scope: "lodging_only", number: EXTERNAL_LODGING_NOTE_NUMBER } as const;
    expect(lodgingNoteCoversConsumption(external)).toBe(true);
    expect(lodgingNoteMayCarryConsumption(external)).toBe(false);
    expect(routeConsumptionCharge(imported(), { ...ON, lodgingInvoice: external })).toMatchObject({ route: "lodging_note", reason: "lodging_note_total", nfceBlocked: true });
    expect(consumptionAccountState({ charge: imported(), documents: [] }, { ...ON, lodgingInvoice: external }).state).toBe("included_in_lodging");
    // Só a nota viva: cancelada, o consumo volta a pendente. Número comum não muda nada.
    expect(lodgingNoteCoversConsumption({ ...external, status: "cancelled" })).toBe(false);
    expect(lodgingNoteCoversConsumption({ status: "issued", scope: "lodging_only", number: "304" })).toBe(false);
  });
  it("se a nota antiga for cancelada (ou recusada, ou virar rascunho), o consumo volta a pendente e pode ter nota", () => {
    for (const invoice of [{ status: "cancelled", scope: "total" }, { status: "rejected", scope: "total" }, { status: "draft", scope: "total" }, null, undefined] as const) {
      expect(lodgingNoteCoversConsumption(invoice)).toBe(false);
      expect(routeConsumptionCharge(imported(), { ...ON, lodgingInvoice: invoice })).toMatchObject({ route: "consumption_note", reason: "ready", nfceBlocked: false });
      expect(consumptionAccountState({ charge: imported(), documents: [] }, { ...ON, lodgingInvoice: invoice }).state).toBe("pending");
    }
  });
  it("o valor que a nota 'total' já emitida deveria ter hoje não muda: tudo, menos o consumo que ganhou nota de consumo", () => {
    const charges = [lodging, extra, imported(), manual()];
    expect(lodgingNoteExpectedCents("total", STAY_TOTAL, charges)).toBe(STAY_TOTAL);
    expect(lodgingNoteExpectedCents("total", STAY_TOTAL, charges, new Set([ACCOUNT]))).toBe(STAY_TOTAL - 2500);
    expect(lodgingNoteExpectedCents("total", STAY_TOTAL, charges, new Set([MANUAL_ID]))).toBe(STAY_TOTAL - 700);
  });
});

describe("R1 histórico: nota SÓ de hospedagem emitida pela regra antiga, que levou consumo dentro", () => {
  const facts = (paidAt: string | null, paymentRecognized = true) => new Map([[ACCOUNT, { paid: true, paidAt, paymentRecognized }]]);
  // Nota da regra antiga: texto do serviço com consumo (versões até 29/11) ou texto sem consumo enviado antes das 19:30 de 29/11.
  const oldNote = (amountCents: number, more: Record<string, unknown> = {}) => ({ status: "issued" as const, scope: "lodging_only" as const, number: "15", amountCents,
    textMentionsConsumption: true as boolean | null, sentAt: "2026-11-29T21:00:00Z" as string | null, ...more });
  // Nota nova: texto sem consumo, enviada depois que a versão de 29/11 às 19:07 já estava no ar.
  const newNote = (amountCents: number) => ({ status: "issued" as const, scope: "lodging_only" as const, number: "16", amountCents,
    textMentionsConsumption: false as boolean | null, sentAt: "2026-11-30T15:00:00Z" as string | null });
  it("o texto do serviço gravado na nota diz se ela fala em consumo", () => {
    expect(lodgingTextMentionsConsumption("Serviços de hospedagem da reserva X, incluindo extras e consumo da estadia. Hóspede: Teste")).toBe(true);
    expect(lodgingTextMentionsConsumption("Serviços de hospedagem da reserva X, incluindo extras da estadia. Hóspede: Teste")).toBe(false);
    for (const value of [null, undefined, "", "texto qualquer"]) expect(lodgingTextMentionsConsumption(value)).toBeNull();
  });
  it("nota antiga se reconhece pelo que está gravado nela: texto e data do envio, nunca a última gravação da linha", () => {
    expect(lodgingNoteMayCarryConsumption(newNote(LODGING_ONLY))).toBe(false);
    expect(lodgingNoteMayCarryConsumption(oldNote(LODGING_ONLY))).toBe(true);
    // Texto sem consumo, mas enviado na versão de 17:40 (que punha consumo à mão dentro com esse mesmo texto).
    expect(lodgingNoteMayCarryConsumption(oldNote(LODGING_ONLY, { textMentionsConsumption: false }))).toBe(true);
    // Sem conseguir ler o texto ou a data: pode ser antiga.
    expect(lodgingNoteMayCarryConsumption({ ...newNote(LODGING_ONLY), textMentionsConsumption: null })).toBe(true);
    expect(lodgingNoteMayCarryConsumption({ ...newNote(LODGING_ONLY), sentAt: null })).toBe(true);
    // A última gravação da linha não muda nada.
    expect(lodgingNoteMayCarryConsumption({ ...newNote(LODGING_ONLY), updated_at: "2026-11-10T15:00:00Z" } as never)).toBe(false);
    // Cancelada e nota "total" não entram aqui.
    expect(lodgingNoteMayCarryConsumption({ ...oldNote(LODGING_ONLY), status: "cancelled" as const })).toBe(false);
    expect(lodgingNoteMayCarryConsumption({ ...oldNote(LODGING_ONLY), scope: "total" as const })).toBe(false);
  });
  it("o que a regra antiga colocava dentro dela: lançado à mão, ajustado à mão, conta antiga e conta sem forma de pagamento", () => {
    expect(wasInsideLodgingOnlyNote(manual(), {})).toBe(true);
    expect(wasInsideLodgingOnlyNote(imported({ amountCents: 2000 }), {})).toBe(true);
    expect(wasInsideLodgingOnlyNote(imported(), {})).toBe(false);
    expect(wasInsideLodgingOnlyNote(imported(), { nfceStartDate: "2026-12-01", billFacts: facts("2026-09-10T15:00:00Z") })).toBe(true);
    expect(wasInsideLodgingOnlyNote(imported(), { billFacts: facts("2026-12-05T12:00:00Z", false) })).toBe(true);
    expect(wasInsideLodgingOnlyNote(lodging, {})).toBe(false);
  });
  it("nota antiga cuja sobra fecha exatamente com o consumo da regra antiga: esse consumo está nela e a nota de consumo fica bloqueada", () => {
    const charges = [lodging, extra, imported(), manual()];
    const carried = { ...ON, lodgingInvoice: oldNote(LODGING_ONLY + 700), lodgingOnlyTodayCents: LODGING_ONLY };
    expect(oldLodgingNoteCoverage(carried.lodgingInvoice, charges, carried)).toEqual({ kind: "covers", keys: [MANUAL_ID] });
    const context = { ...carried, oldLodgingNote: oldLodgingNoteCoverage(carried.lodgingInvoice, charges, carried) };
    expect(routeConsumptionCharge(manual(), context)).toMatchObject({ route: "lodging_note", reason: "lodging_note_legacy", message: INCLUDED_IN_OLD_LODGING_NOTE, nfceBlocked: true });
    expect(consumptionAccountState({ charge: manual(), documents: [] }, context).state).toBe("included_in_lodging");
    // O consumo do aplicativo sem ajuste nunca entrava em nota só de hospedagem: continua pendente, com a sua nota.
    expect(routeConsumptionCharge(imported(), context)).toMatchObject({ route: "consumption_note", reason: "ready" });
    // Nota antiga que vale exatamente diárias + extras: não levou consumo.
    const clean = { ...ON, lodgingInvoice: oldNote(LODGING_ONLY), lodgingOnlyTodayCents: LODGING_ONLY };
    expect(routeConsumptionCharge(manual(), clean)).toMatchObject({ route: "consumption_note", reason: "manual_without_items" });
  });
  it("nota NOVA seguida de desconto: o consumo lançado à mão continua sem nota e pendente, e a diferença aparece", () => {
    // Nota nova de 10300 (só diárias + extras). Depois, desconto de 700: hoje diárias + extras valem 9600.
    const note = newNote(LODGING_ONLY);
    const discounted = { ...ON, lodgingInvoice: note, lodgingOnlyTodayCents: LODGING_ONLY - 700 };
    const charges = [lodging, { ...extra, amountCents: -400 }, manual()];
    expect(oldLodgingNoteCoverage(note, charges, discounted)).toEqual({ kind: "none" });
    expect(routeConsumptionCharge(manual(), discounted)).toMatchObject({ route: "consumption_note", reason: "manual_without_items" });
    expect(consumptionAccountState({ charge: manual(), documents: [] }, discounted)).toMatchObject({ state: "pending", reason: "manual_without_items" });
    // Consumo do aplicativo ajustado à mão com produtos certos: pode emitir.
    const adjusted = imported({ amountCents: 2000, localItems: [item(PRODUCT_A, 2, 2000)] });
    expect(routeConsumptionCharge(adjusted, discounted)).toMatchObject({ route: "consumption_note", reason: "ready", nfceBlocked: false });
    // O desconto igual ao consumo à mão não esconde a diferença: a nota nova vale só diárias + extras de hoje.
    expect(lodgingNoteExpectedCents("lodging_only", LODGING_ONLY, charges, undefined, { invoiceCents: LODGING_ONLY, mayCarryConsumption: false })).toBe(LODGING_ONLY - 700);
  });
  it("nota antiga seguida de um extra novo: os valores não fecham e a nota de consumo fica bloqueada para conferência, nunca liberada", () => {
    // Nota antiga de 10300 + 2000 (consumo do aplicativo ajustado à mão). Depois entra um extra de 800.
    const adjusted = imported({ amountCents: 2000, localItems: [item(PRODUCT_A, 2, 2000)] });
    const note = oldNote(LODGING_ONLY + 2000);
    const context = { ...ON, lodgingInvoice: note, lodgingOnlyTodayCents: LODGING_ONLY + 800 };
    const charges = [lodging, extra, { ...extra, amountCents: 800 }, adjusted];
    expect(oldLodgingNoteCoverage(note, charges, context)).toEqual({ kind: "check" });
    const decision = routeConsumptionCharge(adjusted, { ...context, oldLodgingNote: oldLodgingNoteCoverage(note, charges, context) });
    expect(decision).toMatchObject({ route: "consumption_note", reason: "lodging_note_check", nfceBlocked: true, message: OLD_LODGING_NOTE_CHECK_MESSAGE });
    expect(consumptionAccountState({ charge: adjusted, documents: [] }, { ...context, oldLodgingNote: { kind: "check" } }).state).toBe("pending");
  });
  it("nota antiga com o ajuste desfeito depois: o consumo deixa de ser da regra antiga, a sobra não fecha e a nota de consumo fica bloqueada", () => {
    // A nota levou 2000 (valor ajustado). O ajuste foi desfeito: a cobrança voltou aos 2500 do aplicativo, sem itens próprios.
    const note = oldNote(LODGING_ONLY + 2000);
    const context = { ...ON, lodgingInvoice: note, lodgingOnlyTodayCents: LODGING_ONLY };
    expect(wasInsideLodgingOnlyNote(imported(), {})).toBe(false);
    expect(oldLodgingNoteCoverage(note, [lodging, extra, imported()], context)).toEqual({ kind: "check" });
    expect(routeConsumptionCharge(imported(), context)).toMatchObject({ reason: "lodging_note_check", nfceBlocked: true });
  });
  it("nota da versão de 19:07 com texto de consumo: sobra zero (um extra cobriu o consumo) não libera nada", () => {
    const note = oldNote(LODGING_ONLY + 700, { sentAt: "2026-11-30T12:00:00Z" });
    const context = { ...ON, lodgingInvoice: note, lodgingOnlyTodayCents: LODGING_ONLY + 700 };
    expect(oldLodgingNoteCoverage(note, [lodging, extra, { ...extra, amountCents: 700 }, manual()], context)).toEqual({ kind: "check" });
    // A mesma sobra zero numa nota de texto antigo (antes de 17:40) que não levou nada: nada a conferir.
    const plain = oldNote(LODGING_ONLY, { sentAt: "2026-11-28T12:00:00Z" });
    expect(oldLodgingNoteCoverage(plain, [lodging, extra, manual()], { lodgingOnlyTodayCents: LODGING_ONLY })).toEqual({ kind: "none" });
  });
  it("sem o valor de hoje (selos), nota antiga cobre o consumo da regra antiga; nota nova, nada", () => {
    expect(routeConsumptionCharge(manual(), { ...ON, lodgingInvoice: oldNote(11000) }).reason).toBe("lodging_note_legacy");
    expect(routeConsumptionCharge(manual(), { ...ON, lodgingInvoice: newNote(11000) }).reason).toBe("manual_without_items");
  });
  it("conta com nota de consumo viva fica fora da conferência", () => {
    const note = oldNote(LODGING_ONLY + 700);
    const context = { ...ON, lodgingInvoice: note, lodgingOnlyTodayCents: LODGING_ONLY, liveNfceAccountIds: new Set([ACCOUNT]) };
    expect(oldLodgingNoteCoverage(note, [lodging, extra, imported({ amountCents: 2000 }), manual()], context)).toEqual({ kind: "covers", keys: [MANUAL_ID] });
  });
  it("se essa nota antiga for cancelada, o consumo volta a pendente", () => {
    const cancelled = { ...ON, lodgingInvoice: { ...oldNote(LODGING_ONLY + 700), status: "cancelled" as const }, lodgingOnlyTodayCents: LODGING_ONLY };
    expect(consumptionAccountState({ charge: manual(), documents: [] }, cancelled)).toMatchObject({ state: "pending", reason: "manual_without_items" });
  });
  it("o valor esperado da nota antiga conta o consumo que ela levou; o da nota nova, só diárias + extras", () => {
    const charges = [lodging, extra, imported(), manual()];
    expect(lodgingNoteExpectedCents("lodging_only", STAY_TOTAL, charges)).toBe(LODGING_ONLY);
    expect(lodgingNoteExpectedCents("lodging_only", STAY_TOTAL, charges, undefined, { invoiceCents: LODGING_ONLY })).toBe(LODGING_ONLY);
    // Nota antiga que saiu com o consumo lançado à mão dentro: não é diferença.
    expect(lodgingNoteExpectedCents("lodging_only", STAY_TOTAL, charges, undefined, { invoiceCents: LODGING_ONLY + 700 })).toBe(LODGING_ONLY + 700);
    // Nota nova com o mesmo valor: é diferença.
    expect(lodgingNoteExpectedCents("lodging_only", STAY_TOTAL, charges, undefined, { invoiceCents: LODGING_ONLY + 700, mayCarryConsumption: false })).toBe(LODGING_ONLY);
    // Com a conta antiga também dentro dela.
    expect(lodgingNoteExpectedCents("lodging_only", STAY_TOTAL, charges, undefined,
      { invoiceCents: STAY_TOTAL, nfceStartDate: "2026-12-01", billFacts: facts("2026-09-10T15:00:00Z") })).toBe(STAY_TOTAL);
  });
});

describe("R2 a) e b): frases dos produtos (a prévia da nota usa estas)", () => {
  it("produto sem vínculo e produto aguardando a contabilidade", () => {
    expect(productUnlinkedMessage("Suco de teste")).toBe("Falta vincular o produto Suco de teste");
    expect(productAwaitingAccountantMessage("Americano")).toBe("Aguardando classificação da contabilidade: Americano");
  });
});

describe("R2 c) conta ainda não paga", () => {
  it("com consumo e sem cobrança na reserva: aguardando pagamento; vazia: não conta", () => {
    for (const accountStatus of ["open", "closed_pending_payment"] as const) {
      for (const nfceProduction of [true, false])
        expect(consumptionAccountState({ charge: null, documents: [], accountStatus, hasConsumption: true }, { nfceProduction }))
          .toMatchObject({ state: "awaiting_payment", message: AWAITING_PAYMENT_MESSAGE });
      expect(consumptionAccountState({ charge: null, documents: [], accountStatus, hasConsumption: false }, ON).state).toBeNull();
    }
    expect(consumptionAccountState({ charge: null, documents: [], accountStatus: "paid", hasConsumption: true }, ON).state).toBeNull();
  });
  it("conta fechada já lançada na reserva: espera o pagamento, com a nota de consumo ligada ou não; paga, fica pendente", () => {
    expect(AWAITING_PAYMENT_MESSAGE).toBe("Aguardando pagamento da conta");
    for (const nfceProduction of [true, false])
      expect(consumptionAccountState({ charge: imported(), documents: [], accountStatus: "closed_pending_payment", hasConsumption: true }, { nfceProduction }))
        .toMatchObject({ state: "awaiting_payment", message: "Aguardando pagamento da conta" });
    expect(consumptionAccountState({ charge: imported(), documents: [], accountStatus: "paid", hasConsumption: true }, ON).state).toBe("pending");
  });
});

describe("R2 d) conta paga sem forma de pagamento registrada", () => {
  it("NÃO bloqueia mais: a nota pode ser emitida e a confirmação pede a forma de pagamento", () => {
    for (const billFacts of [new Map([[ACCOUNT, { paid: true, paidAt: "2026-12-05T12:00:00Z", paymentRecognized: false }]]),
      new Map([[ACCOUNT, { paid: true, paidAt: null, paymentRecognized: false }]])]) {
      const decision = routeConsumptionCharge(imported(), { ...ON, billFacts });
      expect(decision).toMatchObject({ route: "consumption_note", reason: "ready", nfceBlocked: false, paymentChoiceRequired: true, message: null });
      expect(consumptionAccountState({ charge: imported(), documents: [], accountStatus: "paid" }, { ...ON, billFacts })).toMatchObject({ state: "pending", paymentChoiceRequired: true });
      // E nunca vai para a nota de hospedagem.
      expect(lodgingNoteAmount(STAY_TOTAL, [lodging, extra, imported(), manual()]).amountCents).toBe(LODGING_ONLY);
    }
    // Com a forma registrada (ou conta ainda sem pagamento), nada a escolher.
    expect(routeConsumptionCharge(imported(), { ...ON, billFacts: new Map([[ACCOUNT, { paid: true, paidAt: "2026-12-05T12:00:00Z", paymentRecognized: true }]]) }).paymentChoiceRequired).toBe(false);
    expect(routeConsumptionCharge(imported(), { ...ON, billFacts: new Map([[ACCOUNT, { paid: false, paidAt: null, paymentRecognized: false }]]) }).paymentChoiceRequired).toBe(false);
  });
});

describe("R2 e) consumo do aplicativo com valor ajustado à mão", () => {
  it("valor diferente do aplicativo ou itens corrigidos contam como ajuste", () => {
    expect(isHandAdjustedCharge(imported())).toBe(false);
    expect(isHandAdjustedCharge(imported({ sourceAmountCents: undefined }))).toBe(false);
    expect(isHandAdjustedCharge(imported({ amountCents: 2000 }))).toBe(true);
    expect(isHandAdjustedCharge(imported({ localItems: [{ id: "item" }] }))).toBe(true);
    expect(isHandAdjustedCharge(imported({ localItems: [] }))).toBe(true);
  });
  it("ajuste que não fecha com produtos: pendente, com a frase e o caminho para a correção na reserva; nunca na hospedagem", () => {
    for (const adjusted of [imported({ amountCents: 2000 }), imported({ localItems: [] }),
      // itens que não são produtos de verdade
      imported({ amountCents: 2000, localItems: [{ id: "avulso", category: "minibar", description: "Ajuste", quantity: 1, totalCents: 2000 }] }),
      // soma diferente do valor da cobrança
      imported({ amountCents: 2000, localItems: [item(PRODUCT_A, 1, 1500)] }),
      // valor que não divide pela quantidade
      imported({ amountCents: 2000, localItems: [item(PRODUCT_A, 3, 2000)] })]) {
      expect(routeConsumptionCharge(adjusted, ON)).toMatchObject({ route: "consumption_note", reason: "adjusted_by_hand", nfceBlocked: true, resolve: "reservation",
        message: "O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens." });
      expect(consumptionAccountState({ charge: adjusted, documents: [] }, ON)).toMatchObject({ state: "pending", reason: "adjusted_by_hand" });
      expect(lodgingNoteAmount(LODGING_ONLY + adjusted.amountCents, [lodging, extra, adjusted]).amountCents).toBe(LODGING_ONLY);
    }
  });
  it("ajuste itemizado com produtos de verdade e soma que fecha: pode emitir com os itens ajustados", () => {
    const localItems = [item(PRODUCT_A, 2, 1200), item(PRODUCT_B, 1, 800, "pool_bar")];
    const adjusted = imported({ amountCents: 2000, localItems });
    expect(itemizedConsumptionLines(localItems, 2000)).toEqual([
      { category: "minibar", productId: PRODUCT_A, description: "Produto de teste", quantity: 2, unitPriceCents: 600 },
      { category: "pool_bar", productId: PRODUCT_B, description: "Produto de teste", quantity: 1, unitPriceCents: 800 }]);
    expect(routeConsumptionCharge(adjusted, ON)).toMatchObject({ route: "consumption_note", reason: "ready", nfceBlocked: false });
    expect(consumptionAccountState({ charge: adjusted, documents: [] }, ON).state).toBe("pending");
  });
  it("item que carrega taxa de serviço junto não serve: o valor dele não é só do produto", () => {
    const localItems = [item(PRODUCT_B, 1, 1100, "pool_bar")];
    const sourceItems = [item(PRODUCT_B, 2, 2200, "pool_bar", { serviceChargeCents: 200 })];
    expect(itemizedConsumptionLines(localItems, 1100, sourceItems)).toBeNull();
    expect(itemizedConsumptionLines(localItems, 1100)).not.toBeNull();
    expect(routeConsumptionCharge(imported({ amountCents: 1100, sourceAmountCents: 2200, localItems, sourceItems }), ON).reason).toBe("adjusted_by_hand");
    for (const invalid of [null, undefined, [], [null], [item(PRODUCT_A, 0, 100)], [{ ...item(PRODUCT_A, 1, 100), category: "pool_bar" }]])
      expect(itemizedConsumptionLines(invalid as never, 100)).toBeNull();
  });
});

describe("R2 f) consumo lançado à mão", () => {
  it("sem os produtos: pendente, com a frase que manda lançar os produtos pelo aplicativo de consumo (conta da suíte); nunca na nota de hospedagem", () => {
    for (const context of [ON, { nfceProduction: false }, { nfceProduction: false, nfceMode: "test" as const }]) {
      expect(routeConsumptionCharge(manual(), context)).toEqual({ route: "consumption_note", reason: "manual_without_items",
        message: "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio.", nfceBlocked: true, resolve: "reservation",
        paymentChoiceRequired: true, warning: null });
      expect(consumptionAccountState({ charge: manual(), documents: [] }, context)).toMatchObject({ state: "pending", resolve: "reservation", message: expect.stringContaining("escolha os produtos do cardápio") });
    }
    expect(lodgingNoteAmount(LODGING_ONLY + 700, [lodging, extra, manual()]).amountCents).toBe(LODGING_ONLY);
  });
  it("itemizado (produtos de verdade, soma igual ao valor): tem nota de consumo, com a forma de pagamento pedida na confirmação", () => {
    const itemized = manual({ localItems: [item(PRODUCT_A, 2, 400), item(PRODUCT_B, 1, 300, "pool_bar")] });
    expect(routeConsumptionCharge(itemized, ON)).toMatchObject({ route: "consumption_note", reason: "ready", nfceBlocked: false, paymentChoiceRequired: true });
    // Soma diferente do valor lançado: continua sem os produtos certos.
    expect(routeConsumptionCharge(manual({ localItems: [item(PRODUCT_A, 1, 400)] }), ON).reason).toBe("manual_without_items");
  });
  it("a chave da nota do consumo lançado à mão é a própria cobrança; a do consumo do aplicativo, a conta", () => {
    expect(consumptionNoteKey(manual())).toBe(MANUAL_ID);
    expect(consumptionNoteKey(imported())).toBe(ACCOUNT);
    expect(consumptionChargeAccountId(manual())).toBeNull();
    expect(consumptionNoteKey(manual({ id: null }))).toBeNull();
    expect(consumptionNoteKey(lodging)).toBeNull();
    // Nota emitida para o consumo lançado à mão: vale pela nota dela.
    expect(consumptionAccountState({ charge: manual(), documents: [document("issued")] }, ON).state).toBe("issued");
    expect(routeConsumptionCharge(manual(), { ...ON, liveNfceAccountIds: new Set([MANUAL_ID]) }).reason).toBe("consumption_note_exists");
  });
});

describe("R2 g) data de início da nota de consumo", () => {
  const facts = (paidAt: string | null) => new Map([[ACCOUNT, { paid: true, paidAt, paymentRecognized: true }]]);
  it("lê só AAAA-MM-DD de um dia que existe; o dia da conta é o da pousada (UTC-3)", () => {
    expect(nfceStartDate({ FISCAL_NFCE_START_DATE: "2026-12-01" })).toBe("2026-12-01");
    for (const value of [undefined, "", "01/12/2026", "2026-13-01", "2026-02-30", "2026-12-1"]) expect(nfceStartDate({ FISCAL_NFCE_START_DATE: value })).toBeNull();
    expect(pousadaDay("2026-12-01T02:30:00Z")).toBe("2026-11-30");
    expect(pousadaDay("2026-12-01T03:00:00Z")).toBe("2026-12-01");
    expect(pousadaDay(null)).toBeNull();
  });
  it("conta paga antes dela NÃO vai mais para a hospedagem: fica pendente, pode emitir, só ganha o aviso de conta antiga", () => {
    const before = { ...ON, nfceStartDate: "2026-12-01", billFacts: facts("2026-09-10T15:00:00Z") };
    expect(routeConsumptionCharge(imported(), before)).toEqual({ route: "consumption_note", reason: "ready", message: null, nfceBlocked: false, resolve: null,
      paymentChoiceRequired: false, warning: "Conta antiga: confira antes de emitir" });
    expect(OLD_ACCOUNT_WARNING).toBe("Conta antiga: confira antes de emitir");
    expect(consumptionAccountState({ charge: imported(), documents: [], accountStatus: "paid" }, before)).toMatchObject({ state: "pending", warning: OLD_ACCOUNT_WARNING });
    expect(lodgingNoteAmount(STAY_TOTAL, [lodging, extra, imported(), manual()]).amountCents).toBe(LODGING_ONLY);
    // Conta paga depois do início, ou sem data de início: sem aviso.
    expect(routeConsumptionCharge(imported(), { ...before, billFacts: facts("2026-12-01T12:00:00Z") }).warning).toBeNull();
    expect(routeConsumptionCharge(imported(), { ...ON, billFacts: facts("2026-09-10T15:00:00Z") }).warning).toBeNull();
  });
});

describe("R4: a nota de consumo só é emitida de verdade quando ligada em produção", () => {
  it("desligada: pendente, com a frase e o caminho para Fiscal > Situação", () => {
    const off = { nfceProduction: false, nfceMode: "off" as const };
    expect(routeConsumptionCharge(imported(), off)).toEqual({ route: "consumption_note", reason: "nfce_off", message: "A nota de consumo está desligada",
      nfceBlocked: true, resolve: "fiscal_status", paymentChoiceRequired: false, warning: null });
    expect(consumptionAccountState({ charge: imported(), documents: [] }, off)).toMatchObject({ state: "pending", message: "A nota de consumo está desligada" });
    expect(consumptionReasonSentence("nfce_off")).toBe("A nota de consumo está desligada. Veja em Fiscal > Situação.");
    // Sem o modo informado, "não está em produção" vale como desligada.
    expect(routeConsumptionCharge(imported(), { nfceProduction: false }).reason).toBe("nfce_off");
  });
  it("em teste: pendente, com a frase própria; a nota de teste emitida nunca conta como emitida", () => {
    const test = { nfceProduction: false, nfceMode: "test" as const };
    expect(routeConsumptionCharge(imported(), test)).toMatchObject({ reason: "nfce_test", message: "A nota de consumo está em teste", nfceBlocked: true, resolve: "fiscal_status" });
    expect(consumptionReasonSentence("nfce_test")).toBe("A nota de consumo está em teste. Veja em Fiscal > Situação.");
    expect(consumptionAccountState({ charge: imported(), documents: [document("issued", "homologation")] }, test)).toMatchObject({ state: "pending", hasTestNote: true });
    expect(consumptionAccountState({ charge: null, documents: [document("issued", "homologation")] }, test)).toMatchObject({ state: null, hasTestNote: true });
  });
  it("o que falta resolver no consumo aparece antes: produtos não informados e ajuste à mão valem com a nota desligada também", () => {
    const off = { nfceProduction: false, nfceMode: "off" as const };
    expect(routeConsumptionCharge(manual(), off).reason).toBe("manual_without_items");
    expect(routeConsumptionCharge(imported({ amountCents: 2000 }), off).reason).toBe("adjusted_by_hand");
  });
});

describe("nota de consumo ligada em produção: o caminho normal", () => {
  it("conta paga sem nota fica pendente e pode emitir; recusada e cancelada pedem ação; emitida e enviada valem como estão", () => {
    expect(routeConsumptionCharge(imported(), ON)).toEqual({ route: "consumption_note", reason: "ready", message: null, nfceBlocked: false, resolve: null,
      paymentChoiceRequired: false, warning: null });
    expect(consumptionAccountState({ charge: imported(), documents: [] }, ON)).toMatchObject({ state: "pending", message: null });
    expect(consumptionAccountState({ charge: imported(), documents: [document("rejected")] }, ON).state).toBe("rejected");
    expect(consumptionAccountState({ charge: imported(), documents: [document("rejected", "production", "2026-11-19T00:00:00Z"), document("cancelled")] }, ON).state).toBe("cancelled");
    expect(consumptionAccountState({ charge: imported(), documents: [document("rejected"), document("issued")] }, ON).state).toBe("issued");
    expect(consumptionAccountState({ charge: imported(), documents: [document("unknown")] }, ON).state).toBe("processing");
  });
  it("nota de teste nunca conta como emitida; cobrança cancelada não conta para nada", () => {
    expect(consumptionAccountState({ charge: imported(), documents: [document("issued", "homologation")] }, ON)).toMatchObject({ state: "pending", hasTestNote: true });
    expect(consumptionAccountState({ charge: imported({ status: "cancelled" }), documents: [] }, ON).state).toBeNull();
  });
  it("conta que já tem nota de consumo de produção viva vale pela nota dela, mesmo com a chave desligada depois", () => {
    const live = new Set([ACCOUNT]);
    expect(routeConsumptionCharge(imported(), { nfceProduction: false, liveNfceAccountIds: live })).toMatchObject({ route: "consumption_note", reason: "consumption_note_exists", nfceBlocked: false });
    expect(routeConsumptionCharge(imported({ amountCents: 2000 }), { ...ON, liveNfceAccountIds: live }).reason).toBe("consumption_note_exists");
    // Outra conta da mesma reserva segue a regra dela.
    expect(routeConsumptionCharge(imported({ sourceKey: `consumption-account:${OTHER}` }), { ...ON, liveNfceAccountIds: live }).reason).toBe("ready");
  });
});

describe("R5: nota de consumo só de valor recebido na reserva", () => {
  const charge = (more: Partial<{ status: string; amountCents: number; distributedCents: number; reservationExternalId: string | null }> = {}) =>
    ({ status: "active", amountCents: 7600, distributedCents: 7600, reservationExternalId: "stays-a", ...more });
  it("valor da conta por trás da nota: com a taxa fora da nota ela volta a somar; com a taxa dentro, a nota já é o valor", () => {
    // Notas reais: 70,00 com taxa 6,00 fora ↔ cobrança 76,00; 106,80 com taxa 8,80 dentro ↔ cobrança 106,80.
    expect(consumptionNoteBaseCents({ amountCents: 7000, serviceFeeCents: 600, serviceFeeMode: "excluded" })).toBe(7600);
    expect(consumptionNoteBaseCents({ amountCents: 10680, serviceFeeCents: 880, serviceFeeMode: "voutro" })).toBe(10680);
    expect(consumptionNoteBaseCents({ amountCents: 1000, serviceFeeCents: 0, serviceFeeMode: "excluded" })).toBe(1000);
  });
  it("só libera com a cobrança ativa, na mesma reserva, com o mesmo valor e toda recebida", () => {
    expect(consumptionReceiptGate(charge(), { baseCents: 7600, reservationExternalId: "stays-a" })).toBeNull();
    expect(consumptionReceiptGate(charge(), { baseCents: 7600 })).toBeNull();
    expect(consumptionReceiptGate(null, { baseCents: 7600 })).toBe("receipt_charge_missing");
    expect(consumptionReceiptGate(charge({ status: "cancelled", distributedCents: 0 }), { baseCents: 7600 })).toBe("receipt_charge_missing");
    expect(consumptionReceiptGate(charge(), { baseCents: 7600, reservationExternalId: "stays-b" })).toBe("receipt_charge_missing");
    expect(consumptionReceiptGate(charge(), { baseCents: 7600, reservationExternalId: null })).toBe("receipt_charge_missing");
    expect(consumptionReceiptGate(charge({ distributedCents: 0 }), { baseCents: 7600 })).toBe("receipt_pending");
    expect(consumptionReceiptGate(charge({ distributedCents: 7599 }), { baseCents: 7600 })).toBe("receipt_pending");
    expect(consumptionReceiptGate(charge({ distributedCents: Number.NaN }), { baseCents: 7600 })).toBe("receipt_pending");
    expect(consumptionReceiptGate(charge(), { baseCents: 7000 })).toBe("receipt_amount_mismatch");
    expect(consumptionReceiptGate(charge({ amountCents: 0, distributedCents: 0 }), { baseCents: 0 })).toBe("receipt_amount_mismatch");
    // nota de 70,00 com a taxa fora ↔ cobrança de 76,00 recebida: libera
    expect(consumptionReceiptGate(charge(), { baseCents: consumptionNoteBaseCents({ amountCents: 7000, serviceFeeCents: 600, serviceFeeMode: "excluded" }) })).toBeNull();
    for (const reason of ["receipt_charge_missing", "receipt_pending"] as const) expect(RECEIPT_GATE_MESSAGES[reason]).toContain("Sem recebimento na reserva");
    expect(RECEIPT_GATE_MESSAGES.receipt_amount_mismatch).toContain("diferente do valor da conta");
  });
  it("a regra única deixa o consumo pendente enquanto a cobrança não está toda recebida, com a frase e o caminho da reserva", () => {
    expect(routeConsumptionCharge(imported({ distributedCents: 0 }), ON)).toMatchObject({ route: "consumption_note", reason: "receipt_pending",
      nfceBlocked: true, message: RECEIPT_PENDING_MESSAGE, resolve: "reservation" });
    expect(routeConsumptionCharge(imported({ distributedCents: 2500 }), ON).reason).toBe("ready");
    // sem a leitura do recebido, a regra não decide por ele (a emissão confere no servidor)
    expect(routeConsumptionCharge(imported(), ON).reason).toBe("ready");
    expect(routeConsumptionCharge(manual({ distributedCents: 100, localItems: [item(PRODUCT_A, 1, 700)] }), ON).reason).toBe("receipt_pending");
    expect(consumptionAccountState({ charge: imported({ distributedCents: 1000 }), documents: [] }, ON)).toMatchObject({ state: "pending", reason: "receipt_pending" });
    expect(consumptionReasonSentence("receipt_pending")).toBe(RECEIPT_PENDING_MESSAGE);
    // nota de produção viva continua valendo pela nota dela
    expect(consumptionAccountState({ charge: imported({ distributedCents: 0 }), documents: [document("issued")] }, ON).state).toBe("issued");
    expect(routeConsumptionCharge(imported({ distributedCents: 0 }), { ...ON, liveNfceAccountIds: new Set([ACCOUNT]) }).reason).toBe("consumption_note_exists");
  });
});
