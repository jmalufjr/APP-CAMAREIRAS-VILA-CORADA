import { EventEmitter } from "node:events";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/** A SEFAZ falsa responde a consulta com 217, depois autoriza o que recebeu e, por fim, registra o cancelamento. */
const net = vi.hoisted(() => ({ bodies: [] as string[], answer: (() => "") as (body: string) => string }));
vi.mock("node:https", () => {
  const request = (_options: unknown, onResponse: (response: EventEmitter & { statusCode?: number }) => void) => {
    const req = new EventEmitter() as EventEmitter & { end: (body?: Buffer) => void; destroy: () => void };
    req.destroy = () => undefined;
    req.end = body => {
      const text = body ? body.toString("utf8") : "";
      net.bodies.push(text);
      setImmediate(() => {
        const response = new EventEmitter() as EventEmitter & { statusCode?: number };
        response.statusCode = 200;
        onResponse(response);
        response.emit("data", Buffer.from(net.answer(text), "utf8"));
        response.emit("end");
        response.emit("close");
      });
    };
    return req;
  };
  return { request, default: { request } };
});

import * as nfce from "./index";
import type { NfceCore } from "./types";
import { SYNTHETIC_CNPJ } from "../certificate.test-fixture";
import { SYNTHETIC_CPF, URL_CHAVE, authorizationResponse, buildInput, cancelResponse, queryResponse, syntheticNfceCertificate } from "./nfce.test-fixture";

const CORE_FUNCTIONS: (keyof NfceCore)[] = ["buildAccessKey", "buildNfceXml", "signNfceXml", "buildQrCodeUrl", "appendSupplement", "authorizeNfce", "queryNfceProtocol", "nfceServiceStatus",
  "buildCancelEvent", "sendCancelEvent", "parseAuthorizationResponse", "parseProtocolQueryResponse", "parseServiceStatusResponse", "parseCancelResponse", "buildNfeProc", "parseDanfeNfce", "renderDanfeNfcePdf"];

describe("API do núcleo NFC-e", () => {
  it("exporta as 17 funções do contrato, soltas e no objeto nfceCore", () => {
    expect(Object.keys(nfce.nfceCore).sort()).toEqual([...CORE_FUNCTIONS].sort());
    for (const name of CORE_FUNCTIONS) {
      expect(typeof nfce[name], name).toBe("function");
      expect(nfce.nfceCore[name], name).toBe(nfce[name]);
    }
  });

  it("percorre o fluxo inteiro: montar, assinar, gravar, consultar, autorizar, guardar, imprimir e cancelar", async () => {
    const certificate = syntheticNfceCertificate();
    const input = buildInput({ consumerCpf: SYNTHETIC_CPF, additionalInfo: "Reserva AB12C" });

    // 1. Passo a passo do contrato, igual ao atalho buildSignedNfce.
    const { xml, accessKey } = nfce.buildNfceXml(input);
    const qrCode = nfce.buildQrCodeUrl({ accessKey, environment: input.environment, qr: input.qr });
    const signedXml = nfce.appendSupplement(nfce.signNfceXml(xml, certificate), { qrCode, urlChave: URL_CHAVE });
    expect(nfce.verifyNfceSignature(signedXml)).toBe(true);
    expect(nfce.buildSignedNfce(input, certificate)).toMatchObject({ accessKey, qrCodeUrl: qrCode });
    expect(accessKey).toBe(nfce.buildAccessKey({ cUF: "24", issuedAt: input.issuedAt, cnpj: SYNTHETIC_CNPJ, model: "65", series: 1, number: 7, tpEmis: "1", cNF: "48291735" }));

    // 2. Resposta incerta: consulta pela chave diz que não consta (217).
    net.answer = () => queryResponse({ cStat: "217", xMotivo: "Rejeicao: NF-e nao consta na base de dados da SEFAZ" });
    expect(await nfce.queryNfceProtocol(accessKey, certificate, "homologation")).toMatchObject({ outcome: "absent" });

    // 3. Autorização: a SEFAZ falsa devolve o digest do que realmente recebeu.
    net.answer = body => authorizationResponse({ prot: { accessKey, digVal: /<DigestValue>([^<]+)<\/DigestValue>/.exec(body)![1] } });
    const authorization = await nfce.authorizeNfce(signedXml, certificate, "homologation");
    if (authorization.outcome !== "authorized") throw new Error(`esperava autorizada: ${JSON.stringify(authorization)}`);
    expect(net.bodies[1]).toContain(signedXml);
    expect(authorization.nfeProcXml).toContain(signedXml);

    // 4. Guarda e impressão a partir do nfeProc.
    const data = nfce.parseDanfeNfce(authorization.nfeProcXml);
    expect(data).toMatchObject({ accessKey, protocol: authorization.protocol, totalCents: 16170, consumerCpf: SYNTHETIC_CPF, additionalInfo: "Reserva AB12C" });
    const pdf = await PDFDocument.load(await nfce.renderDanfeNfcePdf(authorization.nfeProcXml));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getSubject()).toContain(accessKey);

    // 5. Cancelamento com o protocolo da autorização.
    const event = nfce.buildCancelEvent({ environment: "homologation", cnpj: SYNTHETIC_CNPJ, accessKey, protocol: authorization.protocol, reason: "Consumo lançado na conta errada", occurredAt: new Date("2026-11-29T15:10:00Z") });
    const signedEvent = nfce.signCancelEvent(event.xml, certificate);
    net.answer = () => cancelResponse({ event: { accessKey } });
    const cancellation = await nfce.sendCancelEvent(signedEvent, certificate, "homologation");
    expect(cancellation).toMatchObject({ outcome: "cancelled", statusCode: "135" });
    expect(net.bodies[2]).toContain(signedEvent);
    expect(net.bodies).toHaveLength(3);
  });
});
