import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { reservationGuest } from "@/gestao/components/reservations/reservation-notes-model";
import { staysClientDocuments } from "@/gestao/lib/integrations/stays/stays-contract";
import { guestForNote } from "@/gestao/lib/integrations/fiscal/nfce-reservation-notes.server";
import {
  EMPTY_IDENTITY, GUEST_IDENTITY_REQUIRED, UNIDENTIFIED_HELP, UNIDENTIFIED_TARGET, checkIdentity, documentFieldMessage, foreignGuestByDefault,
  guestDocumentHelp, identityFromGuest, readTaxId,
} from "./note-recipient";

// Decisão de 02/12/2026: as notas saem com os dados do beneficiário (o titular da reserva). CPF sintético.
const CPF = "52998224725";
const guest = { name: "Hóspede Sintético da Silva", email: "hospede@example.com", cpf: CPF, foreignDocument: false };

describe("CPF do titular no cadastro da Stays", () => {
  it("lê o CPF do tipo cpf, com ou sem máscara", () => {
    expect(staysClientDocuments({ documents: [{ type: "cpf", numb: "529.982.247-25" }] })).toEqual({ cpf: CPF, foreignDocument: false });
  });
  it("aceita CPF guardado no campo do RG, mas nunca um passaporte", () => {
    expect(staysClientDocuments({ documents: [{ type: "id", numb: CPF }] }).cpf).toBe(CPF);
    expect(staysClientDocuments({ documents: [{ type: "passport", numb: CPF }] })).toEqual({ cpf: null, foreignDocument: true });
  });
  it("ignora CPF com dígito errado e cadastro sem documentos", () => {
    expect(staysClientDocuments({ documents: [{ type: "cpf", numb: "52998224724" }] })).toEqual({ cpf: null, foreignDocument: false });
    expect(staysClientDocuments({})).toEqual({ cpf: null, foreignDocument: false });
    expect(staysClientDocuments({ documents: "x" })).toEqual({ cpf: null, foreignDocument: false });
  });
  it("estrangeiro com CPF conta como tendo CPF", () => {
    expect(staysClientDocuments({ documents: [{ type: "passport", numb: "AB123" }, { type: "cpf", numb: CPF }] })).toEqual({ cpf: CPF, foreignDocument: false });
  });
});

describe("titular na resposta das notas da reserva", () => {
  it("o servidor manda nome, e-mail e CPF; sem nome não manda nada", () => {
    expect(guestForNote({ name: "  Hóspede   Sintético ", email: "a@b.co", cpf: CPF, foreignDocument: false }))
      .toEqual({ name: "Hóspede Sintético", email: "a@b.co", cpf: CPF, foreignDocument: false });
    expect(guestForNote({ name: " ", email: null })).toBeNull();
    expect(guestForNote(null)).toBeNull();
  });
  it("a tela só aceita CPF com os dígitos certos", () => {
    expect(reservationGuest({ name: "Hóspede", email: "a@b.co", cpf: CPF })).toEqual({ name: "Hóspede", email: "a@b.co", cpf: CPF, foreignDocument: false });
    expect(reservationGuest({ name: "Hóspede", cpf: "11111111111", foreignDocument: true })?.cpf).toBeNull();
    expect(reservationGuest({ name: "Hóspede", email: "não é e-mail" })?.email).toBeNull();
    expect(reservationGuest(null)).toBeNull();
  });
});

describe("a confirmação abre com o titular", () => {
  it("nota de hospedagem: CPF, nome e e-mail do titular", () => {
    expect(identityFromGuest("lodging", guest)).toEqual({ document: "529.982.247-25", name: guest.name, email: guest.email });
  });
  it("nota de consumo: sem e-mail e com o nome cortado em 60 letras, avisando", () => {
    const long = { ...guest, name: "Hóspede ".repeat(10).trim() };
    const identity = identityFromGuest("consumption", long);
    expect(identity.email).toBe("");
    expect(identity.name.length).toBeLessThanOrEqual(60);
    expect(identity.nameCut).toBe(true);
  });
  it("sem CPF na Stays, o campo abre vazio", () => {
    expect(identityFromGuest("lodging", { ...guest, cpf: null })).toBe(EMPTY_IDENTITY);
    expect(identityFromGuest("lodging", null)).toBe(EMPTY_IDENTITY);
  });
});

describe("o titular não pode pedir nota sem identificação", () => {
  it("com CPF na Stays, campo em branco não emite", () => {
    for (const kind of ["lodging", "consumption"] as const) {
      const check = checkIdentity(kind, EMPTY_IDENTITY, null, guest);
      expect(check).toMatchObject({ ok: false, field: "document", message: GUEST_IDENTITY_REQUIRED });
      expect(documentFieldMessage(readTaxId(""), check, false, guest).error).toBe(GUEST_IDENTITY_REQUIRED);
    }
  });
  it("pode trocar pelo CPF ou CNPJ de quem paga", () => {
    expect(checkIdentity("lodging", { document: "11.222.333/0001-81", name: "Empresa Sintética Ltda", email: "" }, null, guest)).toMatchObject({ ok: true, kind: "cnpj" });
  });
  it("sem CPF na Stays (ou sem ler a Stays), em branco também não emite: o campo pede o CPF, sem vermelho", () => {
    const noCpf = { ...guest, cpf: null };
    for (const who of [noCpf, null]) {
      const check = checkIdentity("lodging", EMPTY_IDENTITY, null, who);
      expect(check).toMatchObject({ ok: false, field: "document" });
      const field = documentFieldMessage(readTaxId(""), check, false, who);
      expect(field.error).toBeNull();
      expect(field.help).toBe(guestDocumentHelp(who));
    }
    expect(guestDocumentHelp(noCpf)).toContain("Peça o CPF");
    expect(guestDocumentHelp(null)).toContain("Informe o CPF ou CNPJ");
    // fora de uma reserva (sem titular informado), a regra antiga continua
    expect(checkIdentity("lodging", EMPTY_IDENTITY)).toMatchObject({ ok: true, document: null });
    expect(guestDocumentHelp(undefined)).toBe(UNIDENTIFIED_HELP);
  });
  it("CPF digitado à mão vale como o da Stays", () => {
    expect(checkIdentity("lodging", { document: "529.982.247-25", name: "Hóspede Sintético", email: "" }, null, { ...guest, cpf: null }))
      .toMatchObject({ ok: true, document: CPF });
  });
});

describe("switch \"Só passaporte\" (estrangeiro sem CPF, até a contabilidade decidir)", () => {
  const passport = { ...guest, cpf: null, foreignDocument: true };
  it("abre ligado quando a Stays só tem passaporte; com CPF, desligado", () => {
    expect(foreignGuestByDefault(passport)).toBe(true);
    expect(foreignGuestByDefault({ ...passport, cpf: CPF })).toBe(false);
    expect(foreignGuestByDefault({ ...guest, cpf: null })).toBe(false);
    expect(foreignGuestByDefault(null)).toBe(false);
  });
  it("ligado, a nota sai sem dados nas duas notas, mesmo com algo digitado no campo", () => {
    for (const kind of ["lodging", "consumption"] as const) {
      expect(checkIdentity(kind, EMPTY_IDENTITY, null, passport, true)).toEqual({ ok: true, document: null, kind: null, name: null, email: null, target: UNIDENTIFIED_TARGET });
      expect(checkIdentity(kind, { document: "529.98", name: "", email: "" }, null, passport, true)).toMatchObject({ ok: true, document: null });
    }
  });
  it("desligado, o estrangeiro precisa de CPF ou CNPJ como qualquer hóspede", () => {
    expect(checkIdentity("lodging", EMPTY_IDENTITY, null, passport, false)).toMatchObject({ ok: false, field: "document" });
    expect(guestDocumentHelp(passport)).toContain("Só passaporte");
  });
});
