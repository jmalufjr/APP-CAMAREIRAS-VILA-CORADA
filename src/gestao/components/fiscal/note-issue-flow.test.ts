import { describe, expect, it } from "vitest";
import {
  classifyFiscalResponse, normalizeReservationNotesPanel, type FiscalPostResult, type ReservationNotesPanelData,
} from "@/gestao/components/reservations/reservation-notes-model";
import {
  afterIssue, consumerKey, consumerPayload, consumptionIssuePlan, consumptionRequestId, issuableAccounts, issueConsumptionNote, issueLodgingNote, lodgingIssuePlan,
  settleConsumptionRequest, withCnpjRejectionHint,
  type IssueTransport,
} from "./note-issue-flow";

// Valores fictícios: ids sintéticos, CNPJ de exemplo com dígitos válidos.
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER_ACCOUNT = "44444444-4444-4444-8444-444444444444";
const DOCUMENT = "22222222-2222-4222-8222-222222222222";
const INVOICE = "33333333-3333-4333-8333-333333333333";
const HASH = "a".repeat(64);
const NO_RECIPIENT = { document: "", name: "", email: "" };

const preview = (extra: Record<string, unknown> = {}) => ({ accountId: ACCOUNT, environment: "production", suiteLabel: "Suíte 03", accountVersion: 4, itemsHash: HASH,
  items: [{ lineNumber: 1, description: "Suco sintético", quantity: 2, unitPriceCents: 1500, totalCents: 3000, blocks: [] }],
  productsCents: 3000, serviceFeeCents: 300, serviceFeeMode: "excluded", amountCents: 3000, paidCents: 3300, payment: { label: "Pix" }, blocks: [], canIssue: true, ...extra });
const nfce = (extra: Record<string, unknown> = {}) => ({ id: DOCUMENT, environment: "production", series: 1, number: 12, accessKey: "2".repeat(44), status: "issued",
  amountCents: 3000, serviceFeeCents: 300, serviceFeeMode: "excluded", consumerIdentified: false, ...extra });
const panel = (lodging: Record<string, unknown> = {}, consumption: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): ReservationNotesPanelData =>
  normalizeReservationNotesPanel({ ok: true, canIssue: true,
    lodging: { available: true, state: "pending", invoice: null, amountCents: 100000, consumptionOutsideCents: 0, recipient: null, blocks: [], ...lodging },
    consumption: { available: true, environment: "production", issuanceReady: true, state: "pending",
      accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "pending", preview: preview(), document: null, actions: { issue: true, query: false, cancel: false, download: false } }],
      ...consumption },
    ...extra })!;
const draft = (amountCents: number, revision = 1) => ({ state: "pending", amountCents,
  invoice: { id: INVOICE, status: "draft", revision, number: null, amountCents, scope: "lodging_only" } });
const issuedLodging = (amountCents: number) => ({ state: "issued", amountCents,
  invoice: { id: INVOICE, status: "issued", revision: 3, number: "321", amountCents, scope: "lodging_only" } });

type Call = { path: string; payload: Record<string, unknown> };
/** Rede de mentira: responde a cada pedido com o que o teste definiu e guarda o que foi pedido. */
function fakeTransport(script: { loads: (ReservationNotesPanelData | null)[]; posts: FiscalPostResult[] }) {
  const calls: Call[] = [];
  let loads = 0;
  const transport: IssueTransport = {
    load: async () => {
      const next = script.loads[Math.min(loads, script.loads.length - 1)];
      loads += 1;
      if (!next) throw new Error("LOAD_FAILED");
      return next;
    },
    post: async (path, payload) => {
      calls.push({ path, payload: payload as Record<string, unknown> });
      return script.posts[calls.length - 1] ?? { ok: false, answered: false, message: "sem roteiro", body: null };
    },
  };
  return { transport, calls, loadCount: () => loads };
}
const ok = (body: Record<string, unknown> = {}) => classifyFiscalResponse(200, { ok: true, ...body }, "falhou");
const refused = (body: Record<string, unknown>, status = 409) => classifyFiscalResponse(status, body, "falhou");
const noAnswer: FiscalPostResult = { ok: false, answered: false, message: "Não foi possível confirmar com o servidor.", body: null };

describe("emissão da nota de hospedagem: só sai o valor que a pessoa confirmou", () => {
  const input = { reference: "R1", recipient: NO_RECIPIENT, seenAmountCents: 100000, revision: 0 };

  it("REPRODUZ O ACHADO: a confirmação mostrou R$ 1.000, o servidor preparou R$ 1.080 — nada é enviado e a confirmação reabre com o valor novo", async () => {
    // Entre abrir a confirmação e confirmar, entrou um consumo manual de R$ 80: o rascunho sai com o valor de agora.
    const net = fakeTransport({ loads: [panel(draft(108000))], posts: [ok()] });
    const result = await issueLodgingNote(net.transport, input);
    expect(result.kind).toBe("changed");
    if (result.kind !== "changed") return;
    expect(result.amountCents).toBe(108000);
    expect(result.message.replace(/\s/g, " ")).toBe("O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo.");
    // Só o "prepare" foi pedido: nenhuma autorização saiu com o valor que ninguém viu.
    expect(net.calls.map(call => call.payload.action)).toEqual(["prepare"]);
  });

  it("manda o valor confirmado nos dois pedidos e autoriza com a revisão do rascunho que acabou de reler", async () => {
    const net = fakeTransport({ loads: [panel(draft(100000, 7)), panel(issuedLodging(100000))], posts: [ok(), ok()] });
    const result = await issueLodgingNote(net.transport, input);
    expect(result).toMatchObject({ kind: "done", issued: true, feedback: { tone: "success", message: "Nota de hospedagem emitida. Nota oficial, com validade fiscal." } });
    expect(net.calls).toEqual([
      { path: "/api/fiscal/issuance", payload: { action: "prepare", reference: "R1", revision: 0, recipient: NO_RECIPIENT, expectedAmountCents: 100000 } },
      { path: "/api/fiscal/issuance", payload: { action: "authorize", reference: "R1", revision: 7, authorized: true, notIssuedElsewhere: true, expectedAmountCents: 100000 } },
    ]);
  });

  it("manda a data de competência escolhida na preparação", async () => {
    const net = fakeTransport({ loads: [panel(draft(100000, 7)), panel(issuedLodging(100000))], posts: [ok(), ok()] });
    await issueLodgingNote(net.transport, { ...input, competence: "2026-11-20" });
    expect(net.calls[0].payload).toMatchObject({ action: "prepare", competence: "2026-11-20" });
    expect(net.calls[1].payload).not.toHaveProperty("competence");
  });

  it("recusa do servidor com AMOUNT_CHANGED reabre a confirmação com o valor que ele informou", async () => {
    const message = "O valor da nota mudou para R$ 1.200,00. Confira e confirme de novo.";
    const net = fakeTransport({ loads: [panel(draft(100000)), panel(draft(120000, 2))],
      posts: [ok(), refused({ ok: false, code: "AMOUNT_CHANGED", message, amountCents: 120000 })] });
    const result = await issueLodgingNote(net.transport, input);
    expect(result).toMatchObject({ kind: "changed", amountCents: 120000, message });
    const atPrepare = fakeTransport({ loads: [panel({ amountCents: 120000 })], posts: [refused({ ok: false, code: "AMOUNT_CHANGED", message, amountCents: 120000 })] });
    expect(await issueLodgingNote(atPrepare.transport, input)).toMatchObject({ kind: "changed", amountCents: 120000 });
    expect(atPrepare.calls).toHaveLength(1);
  });

  it("valor gravado no rascunho diferente do confirmado também para a emissão", async () => {
    // A leitura diz R$ 1.000 "de agora", mas o rascunho ficou gravado com R$ 1.080.
    const stale = panel({ state: "pending", amountCents: 100000, invoice: { id: INVOICE, status: "draft", revision: 1, number: null, amountCents: 108000, scope: "lodging_only" } });
    const net = fakeTransport({ loads: [stale], posts: [ok()] });
    expect(await issueLodgingNote(net.transport, input)).toMatchObject({ kind: "changed", amountCents: 108000 });
    expect(net.calls).toHaveLength(1);
  });

  it("falha fechado: sem conseguir conferir o valor depois de preparar, não autoriza", async () => {
    const net = fakeTransport({ loads: [null], posts: [ok()] });
    const result = await issueLodgingNote(net.transport, input);
    expect(result).toMatchObject({ kind: "failed", certain: true });
    expect(net.calls.map(call => call.payload.action)).toEqual(["prepare"]);
    // A nota mudou de situação nesse meio tempo (outra pessoa enviou): também não autoriza.
    const moved = fakeTransport({ loads: [panel(issuedLodging(100000))], posts: [ok()] });
    expect(await issueLodgingNote(moved.transport, input)).toMatchObject({ kind: "failed", certain: true });
    expect(moved.calls).toHaveLength(1);
  });

  it("preparação recusada não envia nada e devolve a frase da rota", async () => {
    const net = fakeTransport({ loads: [panel()], posts: [refused({ error: "Esta nota foi atualizada. Recarregue a página antes de continuar." })] });
    const result = await issueLodgingNote(net.transport, input);
    expect(result).toMatchObject({ kind: "failed", certain: true, message: "Esta nota foi atualizada. Recarregue a página antes de continuar." });
    expect(net.calls).toHaveLength(1);
  });

  it("autorização sem resposta é resultado incerto: pede para conferir antes de tentar de novo", async () => {
    const net = fakeTransport({ loads: [panel(draft(100000)), panel({ state: "processing", amountCents: 100000,
      invoice: { id: INVOICE, status: "unknown", revision: 2, number: null, amountCents: 100000, scope: "lodging_only" } })], posts: [ok(), noAnswer] });
    const result = await issueLodgingNote(net.transport, input);
    expect(result).toMatchObject({ kind: "failed", certain: false });
    expect(result.data?.lodging.state).toBe("processing");
  });

  it("autorização recusada com resposta legível é certa: a nota não saiu", async () => {
    const net = fakeTransport({ loads: [panel(draft(100000))], posts: [ok(), refused({ error: "A emissão só é permitida depois da data e do horário do check-out." })] });
    expect(await issueLodgingNote(net.transport, input)).toMatchObject({ kind: "failed", certain: true, message: "A emissão só é permitida depois da data e do horário do check-out." });
  });
});

describe("emissão da nota de consumo: o pedido leva o que a pessoa viu", () => {
  const input = { reference: "R1", accountId: ACCOUNT, consumerCpf: null, requestId: "55555555-5555-4555-8555-555555555555",
    seen: { amountCents: 3000, itemsHash: HASH, accountVersion: 4 } };
  const issuedAccount = { accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "issued", preview: preview({ canIssue: false }), document: nfce() }] };

  it("envia o valor e a identificação do conteúdo da prévia, e o CPF só quando informado", async () => {
    const net = fakeTransport({ loads: [panel({}, issuedAccount)], posts: [ok({ outcome: "issued", document: nfce(), message: "Nota de consumo emitida." })] });
    const result = await issueConsumptionNote(net.transport, input);
    expect(result).toMatchObject({ kind: "done", issued: true, answered: true, feedback: { tone: "success", message: "Nota de consumo emitida. Nota oficial, com validade fiscal." } });
    expect(net.calls).toEqual([{ path: "/api/fiscal/nfce/issue", payload: { accountId: ACCOUNT, requestId: input.requestId, accountVersion: 4, itemsHash: HASH,
      expectedAmountCents: 3000, expectedItemsHash: HASH } }]);
    const withCpf = fakeTransport({ loads: [panel({}, issuedAccount)], posts: [ok({ document: nfce() })] });
    await issueConsumptionNote(withCpf.transport, { ...input, consumerCpf: "52998224725" });
    expect(withCpf.calls[0].payload.consumerCpf).toBe("52998224725");
  });

  it("quem recebe a nota: CPF ou CNPJ em consumerDocument, o nome em consumerName, e o CPF também no campo antigo", async () => {
    const send = async (extra: Record<string, unknown>) => {
      const net = fakeTransport({ loads: [panel({}, issuedAccount)], posts: [ok({ document: nfce() })] });
      await issueConsumptionNote(net.transport, { ...input, consumerCpf: undefined, ...extra });
      const { consumerDocument, consumerName, consumerCpf } = net.calls[0].payload;
      return { consumerDocument, consumerName, consumerCpf };
    };
    // CPF: vai nos dois campos, para a rota que só conhece consumerCpf continuar identificando a nota.
    expect(await send({ consumerDocument: "52998224725" })).toEqual({ consumerDocument: "52998224725", consumerCpf: "52998224725", consumerName: undefined });
    expect(await send({ consumerDocument: "52998224725", consumerName: " Hóspede   Sintético " }))
      .toEqual({ consumerDocument: "52998224725", consumerCpf: "52998224725", consumerName: "Hóspede Sintético" });
    // CNPJ: só em consumerDocument (não é CPF).
    expect(await send({ consumerDocument: "11222333000181", consumerName: "Empresa Sintética Ltda" }))
      .toEqual({ consumerDocument: "11222333000181", consumerCpf: undefined, consumerName: "Empresa Sintética Ltda" });
    // Sem documento a nota sai sem identificação: nome sozinho não é enviado.
    expect(await send({ consumerDocument: null, consumerName: "Hóspede Sintético" })).toEqual({ consumerDocument: undefined, consumerCpf: undefined, consumerName: undefined });
    expect(consumerPayload("529.982.247-25")).toEqual({ consumerDocument: "52998224725", consumerCpf: "52998224725" });
    expect(consumerPayload("123", "Hóspede Sintético")).toEqual({});
    expect(consumerPayload("11222333000181", "N".repeat(80)).consumerName).toHaveLength(60);
  });

  it("d) conta paga sem forma de pagamento: o pedido leva a forma escolhida; consumo lançado à mão vai marcado como tal; nunca produtos digitados", async () => {
    const net = fakeTransport({ loads: [panel({}, issuedAccount)], posts: [ok({ document: nfce() })] });
    await issueConsumptionNote(net.transport, { ...input, paymentMethod: "dinheiro" });
    expect(net.calls[0].payload).toMatchObject({ paymentMethod: "dinheiro" });
    expect(net.calls[0].payload).not.toHaveProperty("source");
    const manual = fakeTransport({ loads: [panel({}, issuedAccount)], posts: [ok({ document: nfce() })] });
    await issueConsumptionNote(manual.transport, { ...input, paymentMethod: "pix", source: "manual" });
    expect(manual.calls[0].payload).toMatchObject({ paymentMethod: "pix", source: "manual" });
    expect(manual.calls[0].payload).not.toHaveProperty("manualItems");
    // A confirmação recebe as formas a escolher só quando a prévia pede.
    const choosing = panel({}, { accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "pending", document: null,
      preview: preview({ payment: { label: "Forma de pagamento não registrada" }, paymentChoice: { required: true, chosen: null, options: [{ method: "pix", label: "PIX" }, { method: "dinheiro", label: "Dinheiro" }] } }) }] });
    expect(consumptionIssuePlan(choosing)).toMatchObject({ ready: true, paymentOptions: [{ method: "pix", label: "PIX" }, { method: "dinheiro", label: "Dinheiro" }] });
    expect(consumptionIssuePlan(panel({}, { accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "pending", document: null, preview: preview() }] })))
      .toMatchObject({ ready: true, paymentOptions: [] });
  });

  it("conta que mudou depois da conferência: nada é enviado e a confirmação reabre com o valor novo", async () => {
    const changedPreview = { accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "pending", preview: preview({ amountCents: 4500, productsCents: 4500, itemsHash: "b".repeat(64) }), document: null }] };
    const net = fakeTransport({ loads: [panel({}, changedPreview)],
      posts: [refused({ ok: false, code: "ACCOUNT_CHANGED", message: "A conta mudou depois da conferência. Nada foi enviado; confira de novo antes de emitir." })] });
    const result = await issueConsumptionNote(net.transport, input);
    expect(result.kind).toBe("changed");
    if (result.kind !== "changed") return;
    expect(result.amountCents).toBe(4500);
    expect(result.message.replace(/\s/g, " ")).toBe("O valor da nota mudou para R$ 45,00. Confira e confirme de novo.");
    expect(result.answered).toBe(true);
    // O servidor informou o valor novo (AMOUNT_CHANGED): vale o dele.
    const byAmount = fakeTransport({ loads: [panel({}, changedPreview)], posts: [refused({ ok: false, code: "AMOUNT_CHANGED", message: "O valor da nota mudou.", amountCents: 4600 })] });
    expect(await issueConsumptionNote(byAmount.transport, input)).toMatchObject({ kind: "changed", amountCents: 4600 });
    // Mesmo valor, conteúdo diferente: vale a frase da rota.
    const sameAmount = fakeTransport({ loads: [panel()], posts: [refused({ ok: false, code: "ACCOUNT_CHANGED", message: "A conta mudou depois da conferência." })] });
    expect(await issueConsumptionNote(sameAmount.transport, input)).toMatchObject({ kind: "changed", message: "A conta mudou depois da conferência." });
  });

  it("nota recusada pela SEFAZ é um resultado (com a nota junto), não uma falha de envio", async () => {
    const rejected = nfce({ status: "rejected", rejectionCode: "999", rejectionMessage: "CPF do consumidor inválido" });
    const net = fakeTransport({ loads: [panel({}, { accounts: [{ accountId: ACCOUNT, state: "rejected", preview: preview(), document: rejected }] })],
      posts: [refused({ ok: false, code: "NFCE_REJECTED", message: "A SEFAZ recusou a nota.", outcome: "rejected", document: rejected })] });
    expect(await issueConsumptionNote(net.transport, input)).toMatchObject({ kind: "done", issued: false, answered: true, feedback: { tone: "danger" } });
  });

  it("O CASO DO CNPJ RECUSADO: a frase da recusa ganha o caminho (emitir com CPF ou sem identificação), só quando a nota levava CNPJ e ficou recusada", async () => {
    const CNPJ = "11222333000181";
    const rejected = nfce({ status: "rejected", rejectionCode: "999", rejectionMessage: "Rejeição sintética do destinatário", consumerIdentified: true });
    const script = () => fakeTransport({ loads: [panel({}, { accounts: [{ accountId: ACCOUNT, state: "rejected", preview: preview(), document: rejected }] })],
      posts: [refused({ ok: false, code: "NFCE_REJECTED", message: "A SEFAZ recusou a nota: Rejeição sintética do destinatário", outcome: "rejected", document: rejected })] });
    const result = await issueConsumptionNote(script().transport, { ...input, consumerDocument: CNPJ });
    const hinted = withCnpjRejectionHint(result, ACCOUNT, CNPJ);
    expect(hinted).toMatchObject({ kind: "done", issued: false, answered: true, feedback: { tone: "danger" } });
    if (hinted.kind !== "done" || result.kind !== "done") throw new Error("resultado inesperado");
    expect(hinted.feedback.message).toBe(`${result.feedback.message} Esta nota levava CNPJ: emita de novo sem CNPJ.`);
    expect(hinted.feedback.message).not.toContain(CNPJ);
    // O resultado segue para a tela como resultado (a pessoa lê e fecha), com a frase nova.
    expect(afterIssue("consumption", hinted)).toMatchObject({ phase: "result", issued: false, feedback: { tone: "danger", message: hinted.feedback.message } });
    // Com CPF, sem identificação ou com CNPJ com máscara de outro tamanho: a frase fica como veio.
    for (const document of ["52998224725", null, undefined, "", "123"]) expect(withCnpjRejectionHint(result, ACCOUNT, document)).toBe(result);
    expect(withCnpjRejectionHint(result, ACCOUNT, "11.222.333/0001-81")).toMatchObject({ feedback: { message: expect.stringContaining("Esta nota levava CNPJ") } });
    // Outra conta, nota emitida, pedido que mudou ou falhou: nada muda.
    expect(withCnpjRejectionHint(result, OTHER_ACCOUNT, CNPJ)).toBe(result);
    const issued = fakeTransport({ loads: [panel({}, { accounts: [{ accountId: ACCOUNT, state: "issued", preview: preview({ canIssue: false }), document: nfce() }] })], posts: [ok({ outcome: "issued", document: nfce() })] });
    const done = await issueConsumptionNote(issued.transport, { ...input, consumerDocument: CNPJ });
    expect(withCnpjRejectionHint(done, ACCOUNT, CNPJ)).toBe(done);
    // Pedido negado com a nota emitida junto (a conta já tinha nota): a recusa é de outro tipo e fica como veio.
    const already = fakeTransport({ loads: [panel({}, { accounts: [{ accountId: ACCOUNT, state: "issued", preview: preview({ canIssue: false }), document: nfce() }] })],
      posts: [refused({ ok: false, code: "ALREADY_ISSUED", message: "Esta conta já tem nota de consumo emitida.", document: nfce() })] });
    const denied = await issueConsumptionNote(already.transport, { ...input, consumerDocument: CNPJ });
    expect(withCnpjRejectionHint(denied, ACCOUNT, CNPJ)).toBe(denied);
    const held = fakeTransport({ loads: [panel()], posts: [refused({ ok: false, code: "ISSUE_BLOCKED", message: "Nada foi enviado. A SEFAZ recusou a última nota de consumo." })] });
    const blocked = await issueConsumptionNote(held.transport, { ...input, consumerDocument: CNPJ });
    expect(withCnpjRejectionHint(blocked, ACCOUNT, CNPJ)).toBe(blocked);
    // A trava do servidor volta para a confirmação com a frase dela, para a pessoa apagar o CNPJ e emitir.
    expect(afterIssue("consumption", blocked)).toEqual({ phase: "confirm", notice: null, error: "Nada foi enviado. A SEFAZ recusou a última nota de consumo.", seenAmountCents: null });
  });

  it("recusa sem nota junto é falha certa; sem resposta é incerta e o pedido não conta como respondido", async () => {
    const blocked = fakeTransport({ loads: [panel()], posts: [refused({ ok: false, code: "ISSUE_BLOCKED", message: "Esta conta ainda não pode ter nota emitida." })] });
    expect(await issueConsumptionNote(blocked.transport, input)).toMatchObject({ kind: "failed", certain: true, answered: true, message: "Esta conta ainda não pode ter nota emitida." });
    const silent = fakeTransport({ loads: [panel()], posts: [noAnswer] });
    expect(await issueConsumptionNote(silent.transport, input)).toMatchObject({ kind: "failed", certain: false, answered: false });
  });

  it("nota emitida em teste é anunciada como teste", async () => {
    const test = nfce({ environment: "homologation" });
    const net = fakeTransport({ loads: [panel({}, { environment: "homologation", accounts: [{ accountId: ACCOUNT, state: "issued", preview: preview({ environment: "homologation", canIssue: false }), document: test }] })],
      posts: [ok({ outcome: "issued", document: test })] });
    const result = await issueConsumptionNote(net.transport, input);
    expect(result.kind).toBe("done");
    if (result.kind === "done") expect(result.feedback.message).toMatch(/teste/i);
  });
});

describe("identificador do pedido de consumo", () => {
  it("o mesmo pedido guarda o identificador até o servidor responder; mudou o CPF ou a conta, é outro pedido", () => {
    const first = consumptionRequestId(ACCOUNT, null, HASH);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(consumptionRequestId(ACCOUNT, null, HASH)).toBe(first);
    expect(consumptionRequestId(ACCOUNT, "52998224725", HASH)).not.toBe(first);
    expect(consumptionRequestId(ACCOUNT, null, "b".repeat(64))).not.toBe(first);
    settleConsumptionRequest(ACCOUNT, null, HASH);
    expect(consumptionRequestId(ACCOUNT, null, HASH)).not.toBe(first);
    for (const [cpf, hash] of [[null, HASH], ["52998224725", HASH], [null, "b".repeat(64)]] as const) settleConsumptionRequest(ACCOUNT, cpf, hash);
  });

  it("mudar o documento ou o nome de quem recebe é outro pedido; sem documento, o nome não conta", () => {
    expect(consumerKey(null)).toBeNull();
    expect(consumerKey(null, "Hóspede Sintético")).toBeNull();
    expect(consumerKey("52998224725")).toBe("52998224725");
    expect(consumerKey("11222333000181", " Empresa   Sintética Ltda ")).toBe("11222333000181|Empresa Sintética Ltda");
    const company = consumptionRequestId(ACCOUNT, consumerKey("11222333000181", "Empresa Sintética Ltda"), HASH);
    expect(consumptionRequestId(ACCOUNT, consumerKey("11222333000181", "Empresa Sintética Ltda"), HASH)).toBe(company);
    expect(consumptionRequestId(ACCOUNT, consumerKey("11222333000181", "Outro Nome Sintético"), HASH)).not.toBe(company);
    expect(consumptionRequestId(ACCOUNT, consumerKey("11222333000181"), HASH)).not.toBe(company);
    for (const key of [consumerKey("11222333000181", "Empresa Sintética Ltda"), consumerKey("11222333000181", "Outro Nome Sintético"), consumerKey("11222333000181")])
      settleConsumptionRequest(ACCOUNT, key, HASH);
  });
});

describe("o que a confirmação mostra", () => {
  it("hospedagem pronta: valor que vai sair, revisão e quem recebe", () => {
    const plan = lodgingIssuePlan(panel({ recipient: { document: "11222333000181", name: "Empresa Sintética Ltda", email: "" }, consumptionOutsideCents: 8450 }));
    expect(plan).toMatchObject({ ready: true, amountCents: 100000, revision: 0, consumptionOutsideCents: 8450, includesConsumption: false, recipient: { name: "Empresa Sintética Ltda" } });
    // A nota que vai sair AGORA nunca leva consumo, com a nota de consumo ligada, em teste ou desligada, e mesmo com um
    // rascunho ou recusa gravados no modelo antigo (scope "total", ou marcado como levando consumo).
    for (const extra of [{ scope: "total" as const }, { scope: "total" as const, consumptionOutsideCents: 8450 }, { includesConsumption: true, consumptionOutsideCents: 8450 },
      { scope: "total" as const, includesConsumption: true }])
      expect(lodgingIssuePlan(panel(extra))).toMatchObject({ ready: true, amountCents: 100000, includesConsumption: false, carriesConsumption: false });
  });

  it("hospedagem pronta leva a composição do valor (hospedagem, extras e consumo dentro da nota) para a confirmação", () => {
    const breakdown = { lodgingCents: 85000, extrasCents: 15000, consumptionCents: 0, combined: false };
    expect(lodgingIssuePlan(panel({ breakdown }))).toMatchObject({ ready: true, amountCents: 100000, breakdown });
    // Sem a composição, ou com uma que não fecha com o valor, a confirmação mostra só a frase.
    expect(lodgingIssuePlan(panel())).toMatchObject({ ready: true, breakdown: null });
    expect(lodgingIssuePlan(panel({ breakdown: { ...breakdown, extrasCents: 1 } }))).toMatchObject({ ready: true, breakdown: null });
  });

  it("consumo que já saiu numa nota de hospedagem antiga: em teste, a conta liberada pelo servidor abre a confirmação como nota de teste", () => {
    const included = (environment: string, issue: boolean) => panel({ scope: "total" }, { environment, state: "included_in_lodging",
      accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "included_in_lodging", preview: preview({ environment }), document: null,
        actions: { issue, query: false, cancel: false, download: false } }] });
    expect(consumptionIssuePlan(included("homologation", true))).toMatchObject({ ready: true, test: true, amountCents: 3000 });
    const real = consumptionIssuePlan(included("production", true));
    expect(real.ready).toBe(false);
    if (!real.ready) expect(real.message).toBe("Incluído na hospedagem (nota antiga): o consumo desta reserva já saiu na nota de hospedagem. Não há nota de consumo a emitir.");
    expect(consumptionIssuePlan(included("homologation", false)).ready).toBe(false);
    // Consumo pendente com a nota de consumo em TESTE: a confirmação abre como nota de teste, se o servidor liberar.
    const pending = panel({}, { environment: "homologation", state: "pending",
      accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "pending", preview: preview({ environment: "homologation" }), document: null,
        routeMessage: "A nota de consumo está em teste", actions: { issue: true, query: false, cancel: false, download: false } }] });
    expect(consumptionIssuePlan(pending)).toMatchObject({ ready: true, test: true });
  });

  it("hospedagem: check-out, emissão desligada, falta de valor, falta de permissão e nota já existente impedem a confirmação", () => {
    const early = lodgingIssuePlan(panel(), false);
    expect(early).toMatchObject({ ready: false });
    if (!early.ready) expect(early.blocks.map(entry => entry.code)).toEqual(["CHECKOUT_REQUIRED"]);
    const off = lodgingIssuePlan(panel({ blocks: [{ code: "ISSUANCE_DISABLED", message: "A emissão de notas de hospedagem ainda não foi ligada no servidor." }] }));
    expect(off.ready).toBe(false);
    expect(lodgingIssuePlan(panel({ amountCents: null })).ready).toBe(false);
    const readOnly = lodgingIssuePlan(panel({}, {}, { canIssue: false }));
    expect(readOnly).toMatchObject({ ready: false, message: "Seu acesso permite consultar. Emitir a nota exige um administrador." });
    const issued = lodgingIssuePlan(panel(issuedLodging(100000)));
    expect(issued.ready).toBe(false);
    if (!issued.ready) expect(issued.message).toContain("NFS-e 321");
  });

  it("reserva cancelada (não se aplica) mostra a frase da rota e nenhum botão de emitir", () => {
    const plan = lodgingIssuePlan(panel({ state: "not_applicable", amountCents: null, blocks: [{ code: "NOT_APPLICABLE", message: "Reserva cancelada: não há nota de hospedagem a emitir." }] }));
    expect(plan.ready).toBe(false);
    if (!plan.ready) expect(plan.blocks[0].message).toBe("Reserva cancelada: não há nota de hospedagem a emitir.");
  });

  it("consumo: usa a única conta que pode receber nota; com várias, pede a escolha", () => {
    const single = consumptionIssuePlan(panel());
    expect(single).toMatchObject({ ready: true, amountCents: 3000, itemsHash: HASH, accountVersion: 4, test: false });
    const two = panel({}, { accounts: [
      { accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "pending", preview: preview(), document: null },
      { accountId: OTHER_ACCOUNT, suiteLabel: "Suíte 03", state: "pending", preview: preview({ accountId: OTHER_ACCOUNT, amountCents: 5000, productsCents: 5000 }), document: null }] });
    const choose = consumptionIssuePlan(two);
    expect(choose.ready).toBe(false);
    if (!choose.ready) expect(choose.choices.map(entry => entry.accountId)).toEqual([ACCOUNT, OTHER_ACCOUNT]);
    const chosen = consumptionIssuePlan(two, OTHER_ACCOUNT);
    expect(chosen).toMatchObject({ ready: true, amountCents: 5000 });
    if (chosen.ready) expect(chosen.others.map(entry => entry.accountId)).toEqual([ACCOUNT]);
    expect(issuableAccounts(two)).toHaveLength(2);
  });

  it("consumo: conta aguardando pagamento, incluída na hospedagem, com produto sem vínculo ou inexistente não abre a confirmação", () => {
    const waiting = consumptionIssuePlan(panel({}, { state: "awaiting_payment", accounts: [{ accountId: ACCOUNT, state: "awaiting_payment", preview: preview({ canIssue: false }), document: null }] }));
    expect(waiting).toMatchObject({ ready: false });
    if (!waiting.ready) expect(waiting.message).toMatch(/ainda não foi paga/);
    const included = consumptionIssuePlan(panel({}, { state: "included_in_lodging", accounts: [{ accountId: ACCOUNT, state: "included_in_lodging", preview: preview({ canIssue: false }), document: null }] }), ACCOUNT);
    expect(included.ready).toBe(false);
    const unmapped = consumptionIssuePlan(panel({}, { accounts: [{ accountId: ACCOUNT, state: "pending", document: null,
      preview: preview({ canIssue: false, blocks: [{ code: "PRODUCT_UNMAPPED", message: "Falta vincular o produto Suco sintético." }] }) }] }));
    expect(unmapped.ready).toBe(false);
    if (!unmapped.ready) expect(unmapped.blocks.map(entry => entry.code)).toEqual(["PRODUCT_UNMAPPED"]);
    expect(consumptionIssuePlan(panel(), OTHER_ACCOUNT).ready).toBe(false);
    expect(consumptionIssuePlan(panel({}, {}, { canIssue: false })).ready).toBe(false);
  });

  it("consumo que já saiu na nota de hospedagem fica bloqueado com a frase que explica; em teste continua liberado", () => {
    const covering = { state: "issued", amountCents: 103000, invoice: { id: INVOICE, status: "issued", revision: 3, number: "321", amountCents: 103000, scope: "total" } };
    const blocked = consumptionIssuePlan(panel(covering));
    expect(blocked.ready).toBe(false);
    if (!blocked.ready) expect(blocked.message).toMatch(/já saiu na nota de hospedagem/);
    expect(consumptionIssuePlan(panel(covering), ACCOUNT).ready).toBe(false);
    expect(issuableAccounts(panel(covering))).toEqual([]);
    const test = consumptionIssuePlan(panel(covering, { environment: "homologation" }));
    expect(test).toMatchObject({ ready: true, test: true });
  });
});

describe("o que a confirmação faz com o resultado do pedido", () => {
  const input = { reference: "R1", recipient: NO_RECIPIENT, seenAmountCents: 100000, revision: 0 };

  it("REPRODUZ O ACHADO 23: no 409 AMOUNT_CHANGED a confirmação reabre com o valor novo, e é esse valor que o próximo pedido leva", async () => {
    // A pessoa confirmou R$ 1.000; o servidor recalculou R$ 1.200 na hora de emitir e recusou. A releitura falhou.
    const net = fakeTransport({ loads: [panel(draft(100000)), null], posts: [ok(),
      refused({ ok: false, code: "AMOUNT_CHANGED", message: "O valor da nota mudou para R$ 1.200,00. Confira e confirme de novo.", amountCents: 120000 })] });
    const step = afterIssue("lodging", await issueLodgingNote(net.transport, input));
    expect(step).toEqual({ phase: "confirm", error: null, seenAmountCents: 120000,
      notice: "O valor da nota mudou para R$ 1.200,00. Confira e confirme de novo." });

    // A pessoa confere e confirma R$ 1.200: os dois pedidos seguintes levam o valor novo.
    const again = fakeTransport({ loads: [panel(draft(120000, 2)), panel(issuedLodging(120000))], posts: [ok(), ok()] });
    const done = afterIssue("lodging", await issueLodgingNote(again.transport, { ...input, seenAmountCents: 120000, revision: 1 }));
    expect(again.calls.map(call => call.payload.expectedAmountCents)).toEqual([120000, 120000]);
    expect(done).toMatchObject({ phase: "result", issued: true, feedback: { tone: "success" } });
  });

  it("quando a releitura já traz o valor novo, a confirmação mostra o valor relido (sem valor avulso)", async () => {
    const net = fakeTransport({ loads: [panel(draft(108000))], posts: [ok()] });
    const step = afterIssue("lodging", await issueLodgingNote(net.transport, input));
    expect(step).toMatchObject({ phase: "confirm", seenAmountCents: null, error: null });
    if (step.phase === "confirm") expect(step.notice?.replace(/\s/g, " ")).toBe("O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo.");
  });

  it("conta de consumo que mudou reabre a confirmação com a prévia nova; o valor vem sempre da releitura", () => {
    const step = afterIssue("consumption", { kind: "changed", amountCents: 4500, message: "A conta mudou.", data: null });
    expect(step).toEqual({ phase: "confirm", notice: "A conta mudou.", error: null, seenAmountCents: null });
  });

  it("nota que não saiu volta para a confirmação com o motivo; sem resposta vira resultado a conferir, nunca 'emitida'", () => {
    expect(afterIssue("lodging", { kind: "failed", certain: true, message: "A emissão só é permitida depois do check-out.", data: null }))
      .toEqual({ phase: "confirm", notice: null, error: "A emissão só é permitida depois do check-out.", seenAmountCents: null });
    const uncertain = afterIssue("lodging", { kind: "failed", certain: false, message: "", data: null });
    expect(uncertain).toMatchObject({ phase: "result", issued: false, feedback: { tone: "pending" } });
    if (uncertain.phase === "result") expect(uncertain.feedback.message.length).toBeGreaterThan(20);
    const rejected = afterIssue("consumption", { kind: "done", issued: false, feedback: { tone: "danger", message: "Nota recusada." }, data: null });
    expect(rejected).toEqual({ phase: "result", issued: false, feedback: { tone: "danger", message: "Nota recusada." } });
  });
});
