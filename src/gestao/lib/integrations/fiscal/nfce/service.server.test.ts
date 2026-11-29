import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Behavior =
  | { kind: "respond"; status: number; body: string; chunkSize?: number }
  | { kind: "error"; code: string }
  | { kind: "hang" }
  | { kind: "flood"; bytes: number }
  | { kind: "drop" };
type Call = { options: Record<string, unknown> & { headers: Record<string, unknown> }; body: string; destroyed: boolean };

/** node:https falso: registra cada pedido e responde como o teste mandar. Nenhum byte sai da máquina. */
const net = vi.hoisted(() => ({ calls: [] as Call[], behavior: { kind: "hang" } as Behavior }));
vi.mock("node:https", () => {
  const request = (options: Call["options"], onResponse: (response: EventEmitter & { statusCode?: number }) => void) => {
    const req = new EventEmitter() as EventEmitter & { end: (body?: Buffer) => void; destroy: (error?: Error) => void };
    const call: Call = { options, body: "", destroyed: false };
    req.destroy = () => { call.destroyed = true; };
    req.end = body => {
      call.body = body ? body.toString("utf8") : "";
      net.calls.push(call);
      const behavior = net.behavior;
      setImmediate(() => {
        if (behavior.kind === "hang") return;
        if (behavior.kind === "error") { req.emit("error", Object.assign(new Error("falha sintética"), { code: behavior.code })); return; }
        const response = new EventEmitter() as EventEmitter & { statusCode?: number };
        response.statusCode = behavior.kind === "respond" ? behavior.status : 200;
        onResponse(response);
        if (behavior.kind === "drop") { response.emit("data", Buffer.from("<soap")); response.emit("close"); return; }
        if (behavior.kind === "flood") {
          for (let sent = 0; sent < behavior.bytes && !call.destroyed; sent += 65_536) response.emit("data", Buffer.alloc(65_536, 0x20));
          if (!call.destroyed) response.emit("end");
          response.emit("close");
          return;
        }
        const bytes = Buffer.from(behavior.body, "utf8");
        const size = behavior.chunkSize ?? 700;
        for (let offset = 0; offset < bytes.length; offset += size) response.emit("data", bytes.subarray(offset, offset + size));
        response.emit("end");
        response.emit("close");
      });
    };
    return req;
  };
  return { request, default: { request } };
});

import { OTHER_SYNTHETIC_CNPJ, SYNTHETIC_CNPJ } from "../certificate.test-fixture";
import { buildCancelEvent } from "./cancel-event";
import { openNfceCertificate } from "./certificate.server";
import { NfceNotTransmittedError, authorizeNfce, buildSignedNfce, nfceServiceStatus, queryNfceProtocol, sendCancelEvent, signCancelEvent } from "./service.server";
import { signatureDigestValue } from "./signature.server";
import { nfceSoapEndpoint, nfceSoapEnvelope } from "./soap.server";
import { NFE, authorizationResponse, buildInput, cancelResponse, queryResponse, statusResponse, syntheticNfceCertificate } from "./nfce.test-fixture";

const certificate = syntheticNfceCertificate();
const homologation = buildSignedNfce(buildInput(), certificate);
const production = buildSignedNfce(buildInput({ environment: "production" }), certificate);
const authorized = (note = homologation, tpAmb = "2") => authorizationResponse({ tpAmb, prot: { accessKey: note.accessKey, digVal: signatureDigestValue(note.signedXml) } });
const envelope = (wsdl: string, payload: string) =>
  `<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="${NFE}/wsdl/${wsdl}">${payload}</nfeDadosMsg></soap12:Body></soap12:Envelope>`;
const respond = (body: string, status = 200) => { net.behavior = { kind: "respond", status, body }; };
const notTransmitted = async (action: () => Promise<unknown>, code: string) => {
  const error = await action().then(() => null, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(NfceNotTransmittedError);
  expect((error as NfceNotTransmittedError).code).toBe(code);
  expect(net.calls).toHaveLength(0);
};

beforeEach(() => { net.calls.length = 0; net.behavior = { kind: "hang" }; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("endereços do SVRS para a NFC-e do RN", () => {
  it("são fixos por ambiente e serviço", () => {
    expect(nfceSoapEndpoint("authorization", "homologation").url).toBe("https://nfce-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx");
    expect(nfceSoapEndpoint("protocolQuery", "homologation").url).toBe("https://nfce-homologacao.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx");
    expect(nfceSoapEndpoint("serviceStatus", "homologation").url).toBe("https://nfce-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx");
    expect(nfceSoapEndpoint("cancelEvent", "homologation").url).toBe("https://nfce-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx");
    expect(nfceSoapEndpoint("authorization", "production").url).toBe("https://nfce.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx");
    expect(nfceSoapEndpoint("protocolQuery", "production").url).toBe("https://nfce.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx");
    expect(nfceSoapEndpoint("serviceStatus", "production").url).toBe("https://nfce.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx");
    expect(nfceSoapEndpoint("cancelEvent", "production").url).toBe("https://nfce.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx");
    expect(() => nfceSoapEndpoint("authorization", "sandbox" as never)).toThrow("NFCE_ENDPOINT_INVALID");
    expect(() => nfceSoapEndpoint("constructor" as never, "production")).toThrow("NFCE_ENDPOINT_INVALID");
    expect(() => nfceSoapEnvelope("authorization", `<?xml version="1.0"?><enviNFe/>`)).toThrow("NFCE_ENVELOPE_INVALID");
    expect(() => nfceSoapEnvelope("authorization", `<!DOCTYPE x><enviNFe/>`)).toThrow("NFCE_ENVELOPE_INVALID");
  });
});

describe("autorização (transporte)", () => {
  it("envia um POST SOAP 1.2 com TLS mútuo em PEM e devolve a nota autorizada", async () => {
    respond(authorized());
    const result = await authorizeNfce(homologation.signedXml, certificate, "homologation", { lotId: "42" });
    expect(result).toMatchObject({ outcome: "authorized", accessKey: homologation.accessKey, protocol: "324260000000123", statusCode: "100" });
    expect(net.calls).toHaveLength(1);
    const { options, body } = net.calls[0];
    expect(options).toMatchObject({ hostname: "nfce-homologacao.svrs.rs.gov.br", port: 443, path: "/ws/NfeAutorizacao/NFeAutorizacao4.asmx", method: "POST", rejectUnauthorized: true, agent: false, minVersion: "TLSv1.2" });
    const pem = openNfceCertificate(certificate);
    expect(options.key).toBe(pem.keyPem);
    expect(options.cert).toBe(pem.certPem);
    expect(options).not.toHaveProperty("pfx");
    expect(options).not.toHaveProperty("passphrase");
    expect(options).not.toHaveProperty("ca");
    // Igual ao que autorizou em homologação: sem SOAPAction, sem parâmetro action e sem cabeçalho SOAP.
    expect(options.headers).toEqual({ "Content-Type": "application/soap+xml; charset=utf-8", "Content-Length": Buffer.byteLength(body, "utf8") });
    expect(body).toBe(envelope("NFeAutorizacao4", `<enviNFe xmlns="${NFE}" versao="4.00"><idLote>42</idLote><indSinc>1</indSinc>${homologation.signedXml}</enviNFe>`));
    expect(body).not.toContain("<?xml");
    expect(body).not.toContain("Header");
    expect(body).not.toMatch(/[\r\n]/);
    // A senha do certificado e a chave privada nunca entram no corpo.
    expect(body).not.toContain(certificate.passphrase);
    expect(body).not.toContain("PRIVATE KEY");
  });

  it("usa o host de produção só para nota de produção", async () => {
    respond(authorized(production, "1"));
    expect(await authorizeNfce(production.signedXml, certificate, "production")).toMatchObject({ outcome: "authorized" });
    expect(net.calls[0].options.hostname).toBe("nfce.svrs.rs.gov.br");
    expect(net.calls[0].body).toMatch(/<idLote>\d{1,15}<\/idLote><indSinc>1<\/indSinc>/);
  });

  it("devolve a rejeição da SEFAZ mesmo quando ela vem com status HTTP de erro", async () => {
    respond(authorizationResponse({ prot: { accessKey: homologation.accessKey, cStat: "878", xMotivo: "Rejeicao: Endereco do site da UF diverge", nProt: null } }), 500);
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "rejected", statusCode: "878" });
  });

  it("sem resposta conclusiva, devolve 'unknown' com o motivo e nunca lança", async () => {
    net.behavior = { kind: "error", code: "ECONNRESET" };
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toEqual({ outcome: "unknown", reason: "network", statusCode: null, message: "Não foi possível falar com a SEFAZ (ECONNRESET).", responseXml: null });
    net.behavior = { kind: "error", code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" };
    const untrusted = await authorizeNfce(homologation.signedXml, certificate, "homologation");
    expect(untrusted).toMatchObject({ outcome: "unknown", reason: "network" });
    expect(untrusted.message).toContain("não reconheceu o certificado de segurança da SEFAZ");
    net.behavior = { kind: "drop" };
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "network" });
    respond("<html><body>502 Bad Gateway</body></html>", 502);
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "http", message: "A SEFAZ respondeu com erro HTTP 502." });
    respond("<html><body>manutenção</body></html>");
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "invalid_response" });
    respond("");
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "invalid_response" });
    expect(net.calls).toHaveLength(6);
  });

  it("corta a espera no tempo limite e encerra a conexão", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    net.behavior = { kind: "hang" };
    const pending = authorizeNfce(homologation.signedXml, certificate, "homologation", { timeoutMs: 5_000 });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0].destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await pending).toEqual({ outcome: "unknown", reason: "timeout", statusCode: null, message: "A SEFAZ não respondeu a tempo.", responseXml: null });
    expect(net.calls[0].destroyed).toBe(true);
  });

  it("recusa resposta maior que o limite e encerra a conexão", async () => {
    net.behavior = { kind: "flood", bytes: 5_000_000 };
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "invalid_response", responseXml: null });
    expect(net.calls[0].destroyed).toBe(true);
  });

  it("não transmite nada quando a nota, o ambiente ou o certificado não servem", async () => {
    respond(authorized());
    const signed = homologation.signedXml;
    await notTransmitted(() => authorizeNfce(signed, certificate, "production"), "NFCE_ENVIRONMENT_MISMATCH");
    await notTransmitted(() => authorizeNfce(signed, certificate, "sandbox" as never), "NFCE_ENVIRONMENT_INVALID");
    await notTransmitted(() => authorizeNfce(signed.replace("<vNF>161.70</vNF>", "<vNF>1.00</vNF>"), certificate, "homologation"), "NFCE_SIGNATURE_INVALID");
    await notTransmitted(() => authorizeNfce(signed.replace(/<infNFeSupl>.*<\/infNFeSupl>/, ""), certificate, "homologation"), "NFCE_SUPPLEMENT_MISSING");
    await notTransmitted(() => authorizeNfce(signed.replace(/<Signature.*<\/Signature>/, ""), certificate, "homologation"), "NFCE_SIGNATURE_INVALID");
    await notTransmitted(() => authorizeNfce(`<?xml version="1.0"?>${signed}`, certificate, "homologation"), "NFCE_XML_INVALID");
    await notTransmitted(() => authorizeNfce("<NFe/>", certificate, "homologation"), "NFCE_XML_INVALID");
    await notTransmitted(() => authorizeNfce(signed, certificate, "homologation", { lotId: "abc" }), "NFCE_LOT_ID_INVALID");
    // Assinada por outro certificado da mesma empresa: a assinatura não é deste certificado.
    await notTransmitted(() => authorizeNfce(signed, syntheticNfceCertificate(), "homologation"), "NFCE_SIGNATURE_INVALID");
    await notTransmitted(() => authorizeNfce(signed, syntheticNfceCertificate(OTHER_SYNTHETIC_CNPJ), "homologation"), "NFCE_EMITTER_MISMATCH");
    await notTransmitted(() => authorizeNfce(signed, { ...certificate, passphrase: "errada" }, "homologation"), "NFCE_CERTIFICATE_INVALID");
  });

  it("soma autoridades extras às do Node quando configuradas, sem desligar a conferência do servidor", async () => {
    const authority = openNfceCertificate(certificate).certPem;
    vi.stubEnv("FISCAL_NFCE_EXTRA_CA_PEM_BASE64", Buffer.from(authority).toString("base64"));
    respond(authorized());
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "authorized" });
    const ca = net.calls[0].options.ca as string[];
    expect(ca.length).toBeGreaterThan(50);
    expect(ca[ca.length - 1].trim()).toBe(authority.trim());
    expect(net.calls[0].options.rejectUnauthorized).toBe(true);
    // Valor ilegível: falha fechada, sem enviar.
    vi.stubEnv("FISCAL_NFCE_EXTRA_CA_PEM_BASE64", "bm90LWEtY2VydA==");
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "network" });
    expect(net.calls).toHaveLength(1);
    // O nome comum aos serviços da SEFAZ (o mesmo da coleta de NF-e e CT-e) vale quando o da nota de consumo não existe.
    vi.stubEnv("FISCAL_NFCE_EXTRA_CA_PEM_BASE64", "");
    vi.stubEnv("FISCAL_SEFAZ_EXTRA_CA_PEM_BASE64", Buffer.from(authority).toString("base64"));
    expect(await authorizeNfce(homologation.signedXml, certificate, "homologation")).toMatchObject({ outcome: "authorized" });
    expect((net.calls[1].options.ca as string[]).at(-1)?.trim()).toBe(authority.trim());
  });
});

describe("consulta de protocolo (transporte)", () => {
  it("consulta pela chave e reconhece 217, autorizada e ambiente trocado", async () => {
    respond(queryResponse({ cStat: "217", xMotivo: "Rejeicao: NF-e nao consta na base de dados da SEFAZ" }));
    expect(await queryNfceProtocol(homologation.accessKey, certificate, "homologation")).toMatchObject({ outcome: "absent", statusCode: "217" });
    expect(net.calls[0].options).toMatchObject({ hostname: "nfce-homologacao.svrs.rs.gov.br", path: "/ws/NfeConsulta/NfeConsulta4.asmx", method: "POST", rejectUnauthorized: true });
    expect(net.calls[0].body).toBe(envelope("NFeConsultaProtocolo4", `<consSitNFe xmlns="${NFE}" versao="4.00"><tpAmb>2</tpAmb><xServ>CONSULTAR</xServ><chNFe>${homologation.accessKey}</chNFe></consSitNFe>`));

    respond(queryResponse({ accessKey: homologation.accessKey, cStat: "100", xMotivo: "Autorizado o uso da NF-e", prot: { accessKey: homologation.accessKey } }));
    expect(await queryNfceProtocol(homologation.accessKey, certificate, "homologation")).toMatchObject({ outcome: "authorized", protocol: "324260000000123" });

    // 217 vindo do ambiente errado não libera número.
    respond(queryResponse({ tpAmb: "1", cStat: "217", xMotivo: "Rejeicao: NF-e nao consta" }));
    expect(await queryNfceProtocol(homologation.accessKey, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "invalid_response", statusCode: "217" });

    respond(queryResponse({ tpAmb: "1", cStat: "217", xMotivo: "Rejeicao: NF-e nao consta" }));
    expect(await queryNfceProtocol(production.accessKey, certificate, "production")).toMatchObject({ outcome: "absent" });
    expect(net.calls[3].options.hostname).toBe("nfce.svrs.rs.gov.br");
    expect(net.calls[3].body).toContain("<tpAmb>1</tpAmb>");
  });

  it("falha de rede vira 'unknown'; chave inválida nem sai", async () => {
    net.behavior = { kind: "error", code: "ETIMEDOUT" };
    expect(await queryNfceProtocol(homologation.accessKey, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "network", responseXml: null });
    net.calls.length = 0;
    await notTransmitted(() => queryNfceProtocol(`${homologation.accessKey.slice(0, 43)}${(Number(homologation.accessKey[43]) + 1) % 10}`, certificate, "homologation"), "NFCE_ACCESS_KEY_INVALID");
    await notTransmitted(() => queryNfceProtocol("123", certificate, "homologation"), "NFCE_ACCESS_KEY_INVALID");
  });
});

describe("status do serviço (sonda)", () => {
  it("pergunta ao ambiente certo e traduz a situação", async () => {
    respond(statusResponse("107", "Servico em Operacao"));
    expect(await nfceServiceStatus("homologation", certificate)).toMatchObject({ environment: "homologation", state: "online", statusCode: "107" });
    expect(net.calls[0].options).toMatchObject({ hostname: "nfce-homologacao.svrs.rs.gov.br", path: "/ws/NfeStatusServico/NfeStatusServico4.asmx" });
    expect(net.calls[0].body).toBe(envelope("NFeStatusServico4", `<consStatServ xmlns="${NFE}" versao="4.00"><tpAmb>2</tpAmb><cUF>24</cUF><xServ>STATUS</xServ></consStatServ>`));
    respond(statusResponse("108", "Servico Paralisado Momentaneamente", "1"));
    expect(await nfceServiceStatus("production", certificate)).toMatchObject({ environment: "production", state: "paused" });
    expect(net.calls[1].options.hostname).toBe("nfce.svrs.rs.gov.br");
    expect(net.calls[1].body).toContain("<tpAmb>1</tpAmb>");
  });

  it("nunca lança: sem certificado é 'unconfigured', sem resposta é 'unreachable'", async () => {
    expect(await nfceServiceStatus("homologation")).toMatchObject({ state: "unconfigured", statusCode: null });
    expect(await nfceServiceStatus("sandbox" as never, certificate)).toMatchObject({ state: "unconfigured" });
    expect(await nfceServiceStatus("homologation", { ...certificate, passphrase: "errada" })).toMatchObject({ state: "unconfigured" });
    expect(net.calls).toHaveLength(0);
    net.behavior = { kind: "error", code: "ENOTFOUND" };
    expect(await nfceServiceStatus("homologation", certificate)).toMatchObject({ state: "unreachable", statusCode: null, message: "Não foi possível falar com a SEFAZ (ENOTFOUND)." });
    respond("<html/>", 503);
    expect(await nfceServiceStatus("homologation", certificate)).toMatchObject({ state: "unreachable" });
  });

  it("sem argumento usa o certificado configurado no servidor", async () => {
    vi.stubEnv("FISCAL_NFSE_PFX_BASE64", certificate.pfx.toString("base64"));
    vi.stubEnv("FISCAL_NFSE_PFX_PASSPHRASE", certificate.passphrase);
    vi.stubEnv("FISCAL_CNPJ", SYNTHETIC_CNPJ);
    respond(statusResponse("107", "Servico em Operacao"));
    expect(await nfceServiceStatus("homologation")).toMatchObject({ state: "online" });
    expect(net.calls[0].options.key).toContain("PRIVATE KEY");
    // Certificado de outra empresa no ambiente: não fala com a SEFAZ.
    vi.stubEnv("FISCAL_CNPJ", OTHER_SYNTHETIC_CNPJ);
    expect(await nfceServiceStatus("homologation")).toMatchObject({ state: "unconfigured" });
    expect(net.calls).toHaveLength(1);
  });
});

describe("cancelamento (transporte)", () => {
  const event = buildCancelEvent({ environment: "homologation", cnpj: SYNTHETIC_CNPJ, accessKey: homologation.accessKey, protocol: "324260000000123", reason: "Consumo lançado na conta errada", occurredAt: new Date("2026-11-29T15:10:00Z") });

  it("monta o evento 110111 na ordem do leiaute", () => {
    expect(event.eventId).toBe(`ID110111${homologation.accessKey}01`);
    expect(event.xml).toBe(`<evento xmlns="${NFE}" versao="1.00"><infEvento Id="${event.eventId}"><cOrgao>24</cOrgao><tpAmb>2</tpAmb><CNPJ>${SYNTHETIC_CNPJ}</CNPJ><chNFe>${homologation.accessKey}</chNFe>`
      + `<dhEvento>2026-11-29T12:10:00-03:00</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento>`
      + `<detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>324260000000123</nProt><xJust>Consumo lançado na conta errada</xJust></detEvento></infEvento></evento>`);
    const base = { environment: "homologation" as const, cnpj: SYNTHETIC_CNPJ, accessKey: homologation.accessKey, protocol: "324260000000123", reason: "Consumo lançado na conta errada", occurredAt: new Date("2026-11-29T15:10:00Z") };
    expect(buildCancelEvent({ ...base, environment: "production", sequence: 2 }).xml).toContain(`Id="ID110111${homologation.accessKey}02"><cOrgao>24</cOrgao><tpAmb>1</tpAmb>`);
    expect(buildCancelEvent({ ...base, reason: `  Erro  de\nlançamento <&> ${"x".repeat(10)} ` }).xml).toContain("<xJust>Erro de lançamento &lt;&amp;&gt; xxxxxxxxxx</xJust>");
    expect(() => buildCancelEvent({ ...base, reason: "curta demais" })).toThrow("NFCE_CANCEL_REASON_INVALID");
    expect(() => buildCancelEvent({ ...base, reason: "x".repeat(256) })).toThrow("NFCE_CANCEL_REASON_INVALID");
    expect(buildCancelEvent({ ...base, reason: "x".repeat(15) }).xml).toContain(`<xJust>${"x".repeat(15)}</xJust>`);
    expect(buildCancelEvent({ ...base, reason: "x".repeat(255) }).xml).toContain(`<xJust>${"x".repeat(255)}</xJust>`);
    expect(() => buildCancelEvent({ ...base, protocol: "123" })).toThrow("NFCE_CANCEL_PROTOCOL_INVALID");
    expect(() => buildCancelEvent({ ...base, cnpj: OTHER_SYNTHETIC_CNPJ })).toThrow("NFCE_CANCEL_KEY_INVALID");
    expect(() => buildCancelEvent({ ...base, accessKey: "123" })).toThrow("NFCE_CANCEL_KEY_INVALID");
    expect(() => buildCancelEvent({ ...base, sequence: 0 })).toThrow("NFCE_CANCEL_SEQUENCE_INVALID");
    expect(() => buildCancelEvent({ ...base, environment: "sandbox" as never })).toThrow("NFCE_ENVIRONMENT_INVALID");
  });

  it("assina o evento, envia por NFeRecepcaoEvento4 e devolve o cancelamento registrado", async () => {
    respond(cancelResponse({ event: { accessKey: homologation.accessKey } }));
    const result = await sendCancelEvent(event.xml, certificate, "homologation");
    expect(result).toMatchObject({ outcome: "cancelled", statusCode: "135", protocol: "324260000000456", registeredAt: "2026-11-29T12:20:00-03:00" });
    expect(net.calls[0].options).toMatchObject({ hostname: "nfce-homologacao.svrs.rs.gov.br", path: "/ws/recepcaoevento/recepcaoevento4.asmx", method: "POST", rejectUnauthorized: true });
    const sent = /<envEvento xmlns="[^"]+" versao="1\.00"><idLote>\d{1,15}<\/idLote>(<evento .*<\/evento>)<\/envEvento>/.exec(net.calls[0].body);
    expect(sent).not.toBeNull();
    expect(net.calls[0].body.startsWith(`<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="${NFE}/wsdl/NFeRecepcaoEvento4"><envEvento `)).toBe(true);
    expect(sent![1]).toContain(`<Reference URI="#${event.eventId}">`);
    expect(sent![1].startsWith(event.xml.slice(0, -"</evento>".length))).toBe(true);
    if (result.outcome !== "cancelled") throw new Error("esperava cancelada");
    expect(result.procEventoXml).toContain(sent![1]);
  });

  it("envia exatamente o evento já assinado e gravado", async () => {
    const signedEvent = signCancelEvent(event.xml, certificate);
    respond(cancelResponse({ event: { accessKey: homologation.accessKey, cStat: "573", xMotivo: "Rejeicao: Duplicidade de Evento", nProt: null } }));
    expect(await sendCancelEvent(signedEvent, certificate, "homologation")).toMatchObject({ outcome: "cancelled", statusCode: "573", protocol: null });
    expect(net.calls[0].body).toContain(`</idLote>${signedEvent}</envEvento>`);
  });

  it("rejeição, falha de rede e pedidos que nem saem", async () => {
    respond(cancelResponse({ event: { accessKey: homologation.accessKey, cStat: "501", xMotivo: "Rejeicao: Pedido de Cancelamento intempestivo", nProt: null } }));
    expect(await sendCancelEvent(event.xml, certificate, "homologation")).toMatchObject({ outcome: "rejected", statusCode: "501" });
    net.behavior = { kind: "error", code: "ECONNRESET" };
    expect(await sendCancelEvent(event.xml, certificate, "homologation")).toMatchObject({ outcome: "unknown", reason: "network" });
    net.calls.length = 0;
    const signedEvent = signCancelEvent(event.xml, certificate);
    await notTransmitted(() => sendCancelEvent(event.xml, certificate, "production"), "NFCE_ENVIRONMENT_MISMATCH");
    await notTransmitted(() => sendCancelEvent(signedEvent.replace("conta errada", "conta certa "), certificate, "homologation"), "NFCE_SIGNATURE_INVALID");
    await notTransmitted(() => sendCancelEvent(signedEvent, syntheticNfceCertificate(), "homologation"), "NFCE_SIGNATURE_INVALID");
    await notTransmitted(() => sendCancelEvent("<evento/>", certificate, "homologation"), "NFCE_EVENT_INVALID");
    await notTransmitted(() => sendCancelEvent(homologation.signedXml, certificate, "homologation"), "NFCE_EVENT_INVALID");
    await notTransmitted(() => sendCancelEvent(event.xml, { ...certificate, passphrase: "errada" }, "homologation"), "NFCE_CERTIFICATE_INVALID");
  });
});
