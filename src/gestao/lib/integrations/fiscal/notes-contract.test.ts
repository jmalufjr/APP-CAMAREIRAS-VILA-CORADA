import { describe, expect, it } from "vitest";
import {
  LODGING_BEFORE_CHECKOUT_DESCRIPTION, LODGING_CANCELLED_DESCRIPTION,
  NOTE_STATE_DESCRIPTIONS, NOTE_STATE_LABELS, NOTE_STATE_TONES, consumptionAccountNoteState, consumptionNoteState, dfeDocumentFromRow, dfeNsu,
  fiscalDbErrorCode, lodgingNoteState, lodgingNoteStateForStay, nfceDocumentFromRow, nfceDocumentState, noteIndicatorLabel, productMapKey, testNoteSignal,
  type DfeDocumentRow, type NfceDocumentRow, type NoteState,
} from "./notes-contract";

const STATES: NoteState[] = ["issued", "pending", "not_applicable", "processing", "rejected", "cancelled", "unavailable",
  "included_in_lodging", "awaiting_payment", "test"];

describe("rótulos dos selos", () => {
  it("tem rótulo, tom e frase por extenso para todos os estados, sem jargão técnico", () => {
    for (const state of STATES) {
      expect(NOTE_STATE_LABELS[state]).toMatch(/^\p{Lu}/u);
      expect(NOTE_STATE_TONES[state]).toMatch(/^(neutral|pending|success|danger)$/);
      for (const kind of ["lodging", "consumption"] as const) {
        expect(NOTE_STATE_DESCRIPTIONS[kind][state].length).toBeGreaterThan(10);
        expect(NOTE_STATE_DESCRIPTIONS[kind][state]).not.toMatch(/\b(NSU|cStat|DPS|mTLS|quartos?)\b/i);
      }
    }
    expect(noteIndicatorLabel("lodging", "issued")).toBe("Hospedagem: Emitida");
    expect(noteIndicatorLabel("consumption", "not_applicable")).toBe("Consumo: Não se aplica");
    expect(Object.keys(NOTE_STATE_LABELS).sort()).toEqual([...STATES].sort());
  });

  it("os estados novos têm os rótulos combinados, e nota de teste nunca aparece em verde", () => {
    expect(NOTE_STATE_LABELS).toMatchObject({ included_in_lodging: "Incluído na hospedagem (nota antiga)", awaiting_payment: "Aguardando pagamento da conta", test: "Teste" });
    expect(NOTE_STATE_TONES.test).not.toBe("success");
    expect(NOTE_STATE_TONES.included_in_lodging).toBe("neutral");
    expect(NOTE_STATE_TONES.awaiting_payment).toBe("neutral");
    // só "emitida" de verdade é verde
    expect(STATES.filter(state => NOTE_STATE_TONES[state] === "success")).toEqual(["issued"]);
    expect(noteIndicatorLabel("consumption", "test")).toBe("Consumo: Teste");
    expect(noteIndicatorLabel("consumption", "awaiting_payment")).toBe("Consumo: Aguardando pagamento da conta");
    expect(noteIndicatorLabel("consumption", "included_in_lodging")).toBe("Consumo: Incluído na hospedagem (nota antiga)");
  });

  it("um nome só por estado em todas as telas: 'Recusada' e 'Aguardando resposta'", () => {
    expect(NOTE_STATE_LABELS.rejected).toBe("Recusada");
    expect(NOTE_STATE_LABELS.processing).toBe("Aguardando resposta");
    expect(JSON.stringify(NOTE_STATE_LABELS)).not.toMatch(/Rejeitada|Em processamento/);
  });
});

describe("hospedagem: o que a tela mostra conforme a estadia", () => {
  const now = new Date("2026-11-20T15:00:00Z");
  it("só fica pendente depois do check-out; antes dele e em reserva cancelada não há nada a emitir", () => {
    expect(lodgingNoteStateForStay("pending", { checkOutDate: "2026-11-25", checkOutTime: "12:00" }, now))
      .toEqual({ state: "not_applicable", detail: LODGING_BEFORE_CHECKOUT_DESCRIPTION });
    expect(lodgingNoteStateForStay("pending", { checkOutDate: "2026-11-19", checkOutTime: "12:00" }, now)).toEqual({ state: "pending" });
    expect(lodgingNoteStateForStay("pending", { checkOutDate: "2026-11-19", cancelled: true }, now))
      .toEqual({ state: "not_applicable", detail: LODGING_CANCELLED_DESCRIPTION });
    // sem saber da estadia, nada muda
    expect(lodgingNoteStateForStay("pending", null, now)).toEqual({ state: "pending" });
    expect(lodgingNoteStateForStay("pending", undefined, now)).toEqual({ state: "pending" });
  });
  it("nota que já existe nunca é escondida", () => {
    for (const state of ["issued", "processing", "rejected", "cancelled", "unavailable"] as const) {
      expect(lodgingNoteStateForStay(state, { checkOutDate: "2099-01-01" }, now)).toEqual({ state });
      expect(lodgingNoteStateForStay(state, { checkOutDate: "2026-01-01", cancelled: true }, now)).toEqual({ state });
    }
  });
});

describe("nota de consumo de teste (homologação)", () => {
  it("emitida em homologação é 'test', nunca 'issued'; os demais estados não mudam", () => {
    expect(nfceDocumentState("issued", "homologation")).toBe("test");
    expect(nfceDocumentState("issued", "production")).toBe("issued");
    expect(nfceDocumentState("issued")).toBe("issued");
    expect(nfceDocumentState("unknown", "homologation")).toBe("processing");
    expect(nfceDocumentState("rejected", "homologation")).toBe("rejected");
    expect(nfceDocumentState("cancelled", "homologation")).toBe("cancelled");
  });
  it("nota de teste não conta para o estado da conta", () => {
    const test = { status: "issued" as const, createdAt: "2026-11-20T12:00:00Z", environment: "homologation" as const };
    expect(consumptionAccountNoteState(true, [test])).toBe("pending");
    expect(consumptionAccountNoteState(false, [test])).toBeNull();
    expect(consumptionAccountNoteState(true, [test, { status: "issued", createdAt: "2026-11-21T12:00:00Z", environment: "production" }])).toBe("issued");
  });
  it("na reserva, o que pede ação vem antes; 'aguardando pagamento' vence 'emitida' e 'incluído'", () => {
    expect(consumptionNoteState(["included_in_lodging"])).toBe("included_in_lodging");
    expect(consumptionNoteState(["issued", "included_in_lodging"])).toBe("issued");
    expect(consumptionNoteState(["issued", "awaiting_payment", "included_in_lodging"])).toBe("awaiting_payment");
    expect(consumptionNoteState(["awaiting_payment", "pending"])).toBe("pending");
    expect(consumptionNoteState([])).toBe("not_applicable");
  });
});

describe("estado da nota de hospedagem", () => {
  it("reserva sem nota ou só preparada fica pendente; envio sem resposta fica em processamento", () => {
    expect(lodgingNoteState(undefined)).toBe("pending");
    expect(lodgingNoteState(null)).toBe("pending");
    expect(lodgingNoteState("draft")).toBe("pending");
    expect(lodgingNoteState("submitting")).toBe("processing");
    expect(lodgingNoteState("unknown")).toBe("processing");
    expect(lodgingNoteState("rejected")).toBe("rejected");
    expect(lodgingNoteState("issued")).toBe("issued");
    expect(lodgingNoteState("cancelled")).toBe("cancelled");
  });
});

describe("estado da nota de consumo", () => {
  const document = (status: NfceDocumentRow["status"], createdAt: string) => ({ status, createdAt });

  it("uma conta: nota emitida vence, depois envio em andamento, depois a última tentativa", () => {
    expect(consumptionAccountNoteState(true, [])).toBe("pending");
    expect(consumptionAccountNoteState(false, [])).toBeNull();
    expect(consumptionAccountNoteState(false, [document("issued", "2026-11-01T10:00:00Z")])).toBe("issued");
    expect(consumptionAccountNoteState(true, [document("submitting", "2026-11-01T10:00:00Z")])).toBe("processing");
    expect(consumptionAccountNoteState(true, [document("unknown", "2026-11-01T10:00:00Z")])).toBe("processing");
    expect(consumptionAccountNoteState(true, [document("cancelled", "2026-11-03T10:00:00Z"), document("rejected", "2026-11-02T10:00:00Z")])).toBe("cancelled");
    expect(consumptionAccountNoteState(true, [document("cancelled", "2026-11-01T10:00:00Z"), document("rejected", "2026-11-02T10:00:00Z")])).toBe("rejected");
    expect(consumptionAccountNoteState(true, [document("rejected", "2026-11-01T10:00:00Z"), document("issued", "2026-11-02T10:00:00Z")])).toBe("issued");
    expect(consumptionAccountNoteState(false, [document("rejected", "2026-11-01T10:00:00Z")])).toBeNull();
  });

  it("a reserva mostra o que mais pede atenção entre as contas", () => {
    expect(consumptionNoteState([])).toBe("not_applicable");
    expect(consumptionNoteState(["issued", "issued"])).toBe("issued");
    expect(consumptionNoteState(["issued", "cancelled"])).toBe("cancelled");
    expect(consumptionNoteState(["issued", "cancelled", "pending"])).toBe("pending");
    expect(consumptionNoteState(["pending", "rejected"])).toBe("rejected");
    expect(consumptionNoteState(["rejected", "processing", "issued"])).toBe("processing");
    expect(nfceDocumentState("submitting")).toBe("processing");
    expect(nfceDocumentState("cancelled")).toBe("cancelled");
  });
});

describe("conversão das linhas do banco", () => {
  it("converte a NFC-e, inclusive números que chegam como texto", () => {
    const row: NfceDocumentRow = { id: "id", property_id: "property", environment: "homologation", series: 1, number: "12", access_key: null,
      account_id: "account", reservation_external_id: "external", reservation_reference: "QA01", status: "rejected", revision: 3,
      amount_cents: "1500", service_fee_cents: "150", service_fee_mode: "voutro", item_count: 2, items_hash: "a".repeat(64), account_version: "9",
      consumer_identified: true, transmission_started_at: null, rejection_code: "878", rejection_message: "Rejeição sintética", protocol: null,
      issued_at: null, cancelled_at: null, cancellation_protocol: null, cancellation_reason: null, number_released_at: "2026-11-01T10:00:00Z",
      actor: "synthetic-actor", request_id: "request", created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T10:00:00Z" };
    expect(nfceDocumentFromRow(row)).toMatchObject({ number: 12, amountCents: 1500, serviceFeeCents: 150, serviceFeeMode: "voutro", accountVersion: 9,
      state: "rejected", numberReleased: true, consumerIdentified: true, accessKey: null, rejectionCode: "878" });
  });

  it("converte o documento recebido e só diz que há XML completo quando há", () => {
    const row: DfeDocumentRow = { id: "id", source: "cte", nsu: "000000000000007", schema_name: "procCTe_v4.00.xsd", kind: "summary", access_key: "2".repeat(44),
      model: "57", number: "45", series: 1, issuer_document: "11222333000181", issuer_name: "Transportadora Sintética", recipient_document: null,
      recipient_name: null, taker_document: null, taker_name: null, issued_at: null, amount_cents: "9900", situation: "authorized", event_type: null,
      event_description: null, cancels_document: false, company_roles: ["taker"], is_current: true, manifestation_state: "none", manifestation_code: null,
      manifestation_at: null, manifestation_attempts: 0, full_fetch_attempts: 2, full_fetch_at: null, imported_at: "2026-11-01T09:00:00Z" };
    expect(dfeDocumentFromRow(row)).toMatchObject({ number: 45, amountCents: 9900, hasFullXml: false, current: true, fullFetchAttempts: 2, companyRoles: ["taker"] });
    expect(dfeDocumentFromRow({ ...row, kind: "full", amount_cents: null, number: null }).hasFullXml).toBe(true);
    expect(dfeDocumentFromRow({ ...row, amount_cents: null, number: null })).toMatchObject({ amountCents: null, number: null });
  });
});

describe("marca de nota de teste nas telas de reserva", () => {
  it("nunca acende com a nota de consumo ligada em produção; fora de produção vale o que foi lido", () => {
    expect(testNoteSignal(true, true)).toBe(false);
    expect(testNoteSignal(false, true)).toBe(false);
    expect(testNoteSignal(true, false)).toBe(true);
    expect(testNoteSignal(false, false)).toBe(false);
  });
});

describe("utilitários do contrato", () => {
  it("o número de sequência da SEFAZ tem sempre 15 dígitos", () => {
    expect(dfeNsu(0)).toBe("000000000000000");
    expect(dfeNsu("123")).toBe("000000000000123");
    expect(dfeNsu(BigInt("999999999999999"))).toBe("999999999999999");
    expect(() => dfeNsu("-1")).toThrow("FISCAL_NSU_INVALID");
    expect(() => dfeNsu("1234567890123456")).toThrow("FISCAL_NSU_INVALID");
    expect(() => dfeNsu("12a")).toThrow("FISCAL_NSU_INVALID");
  });

  it("só reconhece os códigos de erro do banco; texto cru nunca passa", () => {
    expect(fiscalDbErrorCode({ message: "NFCE_ACCOUNT_BUSY" })).toBe("NFCE_ACCOUNT_BUSY");
    expect(fiscalDbErrorCode({ message: "FISCAL_CURSOR_CONFLICT: detalhe" })).toBe("FISCAL_CURSOR_CONFLICT");
    expect(fiscalDbErrorCode({ message: "duplicate key value violates unique constraint" })).toBeNull();
    expect(fiscalDbErrorCode({ message: "NFCE_CHANGED_BUT_NOT_REALLY" })).toBeNull();
    expect(fiscalDbErrorCode(null)).toBeNull();
  });

  it("a chave do vínculo de produto separa frigobar de bar da piscina", () => {
    const id = "ABCDEF00-0000-4000-8000-000000000001";
    expect(productMapKey("minibar", id)).toBe("minibar:abcdef00-0000-4000-8000-000000000001");
    expect(productMapKey("pool_bar", id)).not.toBe(productMapKey("minibar", id));
  });
});
