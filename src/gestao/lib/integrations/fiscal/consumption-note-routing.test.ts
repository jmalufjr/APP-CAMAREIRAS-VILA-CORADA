import { describe, expect, it } from "vitest";
import {
  consumptionAccountState, consumptionChargeAccountId, isHandAdjustedCharge, lodgingNoteAmount, lodgingNoteCoversConsumption,
  lodgingNoteExpectedCents, nfceProductionActive, routeConsumptionCharge, type RoutingCharge,
} from "./consumption-note-routing";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const imported = (extra: Partial<RoutingCharge> = {}): RoutingCharge => ({ kind: "consumption", source: "consumption_api", status: "active",
  amountCents: 2500, sourceAmountCents: 2500, localItems: null, sourceKey: `consumption-account:${ACCOUNT}`, ...extra });
const manual: RoutingCharge = { kind: "consumption", source: "manual", status: "active", amountCents: 700 };
const lodging: RoutingCharge = { kind: "lodging", source: "stays", status: "active", amountCents: 10000 };
// total da estadia: 10000 de hospedagem + 2500 importados + 700 lançados à mão
const STAY_TOTAL = 13200;
const document = (status: "submitting" | "unknown" | "rejected" | "issued" | "cancelled", environment: "production" | "homologation" = "production", createdAt = "2026-11-20T12:00:00Z") =>
  ({ status, environment, createdAt });

describe("chave da regra: nota de consumo ligada em produção", () => {
  it("só vale com a emissão ligada E o ambiente em produção", () => {
    expect(nfceProductionActive({ FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "production" })).toBe(true);
    for (const env of [{}, { FISCAL_NFCE_ISSUANCE_ENABLED: "true" }, { FISCAL_NFCE_ENVIRONMENT: "production" },
      { FISCAL_NFCE_ISSUANCE_ENABLED: "true", FISCAL_NFCE_ENVIRONMENT: "homologation" },
      { FISCAL_NFCE_ISSUANCE_ENABLED: "TRUE", FISCAL_NFCE_ENVIRONMENT: "production" },
      { FISCAL_NFCE_ISSUANCE_ENABLED: "false", FISCAL_NFCE_ENVIRONMENT: "production" }]) expect(nfceProductionActive(env)).toBe(false);
  });
});

describe("a) nota de consumo desligada ou em teste: nada muda", () => {
  it("o consumo importado continua dentro da nota de hospedagem, que sai 'total'", () => {
    const charges = [lodging, imported(), manual];
    expect(lodgingNoteAmount(STAY_TOTAL, charges, { nfceProduction: false })).toMatchObject({ scope: "total", importedConsumptionCents: 0, amountCents: STAY_TOTAL });
    expect(routeConsumptionCharge(imported(), { nfceProduction: false })).toEqual({ route: "lodging_note", reason: "nfce_not_in_production",
      message: "Incluído na nota de hospedagem", nfceBlocked: false });
  });
  it("o selo do consumo diz 'incluído na hospedagem', e uma nota de teste emitida não vira 'emitida'", () => {
    const state = consumptionAccountState({ charge: imported(), documents: [document("issued", "homologation")] }, { nfceProduction: false });
    expect(state).toMatchObject({ state: "included_in_lodging", route: "lodging_note", hasTestNote: true });
    // Sem cobrança na reserva, a nota de teste sozinha não conta nada.
    expect(consumptionAccountState({ charge: null, documents: [document("issued", "homologation")] }, { nfceProduction: false }))
      .toMatchObject({ state: null, hasTestNote: true });
  });
});

describe("b) nota de consumo ligada em produção", () => {
  it("o consumo importado sai na nota de consumo e a nota de hospedagem nova é só de hospedagem", () => {
    const charges = [lodging, imported(), manual];
    const amount = lodgingNoteAmount(STAY_TOTAL, charges, { nfceProduction: true });
    expect(amount).toMatchObject({ scope: "lodging_only", importedConsumptionCents: 2500, amountCents: 10700 });
    // No hash da preparação entra só o consumo que vai dentro da nota.
    expect(amount.includedConsumption).toEqual([manual]);
    expect(routeConsumptionCharge(imported(), { nfceProduction: true })).toEqual({ route: "consumption_note", reason: "nfce_production", message: null, nfceBlocked: false });
  });
  it("conta paga sem nota fica pendente; recusada e cancelada pedem ação; emitida e enviada valem como estão", () => {
    const context = { nfceProduction: true };
    expect(consumptionAccountState({ charge: imported(), documents: [] }, context).state).toBe("pending");
    expect(consumptionAccountState({ charge: imported(), documents: [document("rejected")] }, context).state).toBe("rejected");
    expect(consumptionAccountState({ charge: imported(), documents: [document("rejected", "production", "2026-11-19T00:00:00Z"), document("cancelled")] }, context).state).toBe("cancelled");
    expect(consumptionAccountState({ charge: imported(), documents: [document("rejected"), document("issued")] }, context).state).toBe("issued");
    expect(consumptionAccountState({ charge: imported(), documents: [document("unknown")] }, context).state).toBe("processing");
  });
  it("nota de teste nunca conta como emitida: a conta continua pendente", () => {
    expect(consumptionAccountState({ charge: imported(), documents: [document("issued", "homologation")] }, { nfceProduction: true }))
      .toMatchObject({ state: "pending", hasTestNote: true });
  });
  it("cobrança cancelada não entra em nota nenhuma", () => {
    const cancelled = imported({ status: "cancelled" });
    expect(lodgingNoteAmount(10700, [lodging, cancelled, manual], { nfceProduction: true })).toMatchObject({ importedConsumptionCents: 0, amountCents: 10700 });
    expect(consumptionAccountState({ charge: cancelled, documents: [] }, { nfceProduction: true }).state).toBeNull();
  });
});

describe("c) nota de hospedagem que já saiu com o consumo dentro", () => {
  it("emitida com scope total: o consumo está coberto e a nota de consumo fica bloqueada", () => {
    const context = { nfceProduction: true, lodgingInvoice: { status: "issued" as const, scope: "total" as const, number: "42" } };
    expect(routeConsumptionCharge(imported(), context)).toEqual({ route: "lodging_note", reason: "lodging_note_total",
      message: "O consumo desta reserva já saiu na nota de hospedagem", nfceBlocked: true });
    expect(consumptionAccountState({ charge: imported(), documents: [] }, context).state).toBe("included_in_lodging");
  });
  it("enviada e ainda sem confirmação também bloqueia: a nota pode ter sido registrada", () => {
    for (const status of ["submitting", "unknown"] as const)
      expect(lodgingNoteCoversConsumption({ status, scope: "total" })).toBe(true);
  });
  it("cancelada, recusada, rascunho ou só de hospedagem não cobrem nada: a regra volta ao normal", () => {
    for (const invoice of [{ status: "cancelled", scope: "total" }, { status: "rejected", scope: "total" }, { status: "draft", scope: "total" },
      { status: "issued", scope: "lodging_only" }, null, undefined] as const) {
      expect(lodgingNoteCoversConsumption(invoice)).toBe(false);
      expect(routeConsumptionCharge(imported(), { nfceProduction: true, lodgingInvoice: invoice }).route).toBe("consumption_note");
      expect(consumptionAccountState({ charge: imported(), documents: [] }, { nfceProduction: true, lodgingInvoice: invoice }).state).toBe("pending");
    }
  });
});

describe("d) consumo importado com valor corrigido à mão", () => {
  it("valor diferente do aplicativo ou itens corrigidos contam como correção", () => {
    expect(isHandAdjustedCharge(imported())).toBe(false);
    expect(isHandAdjustedCharge(imported({ sourceAmountCents: undefined }))).toBe(false);
    expect(isHandAdjustedCharge(imported({ amountCents: 2000 }))).toBe(true);
    // Itens corrigidos que somam o mesmo valor ainda são uma correção.
    expect(isHandAdjustedCharge(imported({ localItems: [{ id: "item" }] }))).toBe(true);
    expect(isHandAdjustedCharge(imported({ localItems: [] }))).toBe(true);
  });
  it("não vai para a nota de consumo: fica na nota de hospedagem, com a frase que explica", () => {
    const adjusted = imported({ amountCents: 2000 });
    expect(routeConsumptionCharge(adjusted, { nfceProduction: true })).toEqual({ route: "lodging_note", reason: "adjusted_by_hand",
      message: "Valor ajustado à mão: sai na nota de hospedagem", nfceBlocked: true });
    // total da estadia com o valor corrigido: 10000 + 2000 + 700
    const amount = lodgingNoteAmount(12700, [lodging, adjusted, manual], { nfceProduction: true });
    expect(amount).toMatchObject({ scope: "lodging_only", importedConsumptionCents: 0, amountCents: 12700 });
    expect(amount.includedConsumption).toEqual([adjusted, manual]);
    expect(consumptionAccountState({ charge: adjusted, documents: [] }, { nfceProduction: true }))
      .toMatchObject({ state: "included_in_lodging", message: "Valor ajustado à mão: sai na nota de hospedagem" });
  });
  it("uma conta corrigida e outra normal na mesma reserva: cada uma segue a sua rota", () => {
    const adjusted = imported({ amountCents: 2000 });
    const normal = imported({ amountCents: 1500, sourceAmountCents: 1500, sourceKey: `consumption-account:${OTHER}` });
    // 10000 + 2000 + 1500
    expect(lodgingNoteAmount(13500, [lodging, adjusted, normal], { nfceProduction: true })).toMatchObject({ importedConsumptionCents: 1500, amountCents: 12000 });
  });
});

describe("e) consumo lançado à mão, sem itens", () => {
  it("sempre na nota de hospedagem, com a nota de consumo ligada ou não", () => {
    for (const nfceProduction of [true, false]) {
      expect(routeConsumptionCharge(manual, { nfceProduction })).toMatchObject({ route: "lodging_note", reason: "manual_without_items" });
      expect(lodgingNoteAmount(10700, [lodging, manual], { nfceProduction })).toMatchObject({ importedConsumptionCents: 0, amountCents: 10700 });
    }
  });
});

describe("conta que já tem nota de consumo de produção viva", () => {
  it("nunca volta para a nota de hospedagem, mesmo com a chave desligada depois ou com o valor corrigido", () => {
    const live = new Set([ACCOUNT]);
    expect(consumptionChargeAccountId(imported())).toBe(ACCOUNT);
    expect(consumptionChargeAccountId(manual)).toBeNull();
    expect(routeConsumptionCharge(imported(), { nfceProduction: false, liveNfceAccountIds: live })).toMatchObject({ route: "consumption_note", reason: "consumption_note_exists" });
    expect(routeConsumptionCharge(imported({ amountCents: 2000 }), { nfceProduction: true, liveNfceAccountIds: live }).route).toBe("consumption_note");
    expect(lodgingNoteAmount(STAY_TOTAL, [lodging, imported(), manual], { nfceProduction: false, liveNfceAccountIds: live }))
      .toMatchObject({ scope: "total", importedConsumptionCents: 2500, amountCents: 10700 });
  });
});

describe("valor que a nota emitida deveria ter hoje (aviso de diferença)", () => {
  it("nota antiga 'total' confere com tudo; nota só de hospedagem confere sem o consumo que sai em nota de consumo", () => {
    const charges = [lodging, imported(), manual];
    expect(lodgingNoteExpectedCents("total", STAY_TOTAL, charges)).toBe(STAY_TOTAL);
    expect(lodgingNoteExpectedCents("lodging_only", STAY_TOTAL, charges)).toBe(10700);
    // Consumo corrigido à mão depois de uma nota só de hospedagem: a nota ficou menor que o cobrado.
    expect(lodgingNoteExpectedCents("lodging_only", 12700, [lodging, imported({ amountCents: 2000 }), manual])).toBe(12700);
  });
});

describe("conta ainda sem pagamento", () => {
  it("com consumo e sem cobrança na reserva: aguardando pagamento; vazia: não conta", () => {
    for (const accountStatus of ["open", "closed_pending_payment"] as const) {
      expect(consumptionAccountState({ charge: null, documents: [], accountStatus, hasConsumption: true }, { nfceProduction: true }).state).toBe("awaiting_payment");
      expect(consumptionAccountState({ charge: null, documents: [], accountStatus, hasConsumption: true }, { nfceProduction: false }).state).toBe("awaiting_payment");
      expect(consumptionAccountState({ charge: null, documents: [], accountStatus, hasConsumption: false }, { nfceProduction: true }).state).toBeNull();
    }
    expect(consumptionAccountState({ charge: null, documents: [], accountStatus: "paid", hasConsumption: true }, { nfceProduction: true }).state).toBeNull();
  });
  it("conta fechada já lançada na reserva: a nota de consumo espera o pagamento; se o consumo sai na hospedagem, já está incluído", () => {
    expect(consumptionAccountState({ charge: imported(), documents: [], accountStatus: "closed_pending_payment", hasConsumption: true }, { nfceProduction: true }).state).toBe("awaiting_payment");
    expect(consumptionAccountState({ charge: imported(), documents: [], accountStatus: "paid", hasConsumption: true }, { nfceProduction: true }).state).toBe("pending");
    expect(consumptionAccountState({ charge: imported(), documents: [], accountStatus: "closed_pending_payment", hasConsumption: true }, { nfceProduction: false }).state).toBe("included_in_lodging");
  });
});
