import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { SYNTHETIC_CNPJ } from "../certificate.test-fixture";
import { buildCancelEvent } from "./cancel-event";
import { buildNfeProc, parseAuthorizationResponse, parseCancelResponse, parseProtocolQueryResponse, parseProtocolQueryResponseFor, parseServiceStatusResponse } from "./responses";
import { buildSignedNfce, signCancelEvent } from "./service.server";
import { signatureDigestValue, verifyNfceSignature } from "./signature.server";
import { NFE, authorizationResponse, buildInput, cancelResponse, protNFe, queryResponse, retEvento, soap, statusResponse, syntheticNfceCertificate } from "./nfce.test-fixture";

const certificate = syntheticNfceCertificate();
const { signedXml, accessKey } = buildSignedNfce(buildInput(), certificate);
const digVal = signatureDigestValue(signedXml);
const otherKey = buildSignedNfce(buildInput({ number: 8 }), certificate).accessKey;

describe("resposta da autorização (NFeAutorizacao4 síncrono)", () => {
  it("autoriza com cStat 100 em protNFe/infProt e monta o nfeProc de guarda", () => {
    const response = authorizationResponse({ prot: { accessKey, digVal } });
    const result = parseAuthorizationResponse(response, accessKey, signedXml);
    expect(result).toMatchObject({ outcome: "authorized", accessKey, protocol: "324260000000123", receivedAt: "2026-11-29T12:00:04-03:00", statusCode: "100", message: "Autorizado o uso da NF-e", responseXml: response });
    if (result.outcome !== "authorized") throw new Error("esperava autorizada");
    expect(result.protNFeXml).toContain(`<chNFe>${accessKey}</chNFe>`);
    // Fora da resposta, o protNFe carrega o próprio namespace para poder entrar no nfeProc.
    expect(result.protNFeXml.startsWith(`<protNFe versao="4.00" xmlns="${NFE}"><infProt>`)).toBe(true);
    expect(result.protNFeXml.endsWith("</infProt></protNFe>")).toBe(true);
    expect(result.nfeProcXml).toBe(`<nfeProc xmlns="${NFE}" versao="4.00">${signedXml}${result.protNFeXml}</nfeProc>`);
    // A NFe dentro do nfeProc continua com a assinatura válida.
    const inner = result.nfeProcXml.slice(result.nfeProcXml.indexOf("<NFe "), result.nfeProcXml.indexOf("</NFe>") + 6);
    expect(inner).toBe(signedXml);
    expect(verifyNfceSignature(inner)).toBe(true);
  });

  it("trata 150 (autorizado fora de prazo) como autorizada", () => {
    const result = parseAuthorizationResponse(authorizationResponse({ prot: { accessKey, digVal, cStat: "150", xMotivo: "Autorizado o uso da NF-e, autorizacao fora de prazo" } }), accessKey, signedXml);
    expect(result).toMatchObject({ outcome: "authorized", statusCode: "150" });
  });

  it("lê a rejeição em infProt, nunca o 104 do lote, e guarda código e motivo", () => {
    const xMotivo = "Rejeicao: Endereco do site da UF da Consulta por chave de acesso diverge do previsto";
    const result = parseAuthorizationResponse(authorizationResponse({ prot: { accessKey, cStat: "878", xMotivo, nProt: null } }), accessKey, signedXml);
    expect(result).toMatchObject({ outcome: "rejected", statusCode: "878", message: xMotivo });
    expect(result).not.toHaveProperty("numberInUse");
    for (const cStat of ["301", "302", "610", "539"]) {
      expect(parseAuthorizationResponse(authorizationResponse({ prot: { accessKey, cStat, xMotivo: "Rejeicao sintetica", nProt: null } }), accessKey, signedXml)).toMatchObject({ outcome: "rejected", statusCode: cStat });
    }
  });

  it("204 (a mesma chave já está na SEFAZ) vira incerto: só a consulta resolve", () => {
    const result = parseAuthorizationResponse(authorizationResponse({ prot: { accessKey, cStat: "204", xMotivo: "Rejeicao: Duplicidade de NF-e [nRec:241000000000001]", nProt: null } }), accessKey, signedXml);
    expect(result).toMatchObject({ outcome: "unknown", reason: "duplicate", statusCode: "204" });
    expect(parseAuthorizationResponse(authorizationResponse({ lot: { cStat: "204", xMotivo: "Rejeicao: Duplicidade de NF-e" } }), accessKey, signedXml)).toMatchObject({ outcome: "unknown", reason: "duplicate" });
  });

  it("539 (número já usado por outra chave) rejeita e avisa que o número não pode ser liberado", () => {
    const xMotivo = `Rejeicao: Duplicidade de NF-e, com diferenca na Chave de Acesso [chNFe:${otherKey}][nRec:241000000000002]`;
    const result = parseAuthorizationResponse(authorizationResponse({ prot: { accessKey, cStat: "539", xMotivo, nProt: null } }), accessKey, signedXml);
    expect(result).toMatchObject({ outcome: "rejected", statusCode: "539", numberInUse: true, message: xMotivo });
  });

  it("108 e 109 (serviço parado) viram incerto por indisponibilidade", () => {
    for (const cStat of ["108", "109"]) {
      expect(parseAuthorizationResponse(authorizationResponse({ lot: { cStat, xMotivo: "Servico Paralisado" } }), accessKey, signedXml)).toMatchObject({ outcome: "unknown", reason: "service_unavailable", statusCode: cStat, message: "Servico Paralisado" });
    }
  });

  it("rejeição do lote inteiro (sem protNFe) é rejeição com o código do lote", () => {
    const result = parseAuthorizationResponse(authorizationResponse({ lot: { cStat: "225", xMotivo: "Rejeicao: Falha no Schema XML do lote de NFe" } }), accessKey, signedXml);
    expect(result).toMatchObject({ outcome: "rejected", statusCode: "225", message: "Rejeicao: Falha no Schema XML do lote de NFe" });
  });

  it("lote recebido, em processamento ou erro não catalogado não conclui nada", () => {
    for (const cStat of ["103", "105", "999"]) {
      expect(parseAuthorizationResponse(authorizationResponse({ lot: { cStat, xMotivo: "Lote recebido com sucesso" } }), accessKey, signedXml)).toMatchObject({ outcome: "unknown", reason: "invalid_response", statusCode: cStat });
    }
    expect(parseAuthorizationResponse(authorizationResponse({}), accessKey, signedXml)).toMatchObject({ outcome: "unknown", reason: "invalid_response", statusCode: "104" });
  });

  it("nunca autoriza resposta de outra nota, de outro ambiente, sem protocolo ou com conteúdo diferente do assinado", () => {
    const cases = [
      authorizationResponse({ prot: { accessKey: otherKey, digVal } }),
      authorizationResponse({ tpAmb: "1", prot: { accessKey, digVal } }),
      authorizationResponse({ prot: { accessKey, digVal, tpAmb: "1" } }),
      authorizationResponse({ prot: { accessKey, digVal, nProt: null } }),
      authorizationResponse({ prot: { accessKey, digVal, nProt: "123" } }),
      authorizationResponse({ prot: { accessKey, digVal, dhRecbto: "ontem" } }),
      authorizationResponse({ prot: { accessKey, digVal: "AAAAAAAAAAAAAAAAAAAAAAAAAAA=" } }),
      authorizationResponse({ prot: { accessKey, digVal } }).replace("</retEnviNFe>", `${protNFe({ accessKey, digVal })}</retEnviNFe>`),
      authorizationResponse({ lot: { cStat: "100", xMotivo: "Autorizado o uso da NF-e" } }),
    ];
    for (const response of cases) {
      const result = parseAuthorizationResponse(response, accessKey, signedXml);
      expect(result.outcome, response.slice(-400)).toBe("unknown");
      expect(result).toMatchObject({ reason: "invalid_response", responseXml: response });
    }
    // A chave esperada tem de ser a da nota enviada.
    expect(parseAuthorizationResponse(authorizationResponse({ prot: { accessKey: otherKey, digVal } }), otherKey, signedXml)).toMatchObject({ outcome: "unknown", reason: "invalid_response" });
  });

  it("não lança com resposta vazia, HTML, DTD, XML quebrado ou SOAP Fault", () => {
    const fault = `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><soap:Fault><soap:Code><soap:Value>soap:Receiver</soap:Value></soap:Code><soap:Reason><soap:Text xml:lang="en">Server was unable to process request</soap:Text></soap:Reason></soap:Fault></soap:Body></soap:Envelope>`;
    for (const response of ["", "   ", "<html><body>502 Bad Gateway</body></html>", "<retEnviNFe", `<!DOCTYPE x [<!ENTITY a "b">]>${authorizationResponse({ prot: { accessKey, digVal } })}`, fault, "x".repeat(2_000_001)]) {
      const result = parseAuthorizationResponse(response, accessKey, signedXml);
      expect(result).toMatchObject({ outcome: "unknown", reason: "invalid_response", statusCode: null });
    }
    expect(parseAuthorizationResponse(fault, accessKey, signedXml).message).toContain("Server was unable to process request");
    expect(parseAuthorizationResponse(undefined as never, accessKey, signedXml)).toMatchObject({ outcome: "unknown", responseXml: null });
    expect(parseAuthorizationResponse(authorizationResponse({ prot: { accessKey, digVal } }), accessKey, "<NFe/>")).toMatchObject({ outcome: "unknown", reason: "invalid_response" });
  });
});

describe("resposta da consulta de protocolo (NFeConsultaProtocolo4)", () => {
  it("100: autorizada, com o protNFe para montar o nfeProc", () => {
    const response = queryResponse({ accessKey, cStat: "100", xMotivo: "Autorizado o uso da NF-e", prot: { accessKey, digVal } });
    const result = parseProtocolQueryResponse(response, accessKey);
    expect(result).toMatchObject({ outcome: "authorized", accessKey, protocol: "324260000000123", receivedAt: "2026-11-29T12:00:04-03:00", statusCode: "100", responseXml: response });
    if (result.outcome !== "authorized") throw new Error("esperava autorizada");
    const proc = buildNfeProc(signedXml, result.protNFeXml);
    expect(proc.startsWith(`<nfeProc xmlns="${NFE}" versao="4.00"><NFe `)).toBe(true);
    expect(proc.endsWith("</protNFe></nfeProc>")).toBe(true);
  });

  it("217: a nota não consta — a única resposta que permite liberar o número", () => {
    const response = queryResponse({ cStat: "217", xMotivo: "Rejeicao: NF-e nao consta na base de dados da SEFAZ" });
    expect(parseProtocolQueryResponse(response, accessKey)).toEqual({ outcome: "absent", statusCode: "217", message: "Rejeicao: NF-e nao consta na base de dados da SEFAZ", responseXml: response });
    expect(parseProtocolQueryResponseFor(response, accessKey, "2")).toMatchObject({ outcome: "absent" });
    expect(parseProtocolQueryResponse(queryResponse({ accessKey, cStat: "217", xMotivo: "Rejeicao: NF-e nao consta" }), accessKey)).toMatchObject({ outcome: "absent" });
    // 217 de outro ambiente, de outra chave ou acompanhado de protocolo não libera nada.
    expect(parseProtocolQueryResponseFor(response, accessKey, "1")).toMatchObject({ outcome: "unknown", reason: "invalid_response", statusCode: "217" });
    expect(parseProtocolQueryResponse(queryResponse({ accessKey: otherKey, cStat: "217", xMotivo: "x" }), accessKey)).toMatchObject({ outcome: "unknown" });
    expect(parseProtocolQueryResponse(queryResponse({ cStat: "217", xMotivo: "x", prot: { accessKey, digVal } }), accessKey)).toMatchObject({ outcome: "unknown" });
  });

  it("101: cancelada, com protocolo e data do evento de cancelamento", () => {
    const event = buildCancelEvent({ environment: "homologation", cnpj: SYNTHETIC_CNPJ, accessKey, protocol: "324260000000123", reason: "Consumo lançado na conta errada", occurredAt: new Date("2026-11-29T15:10:00Z") });
    const proc = `<procEventoNFe versao="1.00">${signCancelEvent(event.xml, certificate).replace(` xmlns="${NFE}"`, "")}${retEvento({ accessKey })}</procEventoNFe>`;
    const response = queryResponse({ accessKey, cStat: "101", xMotivo: "Cancelamento de NF-e homologado", prot: { accessKey, digVal }, extra: proc });
    const result = parseProtocolQueryResponse(response, accessKey);
    expect(result).toMatchObject({ outcome: "cancelled", accessKey, protocol: "324260000000123", statusCode: "101",
      cancellation: { protocol: "324260000000456", registeredAt: "2026-11-29T12:20:00-03:00" } });
    if (result.outcome !== "cancelled") throw new Error("esperava cancelada");
    expect(result.cancellation.procEventoXml).toContain("<tpEvento>110111</tpEvento>");
    expect(result.protNFeXml).toContain(accessKey);
    // Sem o evento na resposta, continua cancelada, só que sem os detalhes.
    expect(parseProtocolQueryResponse(queryResponse({ accessKey, cStat: "101", xMotivo: "Cancelamento de NF-e homologado" }), accessKey)).toMatchObject({
      outcome: "cancelled", protocol: null, protNFeXml: null, cancellation: { protocol: null, registeredAt: null, procEventoXml: null } });
    expect(parseProtocolQueryResponse(queryResponse({ accessKey, cStat: "155", xMotivo: "Cancelamento homologado fora de prazo" }), accessKey)).toMatchObject({ outcome: "cancelled", statusCode: "155" });
  });

  it("denegada, serviço parado e qualquer outra situação", () => {
    for (const cStat of ["110", "205", "301", "302", "303"]) {
      expect(parseProtocolQueryResponse(queryResponse({ accessKey, cStat, xMotivo: "Uso Denegado" }), accessKey)).toMatchObject({ outcome: "denied", statusCode: cStat, message: "Uso Denegado" });
    }
    expect(parseProtocolQueryResponse(queryResponse({ cStat: "108", xMotivo: "Servico Paralisado Momentaneamente" }), accessKey)).toMatchObject({ outcome: "unknown", reason: "service_unavailable", statusCode: "108" });
    expect(parseProtocolQueryResponse(queryResponse({ cStat: "656", xMotivo: "Rejeicao: Consumo Indevido" }), accessKey)).toMatchObject({ outcome: "unknown", reason: "invalid_response", statusCode: "656", message: "Rejeicao: Consumo Indevido" });
    expect(parseProtocolQueryResponse("<html/>", accessKey)).toMatchObject({ outcome: "unknown", reason: "invalid_response", statusCode: null });
    expect(parseProtocolQueryResponse(queryResponse({ cStat: "217", xMotivo: "x" }), "123")).toMatchObject({ outcome: "unknown" });
  });

  it("não aceita 'autorizada' sem protocolo desta chave", () => {
    for (const response of [
      queryResponse({ accessKey, cStat: "100", xMotivo: "Autorizado o uso da NF-e" }),
      queryResponse({ accessKey, cStat: "100", xMotivo: "Autorizado o uso da NF-e", prot: { accessKey: otherKey } }),
      queryResponse({ accessKey, cStat: "100", xMotivo: "Autorizado o uso da NF-e", prot: { accessKey, cStat: "217" } }),
      queryResponse({ accessKey, cStat: "100", xMotivo: "Autorizado o uso da NF-e", prot: { accessKey, nProt: null } }),
    ]) expect(parseProtocolQueryResponse(response, accessKey)).toMatchObject({ outcome: "unknown", reason: "invalid_response", statusCode: "100" });
    expect(parseProtocolQueryResponseFor(queryResponse({ accessKey, cStat: "100", xMotivo: "x", prot: { accessKey, tpAmb: "1" } }), accessKey, "2")).toMatchObject({ outcome: "unknown" });
  });
});

describe("resposta do status do serviço (NFeStatusServico4)", () => {
  it("107 em operação, 108 e 109 parado, e confere o ambiente", () => {
    expect(parseServiceStatusResponse(statusResponse("107", "Servico em Operacao"), "homologation")).toMatchObject({ environment: "homologation", state: "online", statusCode: "107", message: "Servico em Operacao" });
    expect(parseServiceStatusResponse(statusResponse("107", "Servico em Operacao", "1"), "production")).toMatchObject({ environment: "production", state: "online" });
    expect(parseServiceStatusResponse(statusResponse("108", "Servico Paralisado Momentaneamente"), "homologation")).toMatchObject({ state: "paused", statusCode: "108" });
    expect(parseServiceStatusResponse(statusResponse("109", "Servico Paralisado sem Previsao"), "homologation")).toMatchObject({ state: "offline", statusCode: "109" });
    expect(parseServiceStatusResponse(statusResponse("107", "Servico em Operacao", "1"), "homologation")).toMatchObject({ state: "unreachable", statusCode: "107" });
    expect(parseServiceStatusResponse(statusResponse("999", "Erro nao catalogado"), "homologation")).toMatchObject({ state: "unreachable", statusCode: "999" });
    const broken = parseServiceStatusResponse("<html/>", "production");
    expect(broken).toMatchObject({ environment: "production", state: "unreachable", statusCode: null });
    expect(Number.isNaN(Date.parse(broken.checkedAt))).toBe(false);
  });
});

describe("resposta do evento de cancelamento (NFeRecepcaoEvento4)", () => {
  const event = buildCancelEvent({ environment: "homologation", cnpj: SYNTHETIC_CNPJ, accessKey, protocol: "324260000000123", reason: "Consumo lançado na conta errada", occurredAt: new Date("2026-11-29T15:10:00Z") });
  const signedEvent = signCancelEvent(event.xml, certificate);

  it("135 e 155 registram o cancelamento e montam o procEventoNFe", () => {
    const response = cancelResponse({ event: { accessKey } });
    const result = parseCancelResponse(response, accessKey, signedEvent);
    expect(result).toMatchObject({ outcome: "cancelled", statusCode: "135", protocol: "324260000000456", registeredAt: "2026-11-29T12:20:00-03:00", responseXml: response });
    if (result.outcome !== "cancelled") throw new Error("esperava cancelada");
    expect(result.procEventoXml!.startsWith(`<procEventoNFe xmlns="${NFE}" versao="1.00">${signedEvent}<retEvento `)).toBe(true);
    expect(result.procEventoXml!.endsWith("</retEvento></procEventoNFe>")).toBe(true);
    expect(parseCancelResponse(cancelResponse({ event: { accessKey, cStat: "155", xMotivo: "Cancelamento homologado fora de prazo" } }), accessKey, signedEvent)).toMatchObject({ outcome: "cancelled", statusCode: "155" });
  });

  it("573 (evento duplicado) conta como já cancelada, sem protocolo", () => {
    const result = parseCancelResponse(cancelResponse({ event: { accessKey, cStat: "573", xMotivo: "Rejeicao: Duplicidade de Evento", nProt: null } }), accessKey, signedEvent);
    expect(result).toMatchObject({ outcome: "cancelled", statusCode: "573", protocol: null, registeredAt: null, procEventoXml: null });
  });

  it("rejeição do evento ou do lote devolve código e motivo", () => {
    expect(parseCancelResponse(cancelResponse({ event: { accessKey, cStat: "501", xMotivo: "Rejeicao: Pedido de Cancelamento intempestivo (NF-e autorizada a mais de 7 dias)", nProt: null } }), accessKey, signedEvent))
      .toMatchObject({ outcome: "rejected", statusCode: "501", message: "Rejeicao: Pedido de Cancelamento intempestivo (NF-e autorizada a mais de 7 dias)" });
    expect(parseCancelResponse(cancelResponse({ lot: { cStat: "215", xMotivo: "Rejeicao: Falha no schema XML" } }), accessKey, signedEvent)).toMatchObject({ outcome: "rejected", statusCode: "215" });
  });

  it("sem conclusão: serviço parado, outra nota, outro ambiente, resposta incompleta ou ilegível", () => {
    expect(parseCancelResponse(cancelResponse({ lot: { cStat: "108", xMotivo: "Servico Paralisado" } }), accessKey, signedEvent)).toMatchObject({ outcome: "unknown", reason: "service_unavailable" });
    for (const response of [
      cancelResponse({ event: { accessKey: otherKey } }),
      cancelResponse({ tpAmb: "1", event: { accessKey } }),
      cancelResponse({}),
      cancelResponse({ event: { accessKey, nProt: null } }),
      soap("<nada/>"),
      "",
    ]) expect(parseCancelResponse(response, accessKey, signedEvent)).toMatchObject({ outcome: "unknown", reason: "invalid_response" });
    expect(parseCancelResponse(cancelResponse({ event: { accessKey: otherKey } }), otherKey, signedEvent)).toMatchObject({ outcome: "unknown" });
  });
});

describe("nfeProc", () => {
  const prot = (options: Partial<Parameters<typeof protNFe>[0]> = {}) => protNFe({ accessKey, digVal, ...options }).replace("<protNFe ", `<protNFe xmlns="${NFE}" `);

  it("junta a NFe assinada intacta e o protNFe", () => {
    const proc = buildNfeProc(`<?xml version="1.0" encoding="UTF-8"?>${signedXml}`, `<?xml version="1.0"?>${prot()}`);
    expect(proc).toBe(`<nfeProc xmlns="${NFE}" versao="4.00">${signedXml}${prot()}</nfeProc>`);
    expect(proc).not.toContain("<?xml");
  });

  it("recusa protocolo de outra nota, de outro ambiente, não autorizado ou com digest diferente", () => {
    expect(() => buildNfeProc(signedXml, prot({ accessKey: otherKey }))).toThrow("NFCE_PROC_MISMATCH");
    expect(() => buildNfeProc(signedXml, prot({ tpAmb: "1" }))).toThrow("NFCE_PROC_MISMATCH");
    expect(() => buildNfeProc(signedXml, prot({ cStat: "878" }))).toThrow("NFCE_PROC_MISMATCH");
    expect(() => buildNfeProc(signedXml, prot({ digVal: "AAAAAAAAAAAAAAAAAAAAAAAAAAA=" }))).toThrow("NFCE_PROC_MISMATCH");
    expect(() => buildNfeProc(signedXml, prot({ nProt: null }))).toThrow("NFCE_PROC_MISMATCH");
    expect(() => buildNfeProc(signedXml, "<outro/>")).toThrow("NFCE_PROC_INVALID");
    expect(() => buildNfeProc("<NFe/>", prot())).toThrow("NFCE_PROC_INVALID");
    expect(() => buildNfeProc(signedXml, `<!DOCTYPE x>${prot()}`)).toThrow("NFCE_PROC_INVALID");
  });
});
