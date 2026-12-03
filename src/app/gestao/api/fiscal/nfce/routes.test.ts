import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  identity: { username: "synthetic-admin", pageAccess: ["fiscal_documents"] } as { username: string; pageAccess: string[] } | null,
  allowed: true,
  preview: vi.fn(), issue: vi.fn(), query: vi.fn(), cancel: vi.fn(), pdf: vi.fn(), xml: vi.fn(), status: vi.fn(), readiness: vi.fn(), review: vi.fn(),
}));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: () => mocks.identity }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: async () => mocks.allowed }));
vi.mock("@/gestao/lib/integrations/fiscal/nfce-issuance.server", () => ({
  previewNfce: mocks.preview, issueNfce: mocks.issue, queryNfce: mocks.query, cancelNfce: mocks.cancel, getNfcePdf: mocks.pdf, getNfceXml: mocks.xml,
  getNfceServiceStatus: mocks.status, nfceIssuanceReadiness: mocks.readiness, reviewNfceNumber: mocks.review }));

import { NfceError } from "@/gestao/lib/integrations/fiscal/nfce-errors";
import { POST as cancel } from "./[id]/cancel/route";
import { GET as pdf } from "./[id]/pdf/route";
import { POST as query } from "./[id]/query/route";
import { GET as xml } from "./[id]/xml/route";
import { POST as issue } from "./issue/route";
import { POST as numbering } from "./numbering/route";
import { POST as preview } from "./preview/route";
import { GET as status } from "./status/route";

const ORIGIN = "https://example.test";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const REQUEST = "a0000000-0000-4000-8000-000000000001";
const NOTE = "d0000000-0000-4000-8000-000000000001";
const post = (path: string, body: unknown, origin = ORIGIN) => new NextRequest(`${ORIGIN}/gestao/api/fiscal/nfce/${path}`,
  { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const get = (path: string) => new NextRequest(`${ORIGIN}/gestao/api/fiscal/nfce/${path}`);
const params = { params: Promise.resolve({ id: NOTE }) };
const document = { id: NOTE, status: "issued", number: 1 };

beforeEach(() => {
  mocks.identity = { username: "synthetic-admin", pageAccess: ["fiscal_documents"] }; mocks.allowed = true;
  for (const mock of [mocks.preview, mocks.issue, mocks.query, mocks.cancel, mocks.pdf, mocks.xml, mocks.status, mocks.readiness, mocks.review]) mock.mockReset();
});

describe("NFC-e routes: only a logged-in administrator, from the area itself", () => {
  it("answers 401 without a session and 403 without administrator rights, calling nothing", async () => {
    const calls = () => [
      preview(post("preview", { accountId: ACCOUNT })), issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST })),
      query(post(`${NOTE}/query`, {}), params), cancel(post(`${NOTE}/cancel`, { reason: "Motivo sintético do cancelamento" }), params),
      pdf(get(`${NOTE}/pdf`), params), xml(get(`${NOTE}/xml`), params), status(get("status")),
    ];
    mocks.identity = null;
    for (const response of await Promise.all(calls())) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ ok: false, code: "UNAUTHENTICATED", message: "Sua sessão terminou. Entre de novo para continuar." });
    }
    mocks.identity = { username: "synthetic-viewer", pageAccess: ["fiscal_documents"] }; mocks.allowed = false;
    for (const response of await Promise.all(calls())) {
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
    for (const mock of [mocks.preview, mocks.issue, mocks.query, mocks.cancel, mocks.pdf, mocks.xml, mocks.status]) expect(mock).not.toHaveBeenCalled();
  });

  it("refuses writes that do not come from the area's own origin", async () => {
    const other = "https://other.test";
    for (const response of [await preview(post("preview", { accountId: ACCOUNT }, other)), await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }, other)),
      await query(post(`${NOTE}/query`, {}, other), params), await cancel(post(`${NOTE}/cancel`, { reason: "Motivo sintético do cancelamento" }, other), params)])
      expect(response.status).toBe(403);
    expect(mocks.issue).not.toHaveBeenCalled(); expect(mocks.cancel).not.toHaveBeenCalled(); expect(mocks.query).not.toHaveBeenCalled();
  });

  it("never caches an answer", async () => {
    mocks.preview.mockResolvedValue({ accountId: ACCOUNT, canIssue: true });
    const response = await preview(post("preview", { accountId: ACCOUNT }));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ ok: true, preview: { accountId: ACCOUNT, canIssue: true } });
    expect(mocks.preview).toHaveBeenCalledExactlyOnceWith(ACCOUNT, {});
  });
});

describe("forma de pagamento escolhida na confirmação e consumo lançado à mão", () => {
  it("a prévia e a emissão levam só uma forma de pagamento da lista e a origem do consumo; produto digitado é recusado", async () => {
    mocks.preview.mockResolvedValue({ accountId: ACCOUNT, canIssue: true });
    mocks.issue.mockResolvedValue({ outcome: "issued", document, message: "Nota de consumo nº 1 emitida." });
    await preview(post("preview", { accountId: ACCOUNT, paymentMethod: "pix", source: "manual" }));
    expect(mocks.preview).toHaveBeenCalledExactlyOnceWith(ACCOUNT, { paymentMethod: "pix", source: "manual" });
    await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, paymentMethod: "dinheiro" }));
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, requestId: REQUEST, consumerCpf: null, actor: "synthetic-admin",
      requireConfirmation: true, requireConsumer: true, foreignGuest: false, paymentMethod: "dinheiro" });
    mocks.preview.mockClear(); mocks.issue.mockClear();
    const item = { category: "minibar", productId: ACCOUNT, quantity: 1, unitPriceCents: 500 };
    for (const body of [{ paymentMethod: "cheque" }, { paymentMethod: 7 }, { source: "outra" }, { source: "manual", manualItems: [item] }, { manualItems: [] }]) {
      expect((await preview(post("preview", { accountId: ACCOUNT, ...body }))).status).toBe(400);
      expect((await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, ...body }))).status).toBe(400);
    }
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.issue).not.toHaveBeenCalled();
  });
});

describe("POST issue", () => {
  it("passes the click id, the optional CPF and what the person confirmed, with the logged-in user as author", async () => {
    mocks.issue.mockResolvedValue({ outcome: "issued", document, message: "Nota de consumo nº 1 emitida." });
    const response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, consumerCpf: "52998224725", accountVersion: 9, itemsHash: "a".repeat(64), actor: "forged" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, outcome: "issued", document, message: "Nota de consumo nº 1 emitida." });
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, requestId: REQUEST, consumerCpf: "52998224725", actor: "synthetic-admin",
      requireConfirmation: true, requireConsumer: true, foreignGuest: false, expectedAccountVersion: 9, expectedItemsHash: "a".repeat(64) });
    mocks.issue.mockClear();
    await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }));
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, requestId: REQUEST, consumerCpf: null, actor: "synthetic-admin", requireConfirmation: true, requireConsumer: true, foreignGuest: false });
  });

  it("leva o valor e o resumo da prévia que a pessoa confirmou, e sempre exige a confirmação", async () => {
    mocks.issue.mockResolvedValue({ outcome: "issued", document, message: "Nota de consumo nº 1 emitida." });
    await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, expectedAmountCents: 7000, expectedItemsHash: "b".repeat(64), requireConfirmation: false }));
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, requestId: REQUEST, consumerCpf: null, actor: "synthetic-admin",
      requireConfirmation: true, requireConsumer: true, foreignGuest: false, expectedAmountCents: 7000, expectedItemsHash: "b".repeat(64) });
    for (const body of [{ expectedAmountCents: "7000" }, { expectedItemsHash: 7 }]) {
      const response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, ...body }));
      expect(response.status).toBe(400);
    }
    expect(mocks.issue).toHaveBeenCalledTimes(1);
  });

  it("valor mudou depois da confirmação: 409 AMOUNT_CHANGED com o valor de agora, para a tela confirmar de novo", async () => {
    mocks.issue.mockRejectedValueOnce(new NfceError("AMOUNT_CHANGED", { text: "O valor da nota mudou para R$ 75,00. Confira e confirme de novo.",
      confirmation: { amountCents: 7500, itemsHash: "c".repeat(64), accountVersion: 10 } }));
    const response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, expectedAmountCents: 7000, expectedItemsHash: "b".repeat(64) }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "AMOUNT_CHANGED", message: "O valor da nota mudou para R$ 75,00. Confira e confirme de novo.",
      amountCents: 7500, itemsHash: "c".repeat(64), accountVersion: 10 });
  });

  it("refuses a malformed body before reaching the service", async () => {
    for (const body of ["not json", "[]", {}, { accountId: ACCOUNT }, { accountId: ACCOUNT, requestId: REQUEST, consumerCpf: 5 },
      { accountId: ACCOUNT, requestId: REQUEST, accountVersion: "9" }, { accountId: ACCOUNT, requestId: REQUEST, itemsHash: 1 }, "x".repeat(5000)]) {
      const response = await issue(post("issue", body));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    expect(mocks.issue).not.toHaveBeenCalled();
  });

  it("reports a rejected or unconfirmed note as not issued, with the note and a plain sentence", async () => {
    const rejected = { ...document, status: "rejected", rejectionCode: "878" };
    mocks.issue.mockResolvedValueOnce({ outcome: "rejected", document: rejected, message: "A SEFAZ recusou a nota. Motivo: sintético (código 878). Corrija e emita de novo." });
    let response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "NFCE_REJECTED", outcome: "rejected", document: rejected,
      message: "A SEFAZ recusou a nota. Motivo: sintético (código 878). Corrija e emita de novo." });
    mocks.issue.mockResolvedValueOnce({ outcome: "unknown", document: { ...document, status: "unknown" }, message: "Não emita de novo: use \"Consultar resultado\"." });
    response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }));
    expect(await response.json()).toMatchObject({ ok: false, code: "NFCE_UNCERTAIN", outcome: "unknown", document: { status: "unknown" } });
    mocks.issue.mockResolvedValueOnce({ outcome: "processing", document: { ...document, status: "submitting" }, message: "Esta nota já está sendo enviada." });
    expect(await (await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }))).json()).toMatchObject({ ok: false, code: "IN_PROGRESS" });
  });

  it("turns service errors into code, sentence and blocks, never raw text", async () => {
    const blocks = [{ code: "PRODUCT_UNMAPPED", message: "Falta vincular o produto \"Bolinho\" (bar da piscina) a um item da tabela da contabilidade.", href: "/gestao/fiscal/produtos" }];
    mocks.issue.mockRejectedValueOnce(new NfceError("ISSUE_BLOCKED", { text: blocks[0].message, blocks: blocks as never }));
    let response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "ISSUE_BLOCKED", message: blocks[0].message, blocks });
    mocks.issue.mockRejectedValueOnce(new NfceError("ISSUANCE_DISABLED"));
    response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }));
    expect(await response.json()).toEqual({ ok: false, code: "ISSUANCE_DISABLED", message: "A emissão de notas de consumo ainda não foi ligada no servidor. Nada foi enviado." });
    mocks.issue.mockRejectedValueOnce(new NfceError("SOURCE_UNAVAILABLE"));
    expect((await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }))).status).toBe(503);
    mocks.issue.mockRejectedValueOnce(new NfceError("CONSUMER_INVALID"));
    expect((await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }))).status).toBe(400);
    mocks.issue.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.1:5432 password=synthetic"));
    response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST }));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ ok: false, code: "FISCAL_UNAVAILABLE", message: "Não foi possível concluir. Atualize a página e confira a situação da nota antes de tentar de novo." });
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
  });
});

describe("query, cancel, files and probe", () => {
  it("queries by note id and returns the definitive outcome, or a plain 'not yet'", async () => {
    mocks.query.mockResolvedValueOnce({ outcome: "issued", document, message: "Nota de consumo nº 1 emitida." });
    let response = await query(post(`${NOTE}/query`, {}), params);
    expect(await response.json()).toEqual({ ok: true, outcome: "issued", document, message: "Nota de consumo nº 1 emitida." });
    expect(mocks.query).toHaveBeenCalledExactlyOnceWith(NOTE, "synthetic-admin");
    mocks.query.mockRejectedValueOnce(new NfceError("QUERY_PENDING", { document: { ...document, status: "unknown" } as never }));
    response = await query(post(`${NOTE}/query`, {}), params);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ ok: false, code: "QUERY_PENDING", document: { status: "unknown" },
      message: "A SEFAZ ainda não confirmou esta nota. Consulte de novo em alguns minutos; não será feito outro envio." });
    mocks.query.mockRejectedValueOnce(new NfceError("NFCE_NOT_FOUND"));
    expect((await query(post(`${NOTE}/query`, {}), params)).status).toBe(404);
  });

  it("cancels with the reason typed by the person", async () => {
    mocks.cancel.mockResolvedValue({ outcome: "cancelled", document: { ...document, status: "cancelled" }, message: "Nota de consumo nº 1 cancelada." });
    const response = await cancel(post(`${NOTE}/cancel`, { reason: "Item lançado por engano na conta" }), params);
    expect(await response.json()).toMatchObject({ ok: true, outcome: "cancelled", document: { status: "cancelled" } });
    expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith(NOTE, "Item lançado por engano na conta", "synthetic-admin");
    mocks.cancel.mockClear();
    for (const body of [{}, { reason: 5 }, "x"]) expect((await cancel(post(`${NOTE}/cancel`, body), params)).status).toBe(400);
    expect(mocks.cancel).not.toHaveBeenCalled();
    mocks.cancel.mockRejectedValueOnce(new NfceError("CANCEL_REJECTED", { text: "A SEFAZ não aceitou o cancelamento. Motivo: prazo vencido (código 501). A nota continua emitida." }));
    expect(await (await cancel(post(`${NOTE}/cancel`, { reason: "Item lançado por engano na conta" }), params)).json())
      .toEqual({ ok: false, code: "CANCEL_REJECTED", message: "A SEFAZ não aceitou o cancelamento. Motivo: prazo vencido (código 501). A nota continua emitida." });
  });

  it("serves the PDF inline or as a download, without cache and without leaking it to other sites", async () => {
    mocks.pdf.mockResolvedValue({ pdf: new Uint8Array([37, 80, 68, 70]), filename: "nfce-1-serie-1.pdf", cancelled: false });
    let response = await pdf(get(`${NOTE}/pdf`), params);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toBe("inline; filename=\"nfce-1-serie-1.pdf\"");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([37, 80, 68, 70]);
    response = await pdf(get(`${NOTE}/pdf?download=1`), params);
    expect(response.headers.get("Content-Disposition")).toBe("attachment; filename=\"nfce-1-serie-1.pdf\"");
    mocks.pdf.mockRejectedValueOnce(new NfceError("NOT_ISSUED"));
    response = await pdf(get(`${NOTE}/pdf`), params);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "NOT_ISSUED", message: "Esta nota não está emitida." });
  });

  it("serves the XML always as a download, the cancellation one on request", async () => {
    mocks.xml.mockResolvedValue({ xml: "<nfeProc>synthetic</nfeProc>", filename: "nfce-synthetic.xml" });
    const response = await xml(get(`${NOTE}/xml`), params);
    expect(response.headers.get("Content-Type")).toBe("application/xml; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe("attachment; filename=\"nfce-synthetic.xml\"");
    expect(await response.text()).toBe("<nfeProc>synthetic</nfeProc>");
    expect(mocks.xml).toHaveBeenLastCalledWith(NOTE, "note");
    await xml(get(`${NOTE}/xml?tipo=cancelamento`), params);
    expect(mocks.xml).toHaveBeenLastCalledWith(NOTE, "cancellation");
  });

  it("probes the SEFAZ service and says in plain words what the answer means", async () => {
    mocks.readiness.mockReturnValue({ enabled: true, environment: "homologation", ready: true, problems: [] });
    mocks.status.mockResolvedValueOnce({ environment: "homologation", state: "online", statusCode: "107", message: "Serviço em Operação", checkedAt: "2026-11-20T12:00:00Z" });
    expect(await (await status(get("status"))).json()).toEqual({ ok: true, label: "O serviço da SEFAZ para notas de consumo está funcionando.",
      status: { environment: "homologation", state: "online", statusCode: "107", message: "Serviço em Operação", checkedAt: "2026-11-20T12:00:00Z" },
      issuance: { enabled: true, environment: "homologation", ready: true, problems: [] } });
    mocks.status.mockResolvedValueOnce({ environment: "production", state: "unconfigured", statusCode: null, message: null, checkedAt: "2026-11-20T12:00:00Z" });
    expect(await (await status(get("status"))).json()).toMatchObject({ ok: true, label: "A emissão de notas de consumo ainda não está configurada no servidor." });
    mocks.status.mockRejectedValueOnce(new Error("boom"));
    expect((await status(get("status"))).status).toBe(503);
  });
});

describe("decisão sobre o número recusado 3 vezes (POST numbering)", () => {
  it("só administrador, vindo da própria área, com número e decisão válidos", async () => {
    mocks.review.mockResolvedValue({ decision: "retry", number: 1, message: "A próxima nota vai tentar de novo o número 1." });
    const ok = await numbering(post("numbering", { number: 1, decision: "retry" }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, decision: "retry", number: 1, message: "A próxima nota vai tentar de novo o número 1." });
    expect(mocks.review).toHaveBeenCalledExactlyOnceWith({ number: 1, decision: "retry", actor: "synthetic-admin" });
    mocks.review.mockClear();
    for (const body of [{ number: "1", decision: "retry" }, { number: 1, decision: "apagar" }, { decision: "retire" }, "not-json"])
      expect((await numbering(post("numbering", body))).status).toBe(400);
    expect((await numbering(post("numbering", { number: 1, decision: "retire" }, "https://outro.example"))).status).toBe(403);
    mocks.allowed = false;
    expect((await numbering(post("numbering", { number: 1, decision: "retire" }))).status).toBe(403);
    mocks.allowed = true; mocks.identity = null;
    expect((await numbering(post("numbering", { number: 1, decision: "retire" }))).status).toBe(401);
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it("devolve a frase do serviço quando o número já não espera decisão", async () => {
    mocks.review.mockRejectedValue(new NfceError("NUMBER_REVIEW_CHANGED"));
    const response = await numbering(post("numbering", { number: 1, decision: "retire" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "NUMBER_REVIEW_CHANGED", message: "Este número não está mais aguardando decisão. Atualize a página." });
  });
});

describe("cliente na nota de consumo: CPF ou CNPJ e nome", () => {
  // CNPJ e CPF de exemplo dos manuais do dígito verificador; empresa inventada.
  const CNPJ = "11444777000161";

  it("emissão: consumerDocument e consumerName seguem para o serviço só quando vêm no pedido", async () => {
    mocks.issue.mockResolvedValue({ outcome: "issued", document, message: "Nota de consumo nº 1 emitida." });
    const response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, consumerDocument: "11.444.777/0001-61", consumerName: "EMPRESA SINTETICA LTDA",
      expectedAmountCents: 7000, expectedItemsHash: "b".repeat(64) }));
    expect(response.status).toBe(200);
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, requestId: REQUEST, consumerCpf: null, actor: "synthetic-admin", requireConfirmation: true, requireConsumer: true, foreignGuest: false,
      consumerDocument: "11.444.777/0001-61", consumerName: "EMPRESA SINTETICA LTDA", expectedAmountCents: 7000, expectedItemsHash: "b".repeat(64) });
    // nulos explícitos = sem cliente: o serviço recebe o pedido de sempre
    mocks.issue.mockClear();
    await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, consumerDocument: null, consumerName: null, consumerCpf: null }));
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, requestId: REQUEST, consumerCpf: null, actor: "synthetic-admin", requireConfirmation: true, requireConsumer: true, foreignGuest: false });
    // CPF pelo campo novo, com nome
    mocks.issue.mockClear();
    await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, consumerDocument: "52998224725", consumerName: "Hóspede Sintético" }));
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, requestId: REQUEST, consumerCpf: null, actor: "synthetic-admin", requireConfirmation: true, requireConsumer: true, foreignGuest: false,
      consumerDocument: "52998224725", consumerName: "Hóspede Sintético" });
    // switch "Só passaporte": vai para o serviço, que só então aceita a nota sem cliente
    mocks.issue.mockClear();
    await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, foreignGuest: true }));
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith({ accountId: ACCOUNT, requestId: REQUEST, consumerCpf: null, actor: "synthetic-admin", requireConfirmation: true, requireConsumer: true, foreignGuest: true });
    mocks.issue.mockClear();
    expect((await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, foreignGuest: "sim" }))).status).toBe(400);
    expect(mocks.issue).not.toHaveBeenCalled();
  });

  it("emissão: campo do cliente que não é texto é recusado antes de chegar ao serviço", async () => {
    for (const body of [{ consumerDocument: 11444777000161 }, { consumerName: ["EMPRESA"] }, { consumerDocument: {} }, { consumerName: 7 }]) {
      const response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, ...body }));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    expect(mocks.issue).not.toHaveBeenCalled();
  });

  it("emissão: documento ou nome recusados pelo serviço viram 400 com a frase certa", async () => {
    mocks.issue.mockRejectedValueOnce(new NfceError("CONSUMER_INVALID"));
    let response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, consumerDocument: "11444777000160" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, code: "CONSUMER_INVALID", message: "Confira o CPF ou CNPJ do cliente, ou deixe o campo em branco." });
    mocks.issue.mockRejectedValueOnce(new NfceError("CONSUMER_INVALID", { text: "Para colocar o nome na nota, informe também o CPF ou CNPJ do cliente. Ou apague o nome." }));
    response = await issue(post("issue", { accountId: ACCOUNT, requestId: REQUEST, consumerName: "Hóspede Sintético" }));
    expect(await response.json()).toEqual({ ok: false, code: "CONSUMER_INVALID", message: "Para colocar o nome na nota, informe também o CPF ou CNPJ do cliente. Ou apague o nome." });
  });

  it("prévia: confere o cliente e devolve como ele vai sair na nota, sem mudar a prévia da conta", async () => {
    mocks.preview.mockResolvedValue({ accountId: ACCOUNT, canIssue: true, itemsHash: "a".repeat(64), amountCents: 7000 });
    let response = await preview(post("preview", { accountId: ACCOUNT, consumerDocument: "11.444.777/0001-61", consumerName: " EMPRESA  SINTETICA LTDA " }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ ok: true, preview: { accountId: ACCOUNT, canIssue: true, itemsHash: "a".repeat(64), amountCents: 7000 },
      consumer: { kind: "cnpj", document: CNPJ, formatted: "11.444.777/0001-61", name: "EMPRESA SINTETICA LTDA" } });
    // o serviço da prévia continua recebendo só a conta
    expect(mocks.preview).toHaveBeenCalledExactlyOnceWith(ACCOUNT, {});
    response = await preview(post("preview", { accountId: ACCOUNT, consumerCpf: "529.982.247-25" }));
    expect((await response.json()).consumer).toEqual({ kind: "cpf", document: "52998224725", formatted: "529.982.247-25", name: null });
    // sem cliente (ou com os campos vazios), a resposta é a de sempre, sem o campo
    for (const extra of [{}, { consumerDocument: "", consumerName: "" }, { consumerDocument: null }]) {
      expect(await (await preview(post("preview", { accountId: ACCOUNT, ...extra }))).json()).toEqual({ ok: true, preview: { accountId: ACCOUNT, canIssue: true, itemsHash: "a".repeat(64), amountCents: 7000 } });
    }
  });

  it("prévia: documento com dígito errado ou nome sem documento param antes de ler a conta", async () => {
    for (const body of [{ consumerDocument: "11444777000160" }, { consumerDocument: "52998224724" }, { consumerName: "Hóspede Sintético" }, { consumerDocument: 7 }, { consumerCpf: CNPJ }]) {
      const response = await preview(post("preview", { accountId: ACCOUNT, ...body }));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, code: "CONSUMER_INVALID" });
    }
    expect(mocks.preview).not.toHaveBeenCalled();
  });
});
