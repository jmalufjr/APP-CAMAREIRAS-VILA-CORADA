import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// Nenhum teste fala com a SEFAZ: a chamada HTTPS é substituída por uma de mentira que registra as opções.
const net = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("node:https", () => ({ request: net.request }));
import { createDfeSoapRequest } from "./dfe-transport.server";

const credential = { certificatePem: "-----BEGIN CERTIFICATE-----\nAAA\n-----END CERTIFICATE-----\n",
  chainPem: "-----BEGIN CERTIFICATE-----\nAAA\n-----END CERTIFICATE-----\n", keyPem: "-----BEGIN RSA PRIVATE KEY-----\nBBB\n-----END RSA PRIVATE KEY-----\n", validTo: "" };

type Reply = { status?: number; body?: string; error?: Error; hang?: boolean };
function reply(answer: Reply) {
  const sent: { options: Record<string, unknown>; body: string }[] = [];
  net.request.mockImplementation((options: Record<string, unknown>, onResponse: (response: EventEmitter & { statusCode?: number }) => void) => {
    const request = new EventEmitter() as EventEmitter & { end: (body: Buffer) => void; destroy: (error?: Error) => void };
    request.destroy = error => { queueMicrotask(() => { if (error) request.emit("error", error); request.emit("close"); }); };
    request.end = body => {
      sent.push({ options, body: body.toString("utf8") });
      if (answer.hang) return;
      queueMicrotask(() => {
        if (answer.error) { request.emit("error", answer.error); request.emit("close"); return; }
        const response = new EventEmitter() as EventEmitter & { statusCode?: number };
        response.statusCode = answer.status ?? 200;
        onResponse(response);
        if (answer.body) response.emit("data", Buffer.from(answer.body, "utf8"));
        response.emit("end");
        request.emit("close");
      });
    };
    return request;
  });
  return sent;
}

afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("transporte SOAP com certificado", () => {
  it("fala só com os três endereços nacionais de produção, em TLS 1.2+, com certificado e sem SOAPAction", async () => {
    const sent = reply({ body: "<retorno><cStat>137</cStat></retorno>" });
    const request = createDfeSoapRequest(credential);
    expect(await request("nfeDistribution", "<distDFeInt/>")).toBe("<retorno><cStat>137</cStat></retorno>");
    await request("cteDistribution", "<distDFeInt/>");
    await request("nfeEvent", "<envEvento/>");
    expect(sent.map(call => [call.options.hostname, call.options.path])).toEqual([
      ["www1.nfe.fazenda.gov.br", "/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx"],
      ["www1.cte.fazenda.gov.br", "/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx"],
      ["www.nfe.fazenda.gov.br", "/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx"],
    ]);
    for (const call of sent) {
      expect(call.options).toMatchObject({ port: 443, method: "POST", cert: credential.chainPem, key: credential.keyPem, minVersion: "TLSv1.2",
        rejectUnauthorized: true, agent: false });
      const headers = call.options.headers as Record<string, unknown>;
      expect(Object.keys(headers)).toEqual(["Content-Type", "Content-Length"]);
      expect(headers["Content-Length"]).toBe(Buffer.byteLength(call.body));
      expect(call.body.startsWith("<?xml version=\"1.0\" encoding=\"utf-8\"?><soap12:Envelope")).toBe(true);
    }
    expect((sent[0].options.headers as Record<string, string>)["Content-Type"])
      .toBe("application/soap+xml; charset=utf-8; action=\"http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse\"");
  });

  it("erro HTTP sem cStat vira código; rejeição da SEFAZ com cStat é devolvida para quem decide", async () => {
    reply({ status: 500, body: "<html>erro interno</html>" });
    await expect(createDfeSoapRequest(credential)("nfeDistribution", "<distDFeInt/>")).rejects.toThrow(/^DFE_HTTP_500$/);
    reply({ status: 500, body: "<retorno><cStat>656</cStat></retorno>" });
    await expect(createDfeSoapRequest(credential)("nfeDistribution", "<distDFeInt/>")).resolves.toContain("656");
    reply({ status: 200, body: "" });
    await expect(createDfeSoapRequest(credential)("nfeDistribution", "<distDFeInt/>")).rejects.toThrow(/^DFE_RESPONSE_EMPTY$/);
  });

  it("falha de rede e tempo esgotado viram códigos, sem endereço nem detalhe do certificado", async () => {
    reply({ error: new Error("unable to verify /caminho/secreto certificado") });
    await expect(createDfeSoapRequest(credential)("cteDistribution", "<distDFeInt/>")).rejects.toThrow(/^DFE_NETWORK$/);
    vi.useFakeTimers();
    reply({ hang: true });
    const pending = createDfeSoapRequest(credential)("nfeDistribution", "<distDFeInt/>", 5_000);
    const outcome = expect(pending).rejects.toThrow(/^DFE_TIMEOUT$/);
    await vi.advanceTimersByTimeAsync(5_001);
    await outcome;
  });

  it("certificado de segurança da SEFAZ não reconhecido tem código próprio; a cadeia extra só soma confiança", async () => {
    const sent = reply({ error: Object.assign(new Error("unable to verify the first certificate"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }) });
    await expect(createDfeSoapRequest(credential)("nfeDistribution", "<distDFeInt/>")).rejects.toThrow(/^DFE_TLS_UNTRUSTED$/);
    // Sem a variável, valem as autoridades padrão do Node.
    expect(sent[0].options).not.toHaveProperty("ca");

    const authority = ["-----BEGIN CERTIFICATE-----", "Q0FERUlBIFNJTlRFVElDQQ==", "-----END CERTIFICATE-----"].join(String.fromCharCode(10));
    vi.stubEnv("FISCAL_SEFAZ_EXTRA_CA_PEM_BASE64", Buffer.from(authority).toString("base64"));
    const trusted = reply({ body: "<retorno><cStat>137</cStat></retorno>" });
    await createDfeSoapRequest(credential)("nfeDistribution", "<distDFeInt/>");
    const ca = trusted[0].options.ca as string[];
    expect(ca.length).toBeGreaterThan(50);
    expect(ca[ca.length - 1]).toBe(authority);
    expect(trusted[0].options.rejectUnauthorized).toBe(true);

    // Valor ilegível: falha fechada, sem abrir conexão.
    vi.stubEnv("FISCAL_SEFAZ_EXTRA_CA_PEM_BASE64", "bm90LWEtY2VydA==");
    net.request.mockClear();
    await expect(createDfeSoapRequest(credential)("nfeDistribution", "<distDFeInt/>")).rejects.toThrow(/^DFE_EXTRA_CA_INVALID$/);
    expect(net.request).not.toHaveBeenCalled();
  });

  it("mensagem inválida nem chega a abrir conexão", () => {
    reply({ body: "x" });
    expect(() => createDfeSoapRequest(credential)("nfeDistribution", "texto solto")).toThrow("DFE_MESSAGE_INVALID");
    expect(net.request).not.toHaveBeenCalled();
  });
});
