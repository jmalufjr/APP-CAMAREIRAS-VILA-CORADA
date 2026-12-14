import { describe, expect, it } from "vitest";
import {
  cleanFileName, cleanFormText, detectGuestFormFile, guestFormAddressLine, guestFormInvoiceRecipient, guestFormLinkStatus, guestFormSummary,
  isGuestFormDays, isGuestFormToken, parseGuestFormInput, parseStoredGuestForm, type GuestFormData,
} from "./guest-form";

// Dados sintéticos: CPF 52998224725 e CNPJ 11222333000181 são números de exemplo (dígitos válidos, de ninguém).
const CPF = "52998224725";
const CNPJ = "11222333000181";
const base = {
  name: "Maria Exemplo da Silva", documentType: "cpf", cpf: "529.982.247-25", email: "Maria@Exemplo.com", phone: "(48) 99999-0000",
  country: "BR", cep: "88000-000", street: "Rua das Flores", number: "10", complement: "", district: "Centro", city: "Florianópolis", state: "sc",
  invoiceMode: "self", consent: "on",
};

describe("parseGuestFormInput", () => {
  it("aceita a ficha completa e limpa os campos", () => {
    const check = parseGuestFormInput(base);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.value.cpf).toBe(CPF);
    expect(check.value.passport).toBeNull();
    expect(check.value.email).toBe("maria@exemplo.com");
    expect(check.value.address).toMatchObject({ country: "BR", cep: "88000000", state: "SC", complement: null });
    expect(check.value.invoice).toEqual({ mode: "self" });
  });

  it("tira marcação e caracteres de controle do texto", () => {
    const check = parseGuestFormInput({ ...base, name: "<script>alert(1)</script> Maria\u0000 Silva‮" });
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.value.name).not.toMatch(/[<>\u0000‮]/);
  });

  it("recusa CPF inválido, e-mail, telefone, CEP e estado errados", () => {
    expect(parseGuestFormInput({ ...base, cpf: "111.111.111-11" })).toMatchObject({ ok: false, field: "document" });
    expect(parseGuestFormInput({ ...base, email: "maria" })).toMatchObject({ ok: false, field: "email" });
    expect(parseGuestFormInput({ ...base, phone: "12" })).toMatchObject({ ok: false, field: "phone" });
    expect(parseGuestFormInput({ ...base, cep: "00000000" })).toMatchObject({ ok: false, field: "cep" });
    expect(parseGuestFormInput({ ...base, state: "XX" })).toMatchObject({ ok: false, field: "state" });
  });

  it("exige a confirmação", () => {
    expect(parseGuestFormInput({ ...base, consent: undefined })).toMatchObject({ ok: false, field: "consent" });
  });

  it("aceita passaporte e endereço fora do Brasil", () => {
    const check = parseGuestFormInput({ ...base, documentType: "passport", passport: "ab 123456", country: "other", countryName: "Argentina",
      addressText: "Av. Corrientes 1234, Buenos Aires" });
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.value.cpf).toBeNull();
    expect(check.value.passport).toBe("AB123456");
    expect(check.value.address).toEqual({ country: "other", countryName: "Argentina", text: "Av. Corrientes 1234, Buenos Aires" });
  });

  it("notas em nome de empresa: CNPJ conferido", () => {
    const ok = parseGuestFormInput({ ...base, invoiceMode: "other", invoiceName: "Empresa Exemplo Ltda", invoiceDocument: "11.222.333/0001-81" });
    expect(ok.ok && ok.value.invoice).toEqual({ mode: "other", name: "Empresa Exemplo Ltda", cpf: null, cnpj: CNPJ });
    expect(parseGuestFormInput({ ...base, invoiceMode: "other", invoiceName: "Empresa", invoiceDocument: "11222333000100" }))
      .toMatchObject({ ok: false, field: "invoiceDocument" });
  });

  it("ignora tipos que não são texto", () => {
    expect(parseGuestFormInput({ ...base, name: ["Maria Silva"] })).toMatchObject({ ok: false, field: "name" });
  });
});

describe("arquivo do documento", () => {
  it("reconhece PDF, JPG e PNG pelos primeiros bytes", () => {
    expect(detectGuestFormFile(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(detectGuestFormFile(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectGuestFormFile(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
  });
  it("recusa o resto (HTML com nome de PDF, SVG, vazio)", () => {
    expect(detectGuestFormFile(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(detectGuestFormFile(new TextEncoder().encode("<svg"))).toBeNull();
    expect(detectGuestFormFile(new Uint8Array())).toBeNull();
  });
  it("nome do arquivo só com caracteres seguros", () => {
    expect(cleanFileName("../../etc/<rg>.pdf")).toBe("....etcrg.pdf");
    expect(cleanFileName(12)).toBeNull();
  });
});

describe("link", () => {
  it("código: 43 caracteres base64url", () => {
    expect(isGuestFormToken("a".repeat(43))).toBe(true);
    expect(isGuestFormToken("Ab3dE6gH9j")).toBe(true);
    expect(isGuestFormToken("Ab3dE6gH9_")).toBe(false);
    expect(isGuestFormToken("a".repeat(9))).toBe(false);
    expect(isGuestFormToken("a".repeat(42))).toBe(false);
    expect(isGuestFormToken("a".repeat(42) + "/")).toBe(false);
    expect(isGuestFormToken(null)).toBe(false);
  });
  it("situação vista pela equipe", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(guestFormLinkStatus("active", "2026-12-04T00:00:00Z", now)).toBe("active");
    expect(guestFormLinkStatus("active", "2026-12-03T11:59:59Z", now)).toBe("expired");
    expect(guestFormLinkStatus("inactive", "2026-12-10T00:00:00Z", now)).toBe("inactive");
    expect(guestFormLinkStatus("submitted", "2026-12-10T00:00:00Z", now)).toBe("submitted");
  });
  it("validades aceitas", () => {
    expect(isGuestFormDays(7)).toBe(true);
    expect(isGuestFormDays(31)).toBe(false);
    expect(isGuestFormDays("7")).toBe(false);
  });
});

describe("resumo para a equipe", () => {
  const check = parseGuestFormInput({ ...base, complement: "ap 2" });
  const data: GuestFormData = { ...(check.ok ? check.value : ({} as never)), submittedAt: "2026-12-03T12:00:00Z", fileName: null };
  it("endereço numa linha e quem recebe a nota", () => {
    expect(guestFormAddressLine(data.address)).toBe("Rua das Flores, 10 · ap 2 · Centro · Florianópolis/SC · CEP 88000-000");
    expect(guestFormInvoiceRecipient(data)).toEqual({ name: "Maria Exemplo da Silva", document: CPF, kind: "self" });
  });
  it("documento só em parte", () => {
    const summary = guestFormSummary(data);
    expect(summary.document).not.toContain(CPF);
    expect(summary.invoice.document).not.toContain(CPF);
  });
  it("lê de volta o conteúdo guardado e recusa formato estranho", () => {
    expect(parseStoredGuestForm(JSON.parse(JSON.stringify(data)))).toEqual(data);
    expect(parseStoredGuestForm({ version: 2 })).toBeNull();
    expect(parseStoredGuestForm("x")).toBeNull();
  });
  it("cleanFormText corta no tamanho", () => {
    expect(cleanFormText("  a   b  ", 10)).toBe("a b");
    expect(cleanFormText("x".repeat(50), 5)).toBe("xxxxx");
  });
});

describe("nota com a ficha", () => {
  it("CNPJ indicado na ficha abre preenchido; CNPJ vindo de outro lugar, não", async () => {
    const { identityFromGuest } = await import("@/gestao/components/fiscal/note-recipient");
    const guest = { name: "Empresa Exemplo Ltda", email: null, cpf: CNPJ };
    expect(identityFromGuest("lodging", { ...guest, fromGuestForm: true }).document).not.toBe("");
    expect(identityFromGuest("lodging", guest).document).toBe("");
  });
});
