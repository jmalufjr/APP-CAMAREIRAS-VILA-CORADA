import { describe, expect, it } from "vitest";
import { parseStaysClient, parseStaysGuests, staysPassport } from "./stays-contract";

// Dados sintéticos: o CPF 52998224725 é um número de exemplo (dígitos válidos, de ninguém).
describe("documentos do titular e dos hóspedes da reserva (cadastro de clientes)", () => {
  it("lê o passaporte do cadastro, só no formato esperado", () => {
    expect(staysPassport({ documents: [{ type: "Passport", numb: "xy 123-456" }] })).toBe("XY123456");
    expect(staysPassport({ documents: [{ type: "passport", numb: "A1" }, { type: "cpf", numb: "52998224725" }] })).toBeNull();
    expect(staysPassport({ documents: "nada" })).toBeNull();
    expect(parseStaysClient({ name: "John Example", documents: [{ type: "passport", numb: "XY123456" }] }))
      .toMatchObject({ cpf: null, foreignDocument: true, passport: "XY123456" });
  });
  it("hóspede da lista com CPF, telefone e id; sem eles, os campos não aparecem", () => {
    const guests = parseStaysGuests({ guestsDetails: { list: [
      { name: "Ana Teste", primary: true, _idclient: "cli_teste_1", documents: [{ type: "cpf", numb: "529.982.247-25" }], phones: [{ iso: "+55 11 98765-4321" }] },
      { name: "John Example", _id: "gst_teste_2", documents: [{ type: "passport", numb: "XY123456" }] },
      { name: "Clara Exemplo" },
    ] } });
    expect(guests[0]).toMatchObject({ cpf: "52998224725", staysId: "cli_teste_1", primary: true });
    expect(guests[0].phone).toMatch(/^\d{10,15}$/);
    expect(guests[1]).toMatchObject({ passport: "XY123456", staysId: "gst_teste_2" });
    expect(guests[1].cpf).toBeUndefined();
    expect(guests[2]).toEqual({ name: "Clara Exemplo", email: null, phoneCountry: null, type: null, primary: false });
  });
});
