import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { SYNTHETIC_CNPJ } from "./certificate.test-fixture";
import { accountantCatalog } from "./nfce-accountant-catalog";
import { parseNfceEmitter } from "./nfce-config.server";
import { loadNfceCore } from "./nfce-core.server";
import { classifyNfceItem, groupNfceLines, nfceItemInputs, nfcePayment, nfcePaymentInputs, sealedNfceItems, type RawNfceLine } from "./nfce-items";
import { NFE, SYNTHETIC_CPF, URL_CHAVE, URL_QR, protNFe, syntheticNfceCertificate } from "./nfce/nfce.test-fixture";
import { verifyNfceSignature } from "./nfce/signature.server";
import { ACCOUNTANT_CATALOG_VERSION, productMapKey, type ConsumptionCategory, type ProductMapEntry } from "./notes-contract";

/**
 * Encaixe entre o serviço de emissão e o núcleo da NFC-e, SEM dublê do núcleo: o que o serviço monta a partir
 * da planilha contábil de verdade tem de ser aceito pelo núcleo de verdade (montar, assinar, QR Code, guardar e
 * imprimir). Nada é transmitido: nenhuma função de rede é chamada aqui. Empresa, produtos e CPF são sintéticos.
 */

/** Gerar o certificado de teste, assinar e desenhar o PDF pesam quando a suíte inteira roda em paralelo. */
const SLOW = 30_000;
const CATEGORY_BY_SECTION: Record<string, ConsumptionCategory> = { Frigobar: "minibar", "Bar da piscina": "pool_bar" };
const productId = (row: number) => `00000000-0000-4000-8000-${String(row).padStart(12, "0")}`;

/** Uma conta com um produto vinculado a CADA linha da planilha que a contabilidade já liberou. */
function accountFromCatalog() {
  const released = accountantCatalog.filter(product => !product.clarificationPending && product.ncm && product.cfop && CATEGORY_BY_SECTION[product.section]);
  const lines: RawNfceLine[] = released.map((product, index) => ({ category: CATEGORY_BY_SECTION[product.section], productId: productId(product.sourceRow),
    description: `Produto sintético ${product.sourceRow}`, quantity: (index % 3) + 1, unitPriceCents: 500 + index * 37 }));
  const links = new Map<string, ProductMapEntry>(released.map(product => {
    const category = CATEGORY_BY_SECTION[product.section];
    return [productMapKey(category, productId(product.sourceRow)), { category, productId: productId(product.sourceRow),
      catalogVersion: ACCOUNTANT_CATALOG_VERSION, catalogSourceRow: product.sourceRow, productName: `Produto sintético ${product.sourceRow}`,
      status: "approved", revision: 1, actor: "pessoa-sintetica", note: null, updatedAt: "2026-11-20T12:00:00Z" } satisfies ProductMapEntry];
  }));
  const items = groupNfceLines(lines).map(item => classifyNfceItem(item, links));
  return { released, items };
}

const emitterJson = JSON.stringify({ xNome: "EMPRESA SINTETICA DE HOSPEDAGEM LTDA", xFant: "Pousada Sintética", xLgr: "Rua das Gaivotas", nro: "100",
  xBairro: "Centro", cMun: "2400000", xMun: "MUNICIPIO SINTETICO", UF: "RN", CEP: "59000-000", IE: "20.000.000-0", CRT: 1, fone: "(84) 3000-0000" });

describe("serviço de emissão e núcleo da NFC-e juntos", () => {
  it("toda linha liberada da planilha contábil vira item aceito pelo núcleo, nos dois modos da taxa de serviço", async () => {
    const core = await loadNfceCore();
    const { released, items } = accountFromCatalog();
    expect(released.length).toBeGreaterThan(20);
    expect(items.flatMap(item => item.blocks)).toEqual([]);
    const { emitter, problems } = parseNfceEmitter(emitterJson, SYNTHETIC_CNPJ);
    expect(problems).toEqual([]);
    const certificate = syntheticNfceCertificate();
    const productsCents = items.reduce((sum, item) => sum + item.totalCents, 0);

    for (const [mode, feeCents] of [["excluded", 1234], ["voutro", 1234]] as const) {
      const sealed = sealedNfceItems(items, mode, feeCents);
      const amountCents = productsCents + (mode === "voutro" ? feeCents : 0);
      const built = core.buildNfceXml({ environment: "homologation", emitter: emitter!, series: 1, number: 12, issuedAt: new Date("2026-11-29T15:00:00Z"),
        items: nfceItemInputs(sealed), payments: nfcePaymentInputs(nfcePayment("pix"), amountCents), consumerCpf: SYNTHETIC_CPF,
        qr: { version: "3", urlQr: URL_QR }, urlChave: URL_CHAVE, softwareVersion: "VilaCoradaGestao-1" });
      expect(built.accessKey).toMatch(/^24\d{42}$/);
      expect(built.xml.match(/<det nItem=/g)).toHaveLength(items.length);

      // Os mesmos passos do serviço: assinar, montar o QR Code e acrescentar o bloco complementar.
      const signed = core.signNfceXml(built.xml, certificate);
      const digestValue = /<DigestValue>([^<]+)<\/DigestValue>/.exec(signed)?.[1];
      const qrCode = core.buildQrCodeUrl({ accessKey: built.accessKey, environment: "homologation", qr: { version: "3", urlQr: URL_QR }, ...(digestValue ? { digestValue } : {}) });
      const signedXml = core.appendSupplement(signed, { qrCode, urlChave: URL_CHAVE });
      // As conferências que o serviço faz antes de gravar e enviar.
      expect(/^\d{44}$/.test(built.accessKey) && signedXml.includes(`NFe${built.accessKey}`) && /<Signature[\s>]/.test(signedXml) && /<infNFeSupl[\s>]/.test(signedXml)).toBe(true);
      expect(verifyNfceSignature(signedXml)).toBe(true);

      // Guarda e impressão, como depois de uma consulta que confirma a autorização: o protocolo chega ao serviço
      // já com o endereço do leiaute declarado no próprio elemento, e o núcleo recusa o que não confere com a nota.
      const protocol = protNFe({ accessKey: built.accessKey, digVal: digestValue ?? null }).replace("<protNFe ", `<protNFe xmlns="${NFE}" `);
      expect(() => core.buildNfeProc(signedXml, protocol.replace(built.accessKey, built.accessKey.replace(/.$/, digit => String((Number(digit) + 1) % 10))))).toThrow("NFCE_PROC_MISMATCH");
      const nfeProc = core.buildNfeProc(signedXml, protocol);
      const danfe = core.parseDanfeNfce(nfeProc);
      expect(danfe).toMatchObject({ accessKey: built.accessKey, totalCents: amountCents, productsCents, otherCents: mode === "voutro" ? feeCents : 0,
        consumerCpf: SYNTHETIC_CPF, protocol: "324260000000123" });
      expect(danfe.items).toHaveLength(items.length);
      expect((await core.renderDanfeNfcePdf(nfeProc)).subarray(0, 4)).toEqual(new Uint8Array([37, 80, 68, 70]));
    }
  }, SLOW);

  it("toda forma de pagamento que o aplicativo registra tem código aceito pelo núcleo; a desconhecida fica bloqueada", async () => {
    const core = await loadNfceCore();
    const { items } = accountFromCatalog();
    const sealed = sealedNfceItems(items.slice(0, 2), "excluded", 0);
    const amountCents = sealed.reduce((sum, item) => sum + item.totalCents, 0);
    const { emitter } = parseNfceEmitter(emitterJson, SYNTHETIC_CNPJ);
    const expected: Record<string, string> = { pix: "20", cartao_credito: "03", cartao_debito: "04", dinheiro: "01", boleto: "15", transferencia_bancaria: "18" };
    for (const [method, tPag] of Object.entries(expected)) {
      const payment = nfcePayment(method);
      expect(payment.tPag, method).toBe(tPag);
      const { xml } = core.buildNfceXml({ environment: "production", emitter: emitter!, series: 1, number: 3, issuedAt: new Date("2026-11-29T15:00:00Z"),
        items: nfceItemInputs(sealed), payments: nfcePaymentInputs(payment, amountCents), qr: { version: "3", urlQr: URL_QR }, urlChave: URL_CHAVE });
      expect(xml, method).toContain(`<tPag>${tPag}</tPag>`);
      // Só o cartão leva o grupo do pagamento não integrado; o PIX estático (QR fixo) e os demais não.
      expect(xml.includes("<card><tpIntegra>2</tpIntegra></card>"), method).toBe(["cartao_credito", "cartao_debito"].includes(method));
    }
    for (const unknown of ["cheque", "constructor", "__proto__", "", null]) {
      const payment = nfcePayment(unknown);
      expect(payment.tPag).toBeNull();
      expect(() => nfcePaymentInputs(payment, amountCents)).toThrow("NFCE_PAYMENT_UNSUPPORTED");
    }
  });

  it("o cancelamento assinado pelo serviço é o que o núcleo aceita enviar", async () => {
    const core = await loadNfceCore();
    const certificate = syntheticNfceCertificate();
    const { items } = accountFromCatalog();
    const sealed = sealedNfceItems(items.slice(0, 1), "excluded", 0);
    const { emitter } = parseNfceEmitter(emitterJson, SYNTHETIC_CNPJ);
    const { accessKey } = core.buildNfceXml({ environment: "homologation", emitter: emitter!, series: 1, number: 4, issuedAt: new Date("2026-11-29T15:00:00Z"),
      items: nfceItemInputs(sealed), payments: nfcePaymentInputs(nfcePayment("dinheiro"), sealed[0].totalCents), qr: { version: "3", urlQr: URL_QR }, urlChave: URL_CHAVE });
    const event = core.buildCancelEvent({ environment: "homologation", cnpj: certificate.cnpj, accessKey, protocol: "324260000000123",
      reason: "Consumo lançado na conta errada", occurredAt: new Date("2026-11-29T15:10:00Z") });
    const signedEvent = core.signCancelEvent(event.xml, certificate);
    expect(/<Signature[\s>]/.test(signedEvent) && signedEvent.includes(accessKey)).toBe(true);
    expect(signedEvent.startsWith("<evento ")).toBe(true);
    expect(signedEvent).toContain(`Id="${event.eventId}"`);
  }, SLOW);
});
