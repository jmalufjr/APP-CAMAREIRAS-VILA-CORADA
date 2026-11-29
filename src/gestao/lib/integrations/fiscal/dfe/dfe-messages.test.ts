import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { distributionMessage, isZeroNsu, parseDistributionResponse } from "./dfe-messages";
import { createDfeSoapRequest, soapContentType, soapEnvelope } from "./dfe-transport.server";
import { COMPANY, accessKey, distributionSoap, nsu, resNFe, zip } from "./dfe.test-fixture";

const KEY = accessKey("55", 9);

describe("mensagens da distribuição", () => {
  it("NF-e: distNSU, consNSU e consChNFe na versão 1.01, produção e UF 24", () => {
    expect(distributionMessage("nfe", COMPANY, { kind: "distNSU", ultNsu: "42" })).toBe(
      `<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>1</tpAmb><cUFAutor>24</cUFAutor><CNPJ>${COMPANY}</CNPJ>`
      + "<distNSU><ultNSU>000000000000042</ultNSU></distNSU></distDFeInt>");
    expect(distributionMessage("nfe", COMPANY, { kind: "consNSU", nsu: nsu(7) })).toContain("<consNSU><NSU>000000000000007</NSU></consNSU>");
    expect(distributionMessage("nfe", COMPANY, { kind: "consChNFe", accessKey: KEY })).toContain(`<consChNFe><chNFe>${KEY}</chNFe></consChNFe>`);
  });

  it("CT-e: versão 1.00 no namespace do CT-e e sem consulta por chave", () => {
    expect(distributionMessage("cte", COMPANY, { kind: "distNSU", ultNsu: nsu(0) })).toBe(
      `<distDFeInt xmlns="http://www.portalfiscal.inf.br/cte" versao="1.00"><tpAmb>1</tpAmb><cUFAutor>24</cUFAutor><CNPJ>${COMPANY}</CNPJ>`
      + "<distNSU><ultNSU>000000000000000</ultNSU></distNSU></distDFeInt>");
    expect(() => distributionMessage("cte", COMPANY, { kind: "consChNFe", accessKey: KEY })).toThrow("DFE_QUERY_UNSUPPORTED");
  });

  it("recusa CNPJ, NSU e chave fora do formato (nada de texto livre dentro do XML)", () => {
    expect(() => distributionMessage("nfe", "1", { kind: "distNSU", ultNsu: "0" })).toThrow("DFE_COMPANY_INVALID");
    expect(() => distributionMessage("nfe", COMPANY, { kind: "distNSU", ultNsu: "1</ultNSU>" })).toThrow("DFE_NSU_INVALID");
    expect(() => distributionMessage("nfe", COMPANY, { kind: "consChNFe", accessKey: "123" })).toThrow("DFE_ACCESS_KEY_INVALID");
    expect(() => distributionMessage("nfse" as never, COMPANY, { kind: "distNSU", ultNsu: "0" })).toThrow("DFE_SOURCE_INVALID");
  });
});

describe("resposta da distribuição", () => {
  it("lê cStat, NSUs e os documentos compactados", () => {
    const answer = parseDistributionResponse(distributionSoap("nfe", { status: "138", ult: 50, max: 120, reason: "Documento localizado",
      documents: [{ nsu: 49, schema: "resNFe_v1.01.xsd", xml: resNFe(KEY) }, { nsu: 50, schema: "resNFe_v1.01.xsd", xml: resNFe(KEY) }] }));
    expect(answer).toMatchObject({ statusCode: "138", reason: "Documento localizado", ultNsu: nsu(50), maxNsu: nsu(120) });
    expect(answer.documents).toEqual([
      { nsu: nsu(49), schema: "resNFe_v1.01.xsd", base64: zip(resNFe(KEY)) },
      { nsu: nsu(50), schema: "resNFe_v1.01.xsd", base64: zip(resNFe(KEY)) },
    ]);
  });

  it("137 e 656 vêm sem documentos; o CT-e usa o próprio namespace", () => {
    expect(parseDistributionResponse(distributionSoap("cte", { status: "137", ult: 10, max: 10 })))
      .toEqual({ statusCode: "137", reason: "Resposta sintetica", ultNsu: nsu(10), maxNsu: nsu(10), documents: [] });
    const overuse = parseDistributionResponse(distributionSoap("nfe", { status: "656", ult: 180 }));
    expect(overuse).toMatchObject({ statusCode: "656", ultNsu: nsu(180), maxNsu: nsu(0), documents: [] });
    expect(isZeroNsu(overuse.maxNsu)).toBe(true);
  });

  it("resposta sem retorno, de homologação, com DTD ou com documento sem NSU é recusada", () => {
    expect(() => parseDistributionResponse("<a/>")).toThrow("DFE_RESPONSE_INVALID");
    expect(() => parseDistributionResponse("não é xml")).toThrow("DFE_RESPONSE_INVALID");
    expect(() => parseDistributionResponse("<Envelope><Body><Fault><Reason>x</Reason></Fault></Body></Envelope>")).toThrow("DFE_SOAP_FAULT");
    expect(() => parseDistributionResponse(distributionSoap("nfe", { status: "138" }).replace("<tpAmb>1</tpAmb>", "<tpAmb>2</tpAmb>"))).toThrow("DFE_ENVIRONMENT_MISMATCH");
    expect(() => parseDistributionResponse(`<!DOCTYPE a>${distributionSoap("nfe", { status: "137" })}`)).toThrow("DFE_RESPONSE_INVALID");
    const withoutNsu = distributionSoap("nfe", { status: "138", ult: 1, max: 1, documents: [{ nsu: 1, schema: "resNFe_v1.01.xsd", xml: resNFe(KEY) }] })
      .replace(`NSU="${nsu(1)}"`, "NSU=\"\"");
    expect(() => parseDistributionResponse(withoutNsu)).toThrow("DFE_RESPONSE_INVALID");
  });
});

describe("envelope SOAP 1.2", () => {
  const message = distributionMessage("nfe", COMPANY, { kind: "distNSU", ultNsu: "0" });

  it("cada serviço tem o próprio corpo e a ação vai no Content-Type", () => {
    const nfe = soapEnvelope("nfeDistribution", message);
    expect(nfe.startsWith("<?xml version=\"1.0\" encoding=\"utf-8\"?><soap12:Envelope xmlns:soap12=\"http://www.w3.org/2003/05/soap-envelope\"><soap12:Body>")).toBe(true);
    expect(nfe).toContain(`<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg>${message}</nfeDadosMsg></nfeDistDFeInteresse>`);
    expect(soapEnvelope("cteDistribution", message)).toContain(`<cteDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe"><cteDadosMsg>${message}</cteDadosMsg></cteDistDFeInteresse>`);
    expect(soapEnvelope("nfeEvent", "<envEvento/>")).toContain("<soap12:Body><nfeDadosMsg xmlns=\"http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4\"><envEvento/></nfeDadosMsg></soap12:Body>");
    expect(soapContentType("nfeDistribution")).toBe("application/soap+xml; charset=utf-8; action=\"http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse\"");
    expect(soapContentType("cteDistribution")).toContain("action=\"http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe/cteDistDFeInteresse\"");
  });

  it("falha fechado sem certificado, com serviço desconhecido ou mensagem que não é XML simples", () => {
    expect(() => createDfeSoapRequest({ certificatePem: "", chainPem: "", keyPem: "", validTo: "" })).toThrow("DFE_CERTIFICATE_UNCONFIGURED");
    expect(() => soapEnvelope("outro" as never, message)).toThrow("DFE_SERVICE_INVALID");
    expect(() => soapEnvelope("nfeDistribution", "texto")).toThrow("DFE_MESSAGE_INVALID");
    expect(() => soapEnvelope("nfeDistribution", "<!DOCTYPE a><a/>")).toThrow("DFE_MESSAGE_INVALID");
  });
});
