import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { decryptAdnOriginal } from "../adn-payload.server";
import { openDocZip, parseDfeDocument, prepareDfeEntries, prepareDfeEntry } from "./dfe-documents.server";
import {
  CARRIER, COMPANY, SUPPLIER, accessKey, nsu, procCTe, procCTeOS, procEventoCTe, procEventoNFe, procNFe, resEvento, resNFe, zip,
} from "./dfe.test-fixture";

const KEY = Buffer.alloc(32, 7);
const NFE_KEY = accessKey("55", 123);
const CTE_KEY = accessKey("57", 456, CARRIER);

describe("parser dos documentos da distribuição (NF-e)", () => {
  it("resNFe vira resumo, com emitente, valor em centavos e número tirado da chave", () => {
    expect(parseDfeDocument("nfe", "resNFe_v1.01.xsd", resNFe(NFE_KEY), COMPANY)).toEqual({
      schema_name: "resNFe_v1.01.xsd", kind: "summary", access_key: NFE_KEY, model: "55", series: 1, number: 123,
      issuer_document: SUPPLIER, issuer_name: "FORNECEDOR SINTETICO LTDA", recipient_document: COMPANY, recipient_name: null,
      issued_at: "2026-11-20T10:15:00-03:00", amount_cents: 123456, situation: "authorized", company_roles: ["recipient"],
    });
  });

  it("resNFe traz a situação: 2 negada, 3 cancelada", () => {
    expect(parseDfeDocument("nfe", "resNFe_v1.01.xsd", resNFe(NFE_KEY, { situation: "2" }), COMPANY).situation).toBe("denied");
    expect(parseDfeDocument("nfe", "resNFe_v1.01.xsd", resNFe(NFE_KEY, { situation: "3" }), COMPANY).situation).toBe("cancelled");
  });

  it("procNFe vira nota completa, com destinatário e papel da empresa", () => {
    const meta = parseDfeDocument("nfe", "procNFe_v4.00.xsd", procNFe(NFE_KEY), COMPANY);
    expect(meta).toMatchObject({
      schema_name: "procNFe_v4.00.xsd", kind: "full", access_key: NFE_KEY, model: "55", series: 1, number: 123,
      issuer_document: SUPPLIER, issuer_name: "FORNECEDOR SINTETICO LTDA", recipient_document: COMPANY, recipient_name: "EMPRESA SINTETICA",
      issued_at: "2026-11-21T08:00:00-03:00", amount_cents: 4600, situation: "authorized", company_roles: ["recipient"],
    });
    expect(meta.event_type).toBeUndefined();
  });

  it("procNFe: protocolo de cancelamento ou denegação define a situação; transportadora e terceiro têm papel próprio", () => {
    expect(parseDfeDocument("nfe", "procNFe_v4.00.xsd", procNFe(NFE_KEY, { protocolStatus: "101" }), COMPANY).situation).toBe("cancelled");
    expect(parseDfeDocument("nfe", "procNFe_v4.00.xsd", procNFe(NFE_KEY, { protocolStatus: "302" }), COMPANY).situation).toBe("denied");
    expect(parseDfeDocument("nfe", "procNFe_v4.00.xsd", procNFe(NFE_KEY, { recipient: SUPPLIER, carrier: COMPANY }), COMPANY).company_roles).toEqual(["carrier"]);
    expect(parseDfeDocument("nfe", "procNFe_v4.00.xsd", procNFe(NFE_KEY, { recipient: CARRIER }), COMPANY).company_roles).toEqual(["other"]);
  });

  it("resEvento de cancelamento vira evento que cancela a nota", () => {
    expect(parseDfeDocument("nfe", "resEvento_v1.01.xsd", resEvento(NFE_KEY), COMPANY)).toMatchObject({
      kind: "event", access_key: NFE_KEY, event_type: "110111", event_description: "Cancelamento", cancels_document: true,
      issuer_document: SUPPLIER, issued_at: "2026-11-22T09:00:00-03:00", company_roles: [],
    });
  });

  it("procEventoNFe: só o cancelamento REGISTRADO cancela; carta de correção e ciência não cancelam", () => {
    expect(parseDfeDocument("nfe", "procEventoNFe_v1.00.xsd", procEventoNFe(NFE_KEY), COMPANY))
      .toMatchObject({ kind: "event", event_type: "110111", event_description: "Cancelamento", cancels_document: true });
    expect(parseDfeDocument("nfe", "procEventoNFe_v1.00.xsd", procEventoNFe(NFE_KEY, "110111", "Cancelamento", "573"), COMPANY).cancels_document).toBe(false);
    expect(parseDfeDocument("nfe", "procEventoNFe_v1.00.xsd", procEventoNFe(NFE_KEY, "110110", "Carta de Correcao"), COMPANY))
      .toMatchObject({ kind: "event", event_type: "110110", cancels_document: false });
    expect(parseDfeDocument("nfe", "procEventoNFe_v1.00.xsd", procEventoNFe(NFE_KEY, "210210", "Ciencia da Operacao"), COMPANY).cancels_document).toBe(false);
  });

  it("reconhece o documento pela raiz quando o nome do schema vem diferente", () => {
    expect(parseDfeDocument("nfe", "outro_v9.xsd", resNFe(NFE_KEY), COMPANY).kind).toBe("summary");
    expect(parseDfeDocument("nfe", "", procNFe(NFE_KEY), COMPANY).kind).toBe("full");
  });

  it("o que não dá para ler vira ilegível, sem lançar erro", () => {
    for (const xml of ["<a><b></a>", "<!DOCTYPE x [<!ENTITY y SYSTEM 'file:///etc/passwd'>]><resNFe/>", "<outroDocumento/>", "", "<resNFe><chNFe>123</chNFe></resNFe>"]) {
      expect(parseDfeDocument("nfe", "resNFe_v1.01.xsd", xml, COMPANY)).toEqual({ schema_name: "resNFe_v1.01.xsd", kind: "unreadable", access_key: null });
    }
    expect(parseDfeDocument("nfe", "<script>", "<x/>", COMPANY).schema_name).toBe("script");
  });
});

describe("parser dos documentos da distribuição (CT-e)", () => {
  it("procCTe com a empresa como destinatária que paga o frete (toma3 = 3)", () => {
    expect(parseDfeDocument("cte", "procCTe_v4.00.xsd", procCTe(CTE_KEY), COMPANY)).toEqual({
      schema_name: "procCTe_v4.00.xsd", kind: "full", access_key: CTE_KEY, model: "57", series: 1, number: 456,
      issuer_document: CARRIER, issuer_name: "TRANSPORTE SINTETICO LTDA", recipient_document: COMPANY, recipient_name: "EMPRESA SINTETICA",
      taker_document: COMPANY, taker_name: "EMPRESA SINTETICA", issued_at: "2026-11-23T14:30:00-03:00", amount_cents: 8990,
      situation: "authorized", company_roles: ["taker", "recipient"],
    });
  });

  it("procCTe: frete pago pelo remetente (toma3 = 0) e por outro pagador (toma4)", () => {
    const paidBySender = parseDfeDocument("cte", "procCTe_v4.00.xsd", procCTe(CTE_KEY, { taker: "0" }), COMPANY);
    expect(paidBySender).toMatchObject({ taker_document: SUPPLIER, taker_name: "FORNECEDOR SINTETICO LTDA", company_roles: ["recipient"] });
    const paidByOther = parseDfeDocument("cte", "procCTe_v4.00.xsd", procCTe(CTE_KEY, { taker: "4", recipient: SUPPLIER, sender: CARRIER }), COMPANY);
    expect(paidByOther).toMatchObject({ taker_document: COMPANY, taker_name: "PAGADOR SINTETICO", company_roles: ["taker"] });
    expect(parseDfeDocument("cte", "procCTe_v4.00.xsd", procCTe(CTE_KEY, { sender: COMPANY, recipient: SUPPLIER, taker: "3" }), COMPANY).company_roles).toEqual(["sender"]);
    expect(parseDfeDocument("cte", "procCTe_v4.00.xsd", procCTe(CTE_KEY, { protocolStatus: "101" }), COMPANY).situation).toBe("cancelled");
  });

  it("procCTeOS (modelo 67) lê o tomador do grupo próprio", () => {
    const key = accessKey("67", 789, CARRIER);
    expect(parseDfeDocument("cte", "procCTeOS_v4.00.xsd", procCTeOS(key), COMPANY)).toMatchObject({
      kind: "full", access_key: key, model: "67", number: 789, taker_document: COMPANY, amount_cents: 15000,
      situation: "authorized", company_roles: ["taker"],
    });
  });

  it("eventos do CT-e: cancelamento cancela, prestação em desacordo não", () => {
    expect(parseDfeDocument("cte", "procEventoCTe_v4.00.xsd", procEventoCTe(CTE_KEY), COMPANY)).toMatchObject({
      kind: "event", access_key: CTE_KEY, event_type: "110111", event_description: "Cancelamento", cancels_document: true,
      issued_at: "2026-11-25T11:00:00-03:00",
    });
    expect(parseDfeDocument("cte", "procEventoCTe_v4.00.xsd", procEventoCTe(CTE_KEY, "610110", "Prestacao do Servico em Desacordo"), COMPANY))
      .toMatchObject({ kind: "event", event_type: "610110", cancels_document: false });
    expect(parseDfeDocument("cte", "procEventoCTe_v4.00.xsd", procEventoCTe(CTE_KEY, "110111", "Cancelamento", "217"), COMPANY).cancels_document).toBe(false);
  });

  it("documento de CT-e desconhecido fica guardado como ilegível", () => {
    expect(parseDfeDocument("cte", "novoDocumento_v1.00.xsd", "<novoDocumento/>", COMPANY))
      .toEqual({ schema_name: "novoDocumento_v1.00.xsd", kind: "unreadable", access_key: null });
  });
});

describe("pessoa física: CPF e nome nunca vão para as colunas em claro", () => {
  // Número e nome inventados, só com o formato de um CPF.
  const CPF = "12345678901";
  const PERSON = "PESSOA SINTETICA DA SILVA";
  const personGroup = `<CPF>${CPF}</CPF><xNome>${PERSON}</xNome>`;
  const supplierGroup = `<CNPJ>${SUPPLIER}</CNPJ><xNome>FORNECEDOR SINTETICO LTDA</xNome>`;
  const companyGroup = `<CNPJ>${COMPANY}</CNPJ><xNome>EMPRESA SINTETICA</xNome>`;
  const leaks = (value: unknown) => JSON.stringify(value).includes(CPF) || JSON.stringify(value).includes("PESSOA SINTETICA");

  it("resumo e nota completa de emitente pessoa física (produtor rural): sem documento e sem nome; o resto da nota fica igual", () => {
    const summary = parseDfeDocument("nfe", "resNFe_v1.01.xsd", resNFe(NFE_KEY).replace(supplierGroup, personGroup), COMPANY);
    expect(summary).toMatchObject({ kind: "summary", access_key: NFE_KEY, issuer_document: null, issuer_name: null,
      recipient_document: COMPANY, amount_cents: 123456, situation: "authorized" });
    const full = parseDfeDocument("nfe", "procNFe_v4.00.xsd", procNFe(NFE_KEY).replace(`<emit>${supplierGroup}`, `<emit>${personGroup}`), COMPANY);
    expect(full).toMatchObject({ kind: "full", issuer_document: null, issuer_name: null,
      recipient_document: COMPANY, recipient_name: "EMPRESA SINTETICA", company_roles: ["recipient"], amount_cents: 4600 });
    expect(leaks([summary, full])).toBe(false);
  });

  it("destinatário pessoa física numa nota em que a pousada é a transportadora: só o emitente (empresa) aparece", () => {
    const full = parseDfeDocument("nfe", "procNFe_v4.00.xsd", procNFe(NFE_KEY, { carrier: COMPANY }).replace(`<dest>${companyGroup}`, `<dest>${personGroup}`), COMPANY);
    expect(full).toMatchObject({ issuer_document: SUPPLIER, issuer_name: "FORNECEDOR SINTETICO LTDA", recipient_document: null, recipient_name: null,
      company_roles: ["carrier"] });
    expect(leaks(full)).toBe(false);
  });

  it("CT-e com destinatário e tomador pessoa física: os dois ficam de fora; quem é empresa continua", () => {
    const full = parseDfeDocument("cte", "procCTe_v4.00.xsd",
      procCTe(CTE_KEY, { taker: "3", sender: COMPANY }).replace(`<dest>${companyGroup}</dest>`, `<dest>${personGroup}</dest>`), COMPANY);
    expect(full).toMatchObject({ kind: "full", issuer_document: CARRIER, issuer_name: "TRANSPORTE SINTETICO LTDA",
      recipient_document: null, recipient_name: null, taker_document: null, taker_name: null, company_roles: ["sender"], amount_cents: 8990 });
    expect(leaks(full)).toBe(false);
  });

  it("evento registrado por pessoa física: sem o documento do autor", () => {
    const event = parseDfeDocument("nfe", "resEvento_v1.01.xsd", resEvento(NFE_KEY).replace(`<CNPJ>${SUPPLIER}</CNPJ>`, `<CPF>${CPF}</CPF>`), COMPANY);
    expect(event).toMatchObject({ kind: "event", access_key: NFE_KEY, issuer_document: null, cancels_document: true });
    expect(leaks(event)).toBe(false);
  });

  it("a linha pronta para o banco não leva CPF nem nome; o XML cifrado continua inteiro para quem abrir a nota", () => {
    const xml = procNFe(NFE_KEY).replace(`<emit>${supplierGroup}`, `<emit>${personGroup}`);
    const entry = prepareDfeEntry("nfe", { nsu: nsu(77), schema: "procNFe_v4.00.xsd", base64: zip(xml) }, COMPANY, KEY);
    expect(entry).toMatchObject({ kind: "full", issuer_document: null, issuer_name: null });
    expect(leaks(entry)).toBe(false);
    for (const value of [entry.issuer_document, entry.recipient_document, entry.taker_document]) {
      if (value != null) expect(value).toMatch(/^\d{14}$/);
    }
    const opened = decryptAdnOriginal(entry, KEY).toString("utf8");
    expect(opened).toBe(xml);
    expect(opened).toContain(CPF);
  });
});

describe("docZip e original cifrado", () => {
  it("guarda o gzip original cifrado no mesmo formato do acervo do ADN", () => {
    const xml = procNFe(NFE_KEY);
    const entry = prepareDfeEntry("nfe", { nsu: nsu(42), schema: "procNFe_v4.00.xsd", base64: zip(xml) }, COMPANY, KEY);
    expect(entry).toMatchObject({ nsu: nsu(42), kind: "full", access_key: NFE_KEY });
    expect(entry.payload_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(entry.payload_iv).toHaveLength(16);
    expect(entry.payload_ciphertext).not.toContain(Buffer.from(SUPPLIER).toString("base64").slice(0, 12));
    expect(decryptAdnOriginal(entry, KEY).toString("utf8")).toBe(xml);
    expect(() => decryptAdnOriginal(entry, Buffer.alloc(32, 8))).toThrow("ADN_PAYLOAD_DECRYPTION_FAILED");
  });

  it("conteúdo que não é gzip ou não é base64 é guardado como ilegível e continua recuperável", () => {
    const notGzip = prepareDfeEntry("nfe", { nsu: nsu(43), schema: "resNFe_v1.01.xsd", base64: Buffer.from("<resNFe/>").toString("base64") }, COMPANY, KEY);
    expect(notGzip).toMatchObject({ kind: "unreadable", access_key: null });
    expect(decryptAdnOriginal(notGzip, KEY).toString("utf8")).toBe("<resNFe/>");
    const notBase64 = prepareDfeEntry("cte", { nsu: nsu(44), schema: "procCTe_v4.00.xsd", base64: "***" }, COMPANY, KEY);
    expect(notBase64.kind).toBe("unreadable");
    expect(decryptAdnOriginal(notBase64, KEY).toString("utf8")).toBe("***");
    expect(openDocZip("").readable).toBe(false);
  });

  it("recusa chave, empresa ou NSU inválidos e não repete NSU no mesmo lote", () => {
    const document = { nsu: nsu(1), schema: "resNFe_v1.01.xsd", base64: zip(resNFe(NFE_KEY)) };
    expect(() => prepareDfeEntry("nfe", document, COMPANY, Buffer.alloc(16))).toThrow("DFE_KEY_INVALID");
    expect(() => prepareDfeEntry("nfe", document, "123", KEY)).toThrow("DFE_COMPANY_INVALID");
    expect(() => prepareDfeEntry("nfe", { ...document, nsu: "1" }, COMPANY, KEY)).toThrow("DFE_NSU_INVALID");
    expect(prepareDfeEntries("nfe", [document, document, { ...document, nsu: nsu(2) }], COMPANY, KEY).map(entry => entry.nsu)).toEqual([nsu(1), nsu(2)]);
  });
});
