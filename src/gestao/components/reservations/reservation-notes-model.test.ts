import { describe, expect, it } from "vitest";
import {
  accountActionFeedback, accountStateNotes, amountChangeFromResult, amountChangedMessage,
  blockLink, cancelReasonError, classifyFiscalResponse, cleanCancelReason, consumerLabel, consumptionAccountActions, consumptionCoveredByLodging, consumptionFeedback, feedbackForState,
  fiscalFailureMessage, formatTaxDocument, issueConfirmationSentence, issuedAccountWarnings, lodgingActions, lodgingAlreadyCoversConsumption, lodgingBlocks, lodgingWaiverPanelActions, lodgingXmlHref,
  newRequestId, normalizeNoteDocument, normalizeNotePreview, normalizeReservationNotesPanel, panelConsumptionState, parseConsumerCpf, previewBlocks, recipientLabel,
  safeAreaHref, serviceFeeLine, testOnlyIssue, courtesyLines, HAND_ADJUSTED_MESSAGE, UNCERTAIN_MESSAGE, blocksBeyondRoute, routeLink,
  CONSUMPTION_NOTE_CONTENTS, LODGING_NOTE_CONTENTS, OFFICIAL_NOTE_LABEL, isOfficialConsumptionNote, isOfficialLodgingNote, lodgingBreakdownLines, lodgingContentsText,
  sefazAuthorizationText, consumptionContentsHint, notesIntroText, consumptionAmountLines, issuedNoteFacts, normalizeNoteConsumer, noteConsumerLabel,
  type ConsumptionAccountPanel, type LodgingNotePanel,
} from "./reservation-notes-model";
import { NFCE_ERROR_MESSAGES } from "@/gestao/lib/integrations/fiscal/nfce-errors";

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
  payment: { method: "pix", label: "Pix", tPag: "20" }, paidAt: "2026-11-20T15:00:00-03:00", blocks: [], canIssue: true, existing: null, ...extra });
const document = (extra: Record<string, unknown> = {}) => ({ id: DOCUMENT, environment: "production", series: 1, number: 12,
  accessKey: "2".repeat(44), accountId: ACCOUNT, status: "issued", amountCents: 3000, serviceFeeCents: 300, serviceFeeMode: "excluded",
  consumerIdentified: true, protocol: "123456789012345", issuedAt: "2026-11-20T18:00:00Z", ...extra });
const response = (extra: Record<string, unknown> = {}) => ({ ok: true, canWrite: true,
  lodging: { state: "pending", status: null, invoiceId: null, revision: 0, amountCents: 150000, scope: "lodging_only",
    recipient: { document: "", name: "", email: "" }, eligible: true, configured: true, blocks: [] },
  consumption: { state: "pending", environment: "production", accounts: [{ accountId: ACCOUNT, label: "Suíte 03", state: "pending", preview: preview(), document: null }] },
  ...extra });

describe("nota oficial: quando a tela afirma que a nota vale", () => {
  it("só nota de consumo emitida em produção é oficial; a de teste e a sem ambiente informado nunca são", () => {
    expect(OFFICIAL_NOTE_LABEL).toBe("Nota oficial, com validade fiscal");
    expect(isOfficialConsumptionNote(normalizeNoteDocument(document())!)).toBe(true);
    for (const extra of [{ environment: "homologation" }, { environment: undefined }, { status: "cancelled" }, { status: "rejected" }, { status: "unknown" }])
      expect(isOfficialConsumptionNote(normalizeNoteDocument(document(extra))!)).toBe(false);
    expect(isOfficialConsumptionNote(null)).toBe(false);
    expect(isOfficialLodgingNote({ status: "issued" })).toBe(true);
    for (const status of ["draft", "submitting", "unknown", "rejected", "cancelled", null] as const) expect(isOfficialLodgingNote({ status })).toBe(false);
  });

  it("mostra o protocolo de autorização da SEFAZ e a data e hora, com o que a rota trouxer", () => {
    expect(sefazAuthorizationText(normalizeNoteDocument(document())!)).toBe("Protocolo 123456789012345 · 20/11/2026, 15:00");
    expect(sefazAuthorizationText(normalizeNoteDocument(document({ issuedAt: null }))!)).toBe("Protocolo 123456789012345");
    expect(sefazAuthorizationText(normalizeNoteDocument(document({ protocol: null }))!)).toBe("20/11/2026, 15:00");
    expect(sefazAuthorizationText(normalizeNoteDocument(document({ protocol: null, issuedAt: null }))!)).toBeNull();
    // Nota de teste tem protocolo, mas nunca aparece como autorização de nota oficial.
    expect(sefazAuthorizationText(normalizeNoteDocument(document({ environment: "homologation" }))!)).toBeNull();
    expect(sefazAuthorizationText(null)).toBeNull();
  });
});

describe("o que entra em cada nota", () => {
  const lodgingPart = (extra: Partial<LodgingNotePanel> = {}) => ({ scope: "lodging_only" as const, includesConsumption: false, consumptionOutsideCents: 0, breakdown: null, ...extra });

  it("diz a regra em português simples: hospedagem = diárias + extras; consumo = todo o consumo do bar e do frigobar", () => {
    expect(LODGING_NOTE_CONTENTS).toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva");
    expect(CONSUMPTION_NOTE_CONTENTS).toBe("Nota de consumo (NFC-e): todo o consumo do bar e do frigobar");
    for (const text of [LODGING_NOTE_CONTENTS, CONSUMPTION_NOTE_CONTENTS]) expect(text).not.toMatch(/quarto|scope|homologa/i);
    expect(lodgingContentsText(lodgingPart())).toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva.");
    expect(plain(lodgingContentsText(lodgingPart({ consumptionOutsideCents: 8450 }))))
      .toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva. O consumo da reserva (R$ 84,50) fica fora desta nota e sai na nota de consumo, ao lado.");
    // Nota que ainda vai sair nunca diz que leva consumo, mesmo marcada assim por uma leitura antiga.
    const notSent = lodgingContentsText(lodgingPart({ includesConsumption: true, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 4000, combined: false } }));
    expect(notSent).toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva.");
    // Nota só de hospedagem ANTIGA, já emitida, que saiu com consumo dentro: a tela diz que é nota antiga e quanto.
    const old = lodgingContentsText(lodgingPart({ status: "issued", includesConsumption: true, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 4000, combined: false } }));
    expect(plain(old)).toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva. Esta é uma nota antiga, que saiu com consumo dentro (R$ 40,00).");
    // Nota antiga emitida com o consumo junto.
    expect(lodgingContentsText(lodgingPart({ scope: "total", status: "issued", consumptionOutsideCents: 0 }))).toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva + consumo da estadia (nota antiga).");
  });

  it("rascunho ou recusada gravada com o consumo junto sai hoje só com diárias e extras: nunca diz que leva o consumo", () => {
    for (const status of ["draft", "rejected", null] as const) {
      const text = plain(lodgingContentsText(lodgingPart({ scope: "total", status, consumptionOutsideCents: 8450 })));
      expect(text).toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva. O consumo da reserva (R$ 84,50) fica fora desta nota e sai na nota de consumo, ao lado.");
      expect(text).not.toContain("consumo da estadia");
      // Rascunho marcado como levando consumo lançado à mão (regra antiga): também não.
      const carried = plain(lodgingContentsText(lodgingPart({ scope: "total", status, consumptionOutsideCents: 8450, includesConsumption: true,
        breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 4000, combined: false } })));
      expect(carried).not.toMatch(/consumo da estadia|nota antiga|Também entra/);
      expect(carried).toContain("(R$ 84,50) fica fora desta nota");
    }
    // Nota que já foi para o portal com o consumo junto continua dizendo que levou tudo (é nota antiga).
    for (const status of ["issued", "submitting", "unknown", "cancelled"] as const)
      expect(lodgingContentsText(lodgingPart({ scope: "total", status, consumptionOutsideCents: 8450 }))).toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva + consumo da estadia (nota antiga).");
    for (const outside of [0, null, undefined])
      expect(lodgingContentsText(lodgingPart({ scope: "total", status: "draft", consumptionOutsideCents: outside }))).toBe("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva.");
  });

  it("a regra das duas notas vale sempre; desligada ou em teste, a tela diz que o consumo fica pendente", () => {
    const read = (consumption: Record<string, unknown>) => normalizeReservationNotesPanel(response({ consumption: { accounts: [], ...consumption } }))!.consumption;
    expect(read({ environment: "production", nfceProduction: true }).nfceProduction).toBe(true);
    expect(read({ environment: "production", nfceProduction: false }).nfceProduction).toBe(false);
    expect(read({ environment: "homologation", nfceProduction: false }).nfceProduction).toBe(false);
    for (const value of [undefined, null, "true", 1]) expect(read({ environment: "production", nfceProduction: value }).nfceProduction).toBeNull();
    const rule = "Nota de hospedagem (NFS-e): diárias + extras lançados na reserva. Nota de consumo (NFC-e): todo o consumo do bar e do frigobar.";
    expect(notesIntroText(true)).toBe(rule);
    expect(consumptionContentsHint(true)).toBe("Nota de consumo (NFC-e): todo o consumo do bar e do frigobar.");
    expect(notesIntroText(false)).toBe(`${rule} A nota de consumo de verdade ainda não está ligada: o consumo fica pendente até ela ser ligada e não entra na nota de hospedagem.`);
    expect(consumptionContentsHint(false)).toBe("Nota de consumo (NFC-e): todo o consumo do bar e do frigobar. Enquanto ela não está ligada de verdade, o consumo fica pendente.");
    // Sem a informação: a regra (que vale sempre), sem afirmar se a nota de consumo está ligada.
    for (const value of [null, undefined]) {
      expect(notesIntroText(value)).toBe(rule);
      expect(consumptionContentsHint(value)).toBe("Nota de consumo (NFC-e): todo o consumo do bar e do frigobar.");
    }
    for (const value of [true, false, null]) expect(`${notesIntroText(value)} ${consumptionContentsHint(value)}`).not.toMatch(/sai na nota de hospedagem/);
  });

  it("mostra Hospedagem, Extras e Valor da nota, e as linhas sempre somam o valor", () => {
    const lines = (breakdown: LodgingNotePanel["breakdown"], amountCents: number | null) =>
      lodgingBreakdownLines(breakdown, amountCents).map(line => `${line.label} ${line.value.replace(/\s/g, " ")}${line.total ? " (total)" : ""}`);
    expect(lines({ lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false }, 110000))
      .toEqual(["Hospedagem R$ 950,00", "Extras R$ 150,00", "Valor da nota R$ 1.100,00 (total)"]);
    // Sem extras lançados, a linha continua lá: é ela que mostra que os extras entram nesta nota.
    expect(lines({ lodgingCents: 110000, extrasCents: 0, consumptionCents: 0, combined: false }, 110000))
      .toEqual(["Hospedagem R$ 1.100,00", "Extras R$ 0,00", "Valor da nota R$ 1.100,00 (total)"]);
    expect(lines({ lodgingCents: 95000, extrasCents: 15000, consumptionCents: 4000, combined: false }, 114000))
      .toEqual(["Hospedagem R$ 950,00", "Extras R$ 150,00", "Consumo dentro desta nota (nota antiga) R$ 40,00", "Valor da nota R$ 1.140,00 (total)"]);
    // Desconto lançado como extra: valor negativo, com o nome certo.
    expect(lines({ lodgingCents: 120000, extrasCents: -10000, consumptionCents: 0, combined: false }, 110000))
      .toEqual(["Hospedagem R$ 1.200,00", "Extras e descontos -R$ 100,00", "Valor da nota R$ 1.100,00 (total)"]);
    // A origem não separou diárias de extras: uma linha só, sem "Extras R$ 0,00" enganoso.
    expect(lines({ lodgingCents: 110000, extrasCents: 0, consumptionCents: 0, combined: true }, 110000))
      .toEqual(["Hospedagem e extras R$ 1.100,00", "Valor da nota R$ 1.100,00 (total)"]);
    // Composição que não soma o valor mostrado (valor mudou na confirmação) ou ausente: nenhuma linha.
    expect(lines({ lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false }, 120000)).toEqual([]);
    expect(lines(null, 110000)).toEqual([]);
    expect(lines({ lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false }, null)).toEqual([]);
  });

  it("lê a composição da rota e descarta a que não fecha com o valor da nota", () => {
    const read = (lodgingExtra: Record<string, unknown>) => normalizeReservationNotesPanel(response({ lodging: { state: "pending", amountCents: 110000, ...lodgingExtra } }))!.lodging;
    expect(read({ breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false } }).breakdown)
      .toEqual({ lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false });
    expect(read({ breakdown: { lodgingCents: 120000, extrasCents: -10000, consumptionCents: 0, combined: false } }).breakdown?.extrasCents).toBe(-10000);
    for (const breakdown of [undefined, null, "x", { lodgingCents: 95000 }, { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 100, combined: false },
      { lodgingCents: -1, extrasCents: 110001, consumptionCents: 0 }, { lodgingCents: 95000.5, extrasCents: 14999.5, consumptionCents: 0 }])
      expect(read({ breakdown }).breakdown).toBeNull();
    expect(read({ amountCents: null, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0 } }).breakdown).toBeNull();
  });
});

describe("cortesia 100% (sem nota de hospedagem) no painel da reserva", () => {
  const waiver = { reason: "courtesy", note: null, createdBy: "ana", createdAt: "2026-11-05T15:00:00Z" };
  const read = (lodgingExtra: Record<string, unknown>) => normalizeReservationNotesPanel(response({ lodging: { state: "not_applicable", amountCents: null, ...lodgingExtra } }))!.lodging;

  it("lê a marcação e o 'pode marcar' da rota; fora do formato, nada", () => {
    expect(read({ waiver, canWaive: false })).toMatchObject({ waiver, canWaive: false });
    expect(read({ waiver: null, canWaive: true })).toMatchObject({ waiver: null, canWaive: true });
    expect(read({ waiver: { reason: "outro" }, canWaive: "sim" })).toMatchObject({ waiver: null, canWaive: false });
  });

  it("marcar só quando o servidor diz que pode; desfazer quando há marcação; quem só consulta não vê nenhum dos dois", () => {
    expect(lodgingWaiverPanelActions(read({ canWaive: true }), true)).toEqual({ waive: true, unwaive: false });
    expect(lodgingWaiverPanelActions(read({ canWaive: false }), true)).toEqual({ waive: false, unwaive: false });
    expect(lodgingWaiverPanelActions(read({ waiver }), true)).toEqual({ waive: false, unwaive: true });
    expect(lodgingWaiverPanelActions(read({ waiver, canWaive: true }), false)).toEqual({ waive: false, unwaive: false });
  });

  it("nota emitida fora do sistema: o cartão não oferece cancelar (o sistema não tem o XML dela)", () => {
    const outside = normalizeReservationNotesPanel(response({ lodging: { state: "issued", status: "issued", invoiceId: "00000000-0000-4000-8000-000000000001", number: "277", external: true } }))!.lodging;
    expect(outside.external).toBe(true);
    expect(lodgingActions(outside, true, false).cancel).toBe(false);
    expect(lodgingActions({ ...outside, external: undefined }, true, false).cancel).toBe(true);
  });

  it("com a cortesia marcada, o painel nunca oferece emitir a nota de hospedagem", () => {
    const marked = normalizeReservationNotesPanel(response({ lodging: { state: "pending", amountCents: 110000, waiver } }))!.lodging;
    expect(lodgingActions(marked, true, false).issue).toBe(false);
  });
});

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
    const data = normalizeReservationNotesPanel({ ok: true, lodging: { state: "Estado Ilegível!", revision: -3 },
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

  it("lê a data e hora da emissão da nota de hospedagem quando a rota informar (solta ou na linha da nota)", () => {
    expect(normalizeReservationNotesPanel(routeResponse())!.lodging.issuedAt).toBeNull();
    expect(normalizeReservationNotesPanel(response({ lodging: { state: "issued", issuedAt: "2026-11-20T18:00:00Z" } }))!.lodging.issuedAt).toBe("2026-11-20T18:00:00Z");
    expect(normalizeReservationNotesPanel(response({ lodging: { state: "issued", invoice: { id: INVOICE, status: "issued", revision: 3, number: "321", amountCents: 150000,
      scope: "lodging_only", issuedAt: "2026-11-20T18:00:00Z" } } }))!.lodging.issuedAt).toBe("2026-11-20T18:00:00Z");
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

  it("lê quem recebeu a nota de consumo com o documento mascarado, e nunca guarda um número inteiro", () => {
    const read = (accountExtra: Record<string, unknown>, documentExtra: Record<string, unknown> = {}) => normalizeReservationNotesPanel(response({
      consumption: { state: "issued", accounts: [{ accountId: ACCOUNT, label: "Suíte 03", state: "issued", preview: null, document: document(documentExtra), ...accountExtra }] } }))!.consumption.accounts[0];
    const company = read({ consumer: { kind: "cnpj", documentMasked: "**.222.333/0001-**", name: "EMPRESA SINTETICA DE TESTES LTDA" } });
    expect(company.consumer).toEqual({ kind: "cnpj", documentMasked: "**.222.333/0001-**", name: "EMPRESA SINTETICA DE TESTES LTDA" });
    expect(noteConsumerLabel(company.consumer!)).toBe("EMPRESA SINTETICA DE TESTES LTDA (CNPJ **.222.333/0001-**)");
    const person = read({ consumer: { kind: "cpf", documentMasked: "***.982.247-**", name: null } });
    expect(noteConsumerLabel(person.consumer!)).toBe("CPF ***.982.247-**");
    // Sem o cliente (a rota não pôde ler agora) ou com a nota sem cliente, fica nulo: o cartão usa a frase geral.
    expect(read({}).consumer).toBeNull();
    expect(read({ consumer: null }).consumer).toBeNull();
    expect(read({ consumer: { kind: "cpf", documentMasked: "***.982.247-**", name: null } }, { consumerIdentified: false }).consumer).toBeNull();
    // Número inteiro, máscara do outro tipo ou formato estranho nunca passam para a tela.
    for (const consumer of [{ kind: "cpf", documentMasked: CPF }, { kind: "cpf", documentMasked: "529.982.247-25" }, { kind: "cnpj", documentMasked: CNPJ },
      { kind: "cpf", documentMasked: "**.222.333/0001-**" }, { kind: "outro", documentMasked: "***.982.247-**" }, { kind: "cpf" }, "***.982.247-**"])
      expect(read({ consumer }).consumer).toBeNull();
    expect(normalizeNoteConsumer({ kind: "cnpj", documentMasked: "**.222.333/0001-**", name: "  Empresa \t Sintética  " })).toEqual({ kind: "cnpj", documentMasked: "**.222.333/0001-**", name: "Empresa Sintética" });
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
    // Nota emitida: a consulta aparece quando o servidor pede (conferir um cancelamento que ficou sem resposta).
    expect(consumptionAccountActions(issued, true)).toEqual({ issue: false, query: true, files: true, cancel: false });
    expect(consumptionAccountActions(issued, false).query).toBe(false);
    expect(consumptionAccountActions({ ...issued, serverActions: { query: false } }, true).query).toBe(false);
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

  it("nota de hospedagem com o consumo junto (emitida ou ainda em envio) cobre o consumo; cancelada deixa de cobrir", () => {
    expect(lodgingAlreadyCoversConsumption({ state: "issued", scope: "total" })).toBe(true);
    expect(lodgingAlreadyCoversConsumption({ state: "processing", status: "unknown", scope: "total" })).toBe(true);
    expect(lodgingAlreadyCoversConsumption({ state: "processing", status: "submitting", scope: "total" })).toBe(true);
    expect(lodgingAlreadyCoversConsumption({ state: "issued", scope: "lodging_only" })).toBe(false);
    expect(lodgingAlreadyCoversConsumption({ state: "cancelled", status: "cancelled", scope: "total" })).toBe(false);
    expect(lodgingAlreadyCoversConsumption({ state: "pending", status: "draft", scope: "total" })).toBe(false);
  });

  it("consumo que já saiu na nota de hospedagem não recebe nota de consumo de verdade; em teste a nota de teste continua liberada", () => {
    const covering = { state: "issued", status: "issued" as const, scope: "total" as const };
    expect(consumptionCoveredByLodging(covering, "production")).toBe(true);
    expect(consumptionCoveredByLodging(covering, null)).toBe(true);
    expect(consumptionCoveredByLodging(covering, "homologation")).toBe(false);
    expect(consumptionCoveredByLodging({ ...covering, scope: "lodging_only" }, "production")).toBe(false);
    // A rota ainda libera a conta (canIssue), mas o painel não oferece a emissão.
    expect(consumptionAccountActions(account(), true, true).issue).toBe(false);
    expect(consumptionAccountActions(account(), true, false).issue).toBe(true);
  });

  it("estados novos nunca liberam a emissão: aguardando pagamento, incluído na hospedagem, teste e estado desconhecido", () => {
    for (const state of ["awaiting_payment", "included_in_lodging", "test", "not_applicable", "estado_novo_qualquer"])
      expect(consumptionAccountActions(account({ state }), true).issue).toBe(false);
    for (const state of ["awaiting_payment", "included_in_lodging", "not_applicable", "estado_novo_qualquer"])
      expect(lodgingActions(lodging({ state }), true, false).issue).toBe(false);
    // Nem com o servidor dizendo que pode: em produção, estado que não é de emissão nunca libera o botão.
    for (const state of ["awaiting_payment", "included_in_lodging", "test", "estado_novo_qualquer"])
      expect(consumptionAccountActions(account({ state, serverActions: { issue: true } }), true).issue).toBe(false);
  });

  it("no ambiente de teste, consumo incluído na nota de hospedagem pode receber nota de TESTE só com a liberação explícita do servidor", () => {
    const included = (environment: string, serverActions: ConsumptionAccountPanel["serverActions"], extra: Record<string, unknown> = {}) =>
      account({ state: "included_in_lodging", preview: normalizeNotePreview(preview({ environment, ...extra })), serverActions });
    expect(testOnlyIssue(included("homologation", { issue: true }))).toBe(true);
    expect(consumptionAccountActions(included("homologation", { issue: true }), true).issue).toBe(true);
    // Falha fechada: sem liberação, em produção, sem permissão, com prévia bloqueada ou com nota em andamento, não emite.
    expect(consumptionAccountActions(included("homologation", null), true).issue).toBe(false);
    expect(consumptionAccountActions(included("homologation", { issue: false }), true).issue).toBe(false);
    expect(consumptionAccountActions(included("production", { issue: true }), true).issue).toBe(false);
    expect(consumptionAccountActions(included("homologation", { issue: true }), false).issue).toBe(false);
    expect(consumptionAccountActions(included("homologation", { issue: true }, { canIssue: false }), true).issue).toBe(false);
    expect(consumptionAccountActions({ ...included("homologation", { issue: true }), document: normalizeNoteDocument(document({ status: "unknown", environment: "homologation" })) }, true).issue).toBe(false);
    expect(testOnlyIssue(account({ state: "awaiting_payment", preview: normalizeNotePreview(preview({ environment: "homologation" })), serverActions: { issue: true } }))).toBe(false);
  });

  it("hospedagem: sem o valor calculado não há emissão, porque não haveria o que confirmar", () => {
    expect(lodgingActions(lodging({ amountCents: null }), true, false).issue).toBe(false);
    expect(lodgingActions(lodging({ amountCents: 0 }), true, false).issue).toBe(false);
  });

  it("XML da nota de hospedagem: usa o caminho da rota ou, sem ele, a rota de XML da nota emitida ou cancelada", () => {
    expect(lodgingXmlHref(lodging({ status: "issued", invoiceId: INVOICE }))).toBe(`/gestao/api/reservations/invoices/${INVOICE}/xml`);
    expect(lodgingXmlHref(lodging({ status: "cancelled", invoiceId: INVOICE }))).toBe(`/gestao/api/reservations/invoices/${INVOICE}/xml`);
    expect(lodgingXmlHref(lodging({ status: "issued", invoiceId: INVOICE, xmlHref: "/gestao/api/outro/xml" }))).toBe("/gestao/api/outro/xml");
    for (const status of ["draft", "rejected", "submitting", "unknown", null] as const) expect(lodgingXmlHref(lodging({ status, invoiceId: INVOICE }))).toBeNull();
    expect(lodgingXmlHref(lodging({ status: "issued", invoiceId: null }))).toBeNull();
  });

  it("conta que mudou depois da nota emitida ganha aviso mesmo com o estado 'emitida'", () => {
    const changed = account({ state: "issued", document: normalizeNoteDocument(document()), preview: normalizeNotePreview(preview({ canIssue: false, blocks: [
      { code: "ALREADY_ISSUED", message: "Esta conta já tem a nota de consumo nº 12 emitida." },
      { code: "ACCOUNT_CHANGED", message: "A conta mudou depois que a nota foi emitida. Confira se a nota precisa ser cancelada e emitida de novo." }] })) });
    expect(issuedAccountWarnings(changed).map(entry => entry.code)).toEqual(["ACCOUNT_CHANGED"]);
    expect(issuedAccountWarnings(account({ state: "issued", document: normalizeNoteDocument(document()) }))).toEqual([]);
    expect(issuedAccountWarnings(account())).toEqual([]);
  });

  it("explica por que a conta não recebe nota agora: aguardando pagamento, pendência com motivo, ou nota de hospedagem antiga", () => {
    expect(accountStateNotes(account({ state: "awaiting_payment" }))[0]).toMatch(/ainda não foi paga/);
    // Só histórico: a nota de hospedagem ANTIGA já levou o consumo.
    expect(accountStateNotes(account({ state: "included_in_lodging" }))[0]).toMatch(/^Incluído na hospedagem \(nota antiga\)/);
    const old = account({ state: "included_in_lodging", preview: normalizeNotePreview(preview({ canIssue: false, blocks: [
      { code: "INCLUDED_IN_LODGING", message: "Incluído na hospedagem (nota antiga): este consumo já saiu na nota de hospedagem nº 42." },
      { code: "ISSUANCE_DISABLED", message: "A emissão ainda não foi ligada." }] })) });
    expect(accountStateNotes(old)).toEqual(["Incluído na hospedagem (nota antiga): este consumo já saiu na nota de hospedagem nº 42."]);
    // Consumo ajustado à mão: PENDENTE, com o motivo (nunca "sai na nota de hospedagem") e o caminho para corrigir.
    expect(HAND_ADJUSTED_MESSAGE).toBe("O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens.");
    const adjusted = account({ state: "pending", routeMessage: HAND_ADJUSTED_MESSAGE, routeHref: "/gestao/reservas/QA01",
      preview: normalizeNotePreview(preview({ canIssue: false, blocks: [{ code: "LOCAL_ADJUSTMENT", message: `${HAND_ADJUSTED_MESSAGE} Os itens desta conta foram corrigidos na reserva.` }] })) });
    expect(accountStateNotes(adjusted)).toEqual([HAND_ADJUSTED_MESSAGE]);
    expect(blocksBeyondRoute(adjusted)).toEqual([]);
    expect(routeLink(adjusted)).toEqual({ href: "/gestao/reservas/QA01#consumos", label: "Corrigir na reserva" });
    // Nota de consumo desligada: o motivo e o link para Fiscal > Situação.
    const off = account({ state: "pending", routeMessage: "A nota de consumo está desligada", routeHref: "/gestao/fiscal/situacao" });
    expect(accountStateNotes(off)).toEqual(["A nota de consumo está desligada."]);
    expect(routeLink(off)).toEqual({ href: "/gestao/fiscal/situacao", label: "Ver em Fiscal > Situação" });
    // Consumo lançado à mão sem os produtos: o caminho é o lançamento à mão, na seção de consumo da reserva.
    const manual = account({ state: "pending", source: "manual", routeMessage: "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio.",
      routeHref: "/gestao/reservas/QA01" });
    expect(routeLink(manual)).toEqual({ href: "/gestao/reservas/QA01#consumos", label: "Ver o lançamento à mão na reserva" });
    // Aviso que não bloqueia (conta antiga): aparece junto, sem repetir o da prévia.
    const oldAccount = account({ state: "pending", routeWarning: "Conta antiga: confira antes de emitir",
      preview: normalizeNotePreview(preview({ warnings: ["Conta antiga: confira antes de emitir. Ela foi paga em 20/11/2026, antes de 28/11/2026, o dia em que a nota de consumo começou a valer."] })) });
    expect(accountStateNotes(oldAccount)).toEqual(["Conta antiga: confira antes de emitir. Ela foi paga em 20/11/2026, antes de 28/11/2026, o dia em que a nota de consumo começou a valer."]);
    expect(routeLink(account({ state: "pending" }))).toBeNull();
    expect(accountStateNotes(account())).toEqual([]);
    expect(accountStateNotes(account({ state: "issued", document: normalizeNoteDocument(document()) }))).toEqual([]);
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
      .toBe("Você vai emitir uma nota fiscal de verdade, sem identificação de quem recebe.");
    expect(plain(issueConfirmationSentence({ amountCents: 150000, target: recipientLabel(null) })))
      .toBe("Você vai emitir uma nota fiscal de verdade de R$ 1.500,00, sem identificação de quem recebe.");
    expect(issueConfirmationSentence({ amountCents: 150000, target: recipientLabel(null) })).not.toMatch(/tomador/i);
  });

  it("a frase da confirmação aceita quem recebe já pronto: nome com CPF ou CNPJ, ou 'sem identificação'", () => {
    expect(plain(issueConfirmationSentence({ amountCents: 150000, target: "Empresa Sintética Ltda (CNPJ 11.222.333/0001-81)" })))
      .toBe("Você vai emitir uma nota fiscal de verdade de R$ 1.500,00 para Empresa Sintética Ltda (CNPJ 11.222.333/0001-81).");
    expect(plain(issueConfirmationSentence({ amountCents: 8450, target: "sem identificação" })))
      .toBe("Você vai emitir uma nota fiscal de verdade de R$ 84,50, sem identificação.");
    expect(plain(issueConfirmationSentence({ amountCents: 8450, target: "sem identificação", test: true })))
      .toBe("Você vai emitir uma nota de teste de R$ 84,50, sem identificação. Ela não tem valor fiscal.");
  });

  it("detalhamento do cartão de consumo: itens, taxa de serviço e valor da nota, no mesmo formato da nota de hospedagem", () => {
    const read = normalizeNotePreview(preview())!;
    expect(consumptionAmountLines(read).map(line => ({ ...line, value: plain(line.value) }))).toEqual([
      { label: "Itens (1)", value: "R$ 30,00" }, { label: "Taxa de serviço (fora da nota)", value: "R$ 3,00" }, { label: "Valor da nota", value: "R$ 30,00", total: true }]);
    // Taxa de serviço somada à nota: os itens mais a taxa fecham o valor.
    const included = normalizeNotePreview(preview({ serviceFeeMode: "voutro", amountCents: 3300 }))!;
    expect(consumptionAmountLines(included).map(line => line.label)).toEqual(["Itens (1)", "Taxa de serviço (incluída na nota)", "Valor da nota"]);
    // Sem taxa de serviço não há linha de taxa.
    expect(consumptionAmountLines(normalizeNotePreview(preview({ serviceFeeCents: 0 }))!).map(line => line.label)).toEqual(["Itens (1)", "Valor da nota"]);
    // Com a nota já enviada vale o valor DELA; se a conta mudou depois, os itens de agora não são misturados com a nota.
    const note = normalizeNoteDocument(document({ amountCents: 2500, serviceFeeCents: 250 }))!;
    expect(consumptionAmountLines(read, note).map(line => ({ label: line.label, value: plain(line.value) }))).toEqual([
      { label: "Taxa de serviço (fora da nota)", value: "R$ 2,50" }, { label: "Valor da nota", value: "R$ 25,00" }]);
    expect(consumptionAmountLines(read, normalizeNoteDocument(document())!).map(line => line.label)).toEqual(["Itens (1)", "Taxa de serviço (fora da nota)", "Valor da nota"]);
    // Sem prévia nem nota não há o que detalhar; só com a nota, o valor dela.
    expect(consumptionAmountLines(null)).toEqual([]);
    expect(consumptionAmountLines(null, note).map(line => line.label)).toEqual(["Taxa de serviço (fora da nota)", "Valor da nota"]);
  });

  it("identificação da nota emitida: número, data e hora e protocolo, só o que houver", () => {
    expect(issuedNoteFacts({ prefix: "NFC-e", number: 12, issuedAt: "2026-11-20T18:00:00Z", protocol: "123456789012345" })).toEqual([
      { label: "Número", value: "NFC-e 12" }, { label: "Emitida em", value: "20/11/2026, 15:00" }, { label: "Protocolo", value: "123456789012345", code: true }]);
    expect(issuedNoteFacts({ prefix: "NFS-e", number: "321" })).toEqual([{ label: "Número", value: "NFS-e 321" }]);
    expect(issuedNoteFacts({ prefix: "NFS-e", number: "321", issuedAt: "2026-11-20T18:00:00Z" }).map(fact => fact.label)).toEqual(["Número", "Emitida em"]);
    expect(issuedNoteFacts({ prefix: "NFS-e", number: null, issuedAt: "data torta", protocol: null })).toEqual([]);
  });

  it("identifica quem recebe a nota de hospedagem só com documento e nome", () => {
    expect(recipientLabel({ document: CNPJ, name: "Empresa Sintética Ltda", email: "" })).toBe("Empresa Sintética Ltda (11.222.333/0001-81)");
    expect(recipientLabel({ document: "", name: "", email: "" })).toBe("sem identificação de quem recebe");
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
    // Nota de verdade emitida: verde, e a frase diz que ela vale.
    expect(feedbackForState("lodging", "issued")).toEqual({ tone: "success", message: "Nota de hospedagem emitida. Nota oficial, com validade fiscal." });
    expect(feedbackForState("consumption", "issued")).toEqual({ tone: "success", message: "Nota de consumo emitida. Nota oficial, com validade fiscal." });
    // Nota de teste: tom de aviso (nunca verde) e frase que não diz "emitida".
    expect(feedbackForState("consumption", "issued", { test: true })).toEqual({ tone: "pending", message: "Nota de teste registrada no ambiente de teste. Sem valor fiscal." });
    expect(feedbackForState("consumption", "cancelled", { test: true })).toEqual({ tone: "pending", message: "Nota de teste cancelada no ambiente de teste." });
    expect(feedbackForState("consumption", "processing")).toMatchObject({ tone: "pending" });
    expect(feedbackForState("consumption", "processing").message).toMatch(/Não envie de novo/);
    expect(feedbackForState("consumption", "rejected", { rejection: "CPF do consumidor inválido" }))
      .toEqual({ tone: "danger", message: "A nota foi recusada: CPF do consumidor inválido" });
    expect(feedbackForState("consumption", "cancelled").message).toBe("Nota de consumo cancelada.");
    expect(feedbackForState("lodging", null).tone).toBe("pending");
  });

  it("na nota de consumo, usa a frase da rota com o tom do estado e nunca esquece o aviso de teste", () => {
    expect(consumptionFeedback("issued", { serverMessage: "Nota de consumo nº 12 emitida." }))
      .toEqual({ tone: "success", message: "Nota de consumo nº 12 emitida. Nota oficial, com validade fiscal." });
    // A frase que já fala da validade não é repetida.
    expect(consumptionFeedback("issued", { serverMessage: "Nota de consumo nº 12 emitida. Nota oficial, com validade fiscal." }).message)
      .toBe("Nota de consumo nº 12 emitida. Nota oficial, com validade fiscal.");
    expect(consumptionFeedback("issued", { serverMessage: "Nota de consumo emitida." }).message).toBe("Nota de consumo emitida. Nota oficial, com validade fiscal.");
    // Frase de servidor que diz "emitida" nunca é repetida para nota de teste; a frase nova do servidor passa como veio.
    expect(consumptionFeedback("issued", { serverMessage: "Nota de consumo nº 12 emitida.", test: true }))
      .toEqual({ tone: "pending", message: "Nota de teste registrada no ambiente de teste. Sem valor fiscal." });
    expect(consumptionFeedback("issued", { serverMessage: "Nota de teste nº 12 registrada no ambiente de teste. Sem valor fiscal.", test: true }))
      .toEqual({ tone: "pending", message: "Nota de teste nº 12 registrada no ambiente de teste. Sem valor fiscal." });
    expect(consumptionFeedback("processing", { serverMessage: "A SEFAZ ainda não confirmou a nota." })).toEqual({ tone: "pending", message: "A SEFAZ ainda não confirmou a nota." });
    expect(consumptionFeedback("rejected", { serverMessage: "A SEFAZ recusou a nota: CPF inválido." }).tone).toBe("danger");
    expect(consumptionFeedback("issued", { serverMessage: "   " }).message).toBe("Nota de consumo emitida. Nota oficial, com validade fiscal.");
    // Nota de teste nunca é chamada de oficial.
    for (const message of [feedbackForState("consumption", "issued", { test: true }).message,
      consumptionFeedback("issued", { serverMessage: "Nota de consumo nº 12 emitida.", test: true }).message])
      expect(message).not.toMatch(/oficial|validade fiscal/i);
    expect(consumptionFeedback("cancelled").message).toBe("Nota de consumo cancelada.");
  });

  it("aviso sobre OUTRA ação numa nota emitida fica como veio: 'oficial' só acompanha a frase que anuncia a emissão", () => {
    // Frases que o servidor manda de verdade (nfce-errors.ts e nfce-issuance.server.ts) e que também terminam em "emitida".
    const cancelRefused = "A SEFAZ não aceitou o cancelamento. Motivo: Rejeição: prazo de cancelamento superior ao previsto na legislação (código 501). A nota continua emitida.";
    const real = [NFCE_ERROR_MESSAGES.CANCEL_REJECTED, cancelRefused, NFCE_ERROR_MESSAGES.ALREADY_ISSUED, "Esta conta já tem a nota de consumo nº 12 emitida.",
      NFCE_ERROR_MESSAGES.CANCEL_UNCERTAIN, NFCE_ERROR_MESSAGES.NOT_ISSUED, NFCE_ERROR_MESSAGES.ISSUE_BLOCKED];
    expect(NFCE_ERROR_MESSAGES.CANCEL_REJECTED).toMatch(/emitida\.$/);
    expect(NFCE_ERROR_MESSAGES.ALREADY_ISSUED).toMatch(/emitida\.$/);
    for (const serverMessage of real) {
      // Mesmo sem saber que o pedido foi recusado, a frase não ganha o aviso de nota oficial.
      expect(consumptionFeedback("issued", { serverMessage }).message).toBe(serverMessage);
      // Sabendo que foi recusado: a frase da recusa, e nunca em verde.
      expect(consumptionFeedback("issued", { serverMessage, refused: true })).toEqual({ tone: "danger", message: serverMessage });
    }
    // Pedido recusado nunca ganha "oficial", nem que a frase fosse a de emissão.
    expect(consumptionFeedback("issued", { serverMessage: "Nota de consumo nº 12 emitida.", refused: true }).message).toBe("Nota de consumo nº 12 emitida.");
    // Recusa numa nota que não está emitida mantém o tom do estado.
    expect(consumptionFeedback("processing", { serverMessage: NFCE_ERROR_MESSAGES.NFCE_UNCERTAIN, refused: true }).tone).toBe("pending");
    expect(consumptionFeedback("rejected", { serverMessage: "A SEFAZ recusou a nota: CPF inválido.", refused: true }).tone).toBe("danger");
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

describe("estados novos vindos da rota", () => {
  const withAccount = (entry: Record<string, unknown>, consumption: Record<string, unknown> = {}) =>
    normalizeReservationNotesPanel(response({ consumption: { environment: "production", accounts: [{ accountId: ACCOUNT, label: "Suíte 03", preview: preview(), ...entry }], ...consumption } }))!;

  it("mantém os estados do contrato novo e um estado que a tela ainda não conhece, sem transformar em 'indisponível'", () => {
    expect(withAccount({ state: "awaiting_payment" }, { state: "awaiting_payment" }).consumption).toMatchObject({ state: "awaiting_payment" });
    expect(withAccount({ state: "included_in_lodging" }, { state: "included_in_lodging" }).consumption.accounts[0].state).toBe("included_in_lodging");
    expect(normalizeReservationNotesPanel(response({ lodging: { state: "estado_novo_qualquer" } }))!.lodging.state).toBe("estado_novo_qualquer");
  });

  it("nota emitida no ambiente de teste nunca aparece como emitida, nem na conta nem no cartão", () => {
    const data = withAccount({ state: "issued", document: document({ environment: "homologation" }) }, { environment: "homologation", state: "issued" });
    expect(data.consumption.accounts[0].state).toBe("test");
    expect(data.consumption.state).toBe("test");
    const real = withAccount({ state: "issued", document: document() }, { state: "issued" });
    expect(real.consumption.accounts[0].state).toBe("issued");
    expect(real.consumption.state).toBe("issued");
    // Uma conta de verdade emitida e outra só de teste: o cartão segue "emitida" pela nota de verdade.
    expect(panelConsumptionState(["test", "issued"])).toBe("issued");
    expect(panelConsumptionState(["test"])).toBe("test");
    expect(panelConsumptionState(["test", "pending"])).toBe("pending");
    expect(panelConsumptionState(["awaiting_payment", "issued"])).toBe("awaiting_payment");
    expect(panelConsumptionState([])).toBe("not_applicable");
  });

  it("sem a identificação do conteúdo da conta (itemsHash) a prévia não libera a emissão", () => {
    expect(normalizeNotePreview(preview())!.canIssue).toBe(true);
    expect(normalizeNotePreview(preview({ itemsHash: undefined }))!.canIssue).toBe(false);
    expect(normalizeNotePreview(preview({ itemsHash: "curto" }))!.canIssue).toBe(false);
  });
});

describe("valor que mudou depois da confirmação", () => {
  it("reconhece a recusa AMOUNT_CHANGED e leva o valor novo", () => {
    const refused = classifyFiscalResponse(409, { ok: false, code: "AMOUNT_CHANGED", message: "O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo.", amountCents: 108000 }, "falhou");
    expect(amountChangeFromResult(refused)).toEqual({ amountCents: 108000, message: "O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo." });
    expect(amountChangeFromResult(classifyFiscalResponse(409, { ok: false, code: "ACCOUNT_CHANGED", message: "A conta mudou." }, "falhou"))).toEqual({ amountCents: null, message: "A conta mudou." });
  });

  it("outras recusas, sucesso e falta de resposta não são 'valor mudou'", () => {
    expect(amountChangeFromResult(classifyFiscalResponse(409, { error: "Esta nota foi atualizada." }, "falhou"))).toBeNull();
    expect(amountChangeFromResult(classifyFiscalResponse(200, { ok: true }, "falhou"))).toBeNull();
    expect(amountChangeFromResult(classifyFiscalResponse(502, null, "falhou"))).toBeNull();
    // Recusa que veio com uma nota junto tem situação própria (recusada, sem confirmação): não reabre a confirmação.
    expect(amountChangeFromResult(classifyFiscalResponse(409, { ok: false, code: "ACCOUNT_CHANGED", message: "x", document: document({ status: "rejected" }) }, "falhou"))).toBeNull();
  });

  it("escreve a frase com o valor novo", () => {
    expect(plain(amountChangedMessage(108000))).toBe("O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo.");
    expect(amountChangedMessage(null)).toBe("O valor da nota mudou. Confira e confirme de novo.");
  });
});

describe("retorno de uma ação na nota de consumo", () => {
  const panel = (entry: Record<string, unknown>, environment = "production") =>
    normalizeReservationNotesPanel(response({ consumption: { environment, accounts: [{ accountId: ACCOUNT, label: "Suíte 03", preview: preview(), ...entry }] } }))!;

  it("nota de teste emitida nunca é anunciada só como 'emitida'", () => {
    const fresh = panel({ state: "issued", document: document({ environment: "homologation" }) }, "homologation");
    const feedback = accountActionFeedback(ACCOUNT, fresh, classifyFiscalResponse(200, { ok: true, outcome: "issued" }, "falhou"));
    // Tom de aviso, nunca verde; e a palavra "emitida" não aparece.
    expect(feedback.tone).toBe("pending");
    expect(feedback.message).toMatch(/teste/i);
    expect(feedback.message).toMatch(/Sem valor fiscal/);
    expect(feedback.message).not.toMatch(/emitida/i);
    // Mesmo que o servidor mande a frase antiga, a tela não a repete.
    const old = accountActionFeedback(ACCOUNT, fresh, classifyFiscalResponse(200, { ok: true, outcome: "issued", message: "Nota de consumo nº 7 emitida." }, "falhou"));
    expect(old).toEqual({ tone: "pending", message: "Nota de teste registrada no ambiente de teste. Sem valor fiscal." });
  });

  it("ENCAIXE COM A ROTA: em teste a conta continua com o estado real e o retorno fala da nota de teste", () => {
    // É o que a rota devolve depois de emitir em teste: a conta segue 'incluído na hospedagem' e a nota de teste vem em document.
    const fresh = panel({ state: "included_in_lodging", hasTestNote: true, document: document({ environment: "homologation" }) }, "homologation");
    expect(fresh.consumption.accounts[0].state).toBe("included_in_lodging");
    expect(fresh.consumption.accounts[0].document?.state).toBe("test");
    const issued = accountActionFeedback(ACCOUNT, fresh, classifyFiscalResponse(200, { ok: true, outcome: "issued" }, "falhou"));
    expect(issued.tone).toBe("pending");
    expect(issued.message).toMatch(/teste/i);
    expect(issued.message).toMatch(/Sem valor fiscal/);
    expect(issued.message).not.toMatch(/emitida/i);
    expect(issued.message).not.toMatch(/Confira a situação/);
    // Nota de teste cancelada: o retorno diz 'cancelada', não 'pedido concluído'.
    const cancelled = panel({ state: "included_in_lodging", document: document({ environment: "homologation", status: "cancelled" }) }, "homologation");
    expect(accountActionFeedback(ACCOUNT, cancelled, classifyFiscalResponse(200, { ok: true }, "falhou")).message).toMatch(/cancelada/);
    // Em produção nada muda: vale o estado da conta.
    const real = panel({ state: "issued", document: document({ environment: "production" }) });
    expect(real.consumption.accounts[0].document?.state).toBe("issued");
    expect(accountActionFeedback(ACCOUNT, real, classifyFiscalResponse(200, { ok: true, outcome: "issued" }, "falhou")))
      .toEqual({ tone: "success", message: "Nota de consumo emitida. Nota oficial, com validade fiscal." });
    expect(accountActionFeedback(ACCOUNT, real, classifyFiscalResponse(200, { ok: true, outcome: "issued", message: "Nota de consumo nº 12 emitida." }, "falhou")))
      .toEqual({ tone: "success", message: "Nota de consumo nº 12 emitida. Nota oficial, com validade fiscal." });
  });

  it("REPRODUZ O ACHADO: cancelamento que a SEFAZ não aceitou não aparece em verde nem como 'Nota oficial'", () => {
    // Depois da recusa a nota continua emitida: é o que o painel relê e o que a rota manda junto com o erro (409).
    const fresh = panel({ state: "issued", document: document({ environment: "production" }) });
    const refusals: [string, string][] = [
      ["CANCEL_REJECTED", NFCE_ERROR_MESSAGES.CANCEL_REJECTED],
      ["CANCEL_REJECTED", "A SEFAZ não aceitou o cancelamento. Motivo: Rejeição: prazo de cancelamento superior ao previsto na legislação (código 501). A nota continua emitida."],
      ["CANCEL_UNCERTAIN", NFCE_ERROR_MESSAGES.CANCEL_UNCERTAIN],
      ["ALREADY_ISSUED", NFCE_ERROR_MESSAGES.ALREADY_ISSUED],
    ];
    for (const [code, message] of refusals) {
      const feedback = accountActionFeedback(ACCOUNT, fresh, classifyFiscalResponse(409, { ok: false, code, message, document: document({ environment: "production" }) }, "falhou"));
      expect(feedback).toEqual({ tone: "danger", message });
      expect(feedback.message).not.toMatch(/oficial|validade fiscal/i);
    }
    // A consulta que confirma a nota emitida continua anunciando que ela vale.
    expect(accountActionFeedback(ACCOUNT, fresh, classifyFiscalResponse(200, { ok: true, outcome: "issued", document: document(), message: "Nota de consumo nº 12 emitida." }, "falhou")))
      .toEqual({ tone: "success", message: "Nota de consumo nº 12 emitida. Nota oficial, com validade fiscal." });
  });

  it("recusa sem nota junto vale a frase da rota; sem reler, avisa que não foi possível conferir", () => {
    const refused = classifyFiscalResponse(409, { ok: false, code: "ISSUE_BLOCKED", message: "Esta conta ainda não pode ter nota emitida." }, "falhou");
    expect(accountActionFeedback(ACCOUNT, panel({ state: "pending" }), refused)).toEqual({ tone: "danger", message: "Esta conta ainda não pode ter nota emitida." });
    expect(accountActionFeedback(ACCOUNT, null, classifyFiscalResponse(200, { ok: true }, "falhou")).message).toMatch(/não foi possível reler/);
  });
});

describe("o que o cartão da conta explica quando o servidor manda a frase", () => {
  const entry = (extra: Record<string, unknown>) =>
    normalizeReservationNotesPanel(response({ consumption: { accounts: [{ accountId: ACCOUNT, label: "Suíte 03", preview: preview(), ...extra }] } }))!.consumption.accounts[0];

  it("conta paga ainda não lançada na reserva: 'não se aplica' com a frase que diz o que fazer, nunca 'não tem consumo'", () => {
    const uncharged = entry({ state: "not_applicable", routeMessage: "Conta paga no aplicativo ainda não lançada na reserva. Lance o consumo na reserva para ele entrar nas notas." });
    expect(uncharged.state).toBe("not_applicable");
    expect(accountStateNotes(uncharged)).toEqual(["Conta paga no aplicativo ainda não lançada na reserva. Lance o consumo na reserva para ele entrar nas notas."]);
    expect(accountStateNotes(entry({ state: "not_applicable" }))).toEqual(["Esta conta não tem consumo para nota."]);
  });

  it("consumo pendente com motivo (ex.: nota de consumo em teste): a frase aparece no cartão", () => {
    const message = "A nota de consumo está em teste.";
    expect(accountStateNotes(entry({ state: "pending", routeMessage: message }))).toEqual([message]);
    // pendente comum (nota de consumo valendo): nenhuma frase a mais
    expect(accountStateNotes(entry({ state: "pending" }))).toEqual([]);
  });

  it("conta antiga (paga antes do início da nota de consumo): pendente com o aviso de conferir, nunca 'sai na nota de hospedagem'", () => {
    const old = entry({ state: "pending", routeWarning: "Conta antiga: confira antes de emitir" });
    expect(accountStateNotes(old)).toEqual(["Conta antiga: confira antes de emitir."]);
    // Só o consumo de nota de hospedagem ANTIGA fica "incluído", com a frase que diz que é nota antiga.
    const included = entry({ state: "included_in_lodging", routeMessage: "Incluído na hospedagem (nota antiga)" });
    expect(accountStateNotes(included)).toEqual(["Incluído na hospedagem (nota antiga)."]);
  });

  it("cortesia: lê os itens da prévia e monta a frase; item ilegível é ignorado", () => {
    const withCourtesy = normalizeNotePreview(preview({ courtesyItems: [{ description: "Água sintética", quantity: 1 }, { description: "", quantity: 2 }, { quantity: 1 }, null] }))!;
    expect(withCourtesy.courtesyItems).toEqual([{ description: "Água sintética", quantity: 1 }]);
    expect(courtesyLines(withCourtesy)).toEqual(["Cortesia (fora da nota): 1 x Água sintética"]);
    expect(courtesyLines(normalizeNotePreview(preview()))).toEqual([]);
    expect(courtesyLines(null)).toEqual([]);
  });

  it("lê do servidor se a nota de hospedagem leva consumo dentro e o XML do cancelamento da nota de consumo", () => {
    const data = normalizeReservationNotesPanel(response({ lodging: { state: "pending", scope: "lodging_only", includesConsumption: true },
      consumption: { accounts: [{ accountId: ACCOUNT, preview: preview(), cancellationXmlHref: "/gestao/api/fiscal/nfce/x/xml?tipo=cancelamento" },
        { accountId: "44444444-4444-4444-8444-444444444444", preview: null, cancellationXmlHref: "https://fora.example/x" }] } }))!;
    expect(data.lodging.includesConsumption).toBe(true);
    expect(data.consumption.accounts[0].cancellationXmlHref).toBe("/gestao/api/fiscal/nfce/x/xml?tipo=cancelamento");
    // endereço de fora nunca é aceito
    expect(data.consumption.accounts[1].cancellationXmlHref).toBeNull();
  });
});
