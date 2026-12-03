import { describe, expect, it } from "vitest";
import {
  CLIENT_DOCUMENT_INVALID, CLIENT_NAME_REQUIRED, CLIENT_PASSPORT_INVALID, checkClientInput, cleanPassport, clientDocumentLabel, clientInitials,
  clientDigitsFilter, clientsFromStaysReservation, comparableName, isClientsSchemaMissing, isPlaceholderGuestName, reservationGuestSlots, nameDigest, parseClientSearch, sortClients,
} from "./clients";

// Dados sintéticos: CPF 52998224725 e CNPJ 11222333000181 são números de exemplo (dígitos válidos, de ninguém).
const CPF = "52998224725";
const CNPJ = "11222333000181";

describe("checkClientInput", () => {
  it("aceita só o nome e limpa espaços", () => {
    expect(checkClientInput({ name: "  Ana   Teste  " })).toEqual({ ok: true,
      value: { name: "Ana Teste", cpf: null, cnpj: null, passport: null, phone: null, email: null } });
  });
  it("separa CPF e CNPJ, com ou sem máscara", () => {
    const cpf = checkClientInput({ name: "Ana Teste", document: "529.982.247-25" });
    expect(cpf.ok && cpf.value.cpf).toBe(CPF);
    const cnpj = checkClientInput({ name: "Empresa Teste", document: "11.222.333/0001-81" });
    expect(cnpj.ok && [cnpj.value.cpf, cnpj.value.cnpj]).toEqual([null, CNPJ]);
  });
  it("recusa nome curto, documento torto e passaporte fora do formato", () => {
    expect(checkClientInput({ name: "A" })).toEqual({ ok: false, field: "name", message: CLIENT_NAME_REQUIRED });
    expect(checkClientInput({ name: "Ana Teste", document: "12345678900" })).toEqual({ ok: false, field: "document", message: CLIENT_DOCUMENT_INVALID });
    expect(checkClientInput({ name: "Ana Teste", document: "abc" })).toEqual({ ok: false, field: "document", message: CLIENT_DOCUMENT_INVALID });
    expect(checkClientInput({ name: "Ana Teste", passport: "AB1" })).toEqual({ ok: false, field: "passport", message: CLIENT_PASSPORT_INVALID });
    expect(checkClientInput({ name: "x".repeat(151) }).ok).toBe(false);
  });
  it("normaliza telefone, e-mail e passaporte", () => {
    const check = checkClientInput({ name: "Ana Teste", phone: "(11) 98765-4321", email: "Ana@Exemplo.com", passport: "ab 123-456" });
    expect(check.ok && check.value).toMatchObject({ phone: "11987654321", email: "ana@exemplo.com", passport: "AB123456" });
    expect(checkClientInput({ name: "Ana Teste", phone: "123" }).ok).toBe(false);
    expect(checkClientInput({ name: "Ana Teste", email: "sem-arroba" }).ok).toBe(false);
  });
});

describe("cleanPassport e clientDocumentLabel", () => {
  it("passaporte em maiúsculas; vazio vira \"\"; torto vira null", () => {
    expect(cleanPassport(" xy-12345 ")).toBe("XY12345");
    expect(cleanPassport(undefined)).toBe("");
    expect(cleanPassport("  ")).toBe("");
    expect(cleanPassport("ÇÇ12345")).toBeNull();
    expect(cleanPassport(42)).toBeNull();
  });
  it("mostra o documento só em parte", () => {
    const cpf = clientDocumentLabel({ cpf: CPF, cnpj: null, passport: null });
    expect(cpf.startsWith("CPF ")).toBe(true);
    expect(cpf).not.toContain(CPF);
    expect(clientDocumentLabel({ cpf: null, cnpj: CNPJ, passport: null })).not.toContain(CNPJ);
    expect(clientDocumentLabel({ cpf: null, cnpj: null, passport: "XY123456" })).toBe("Passaporte ****3456");
    expect(clientDocumentLabel({ cpf: null, cnpj: null, passport: null })).toBe("Sem documento");
  });
});

describe("isClientsSchemaMissing", () => {
  it("reconhece tabela e função que ainda não existem", () => {
    for (const code of ["42P01", "42883", "PGRST202", "PGRST205"]) expect(isClientsSchemaMissing({ code })).toBe(true);
    expect(isClientsSchemaMissing({ code: "23505" })).toBe(false);
    expect(isClientsSchemaMissing(null)).toBe(false);
  });
});

const reservation = (overrides: Partial<Parameters<typeof clientsFromStaysReservation>[0]> = {}): Parameters<typeof clientsFromStaysReservation>[0] => ({
  externalId: "res_teste_1", reference: "AB01C", clientId: "cli_teste_1",
  client: { name: "Ana Teste", email: "ana@exemplo.com", source: null, createdAt: null, cpf: CPF, foreignDocument: false, phone: "11987654321" },
  guestsList: [], primaryGuestName: null, checkInDate: "2026-12-01", checkOutDate: "2026-12-04", ...overrides,
});
const guest = (name: string, extra: Record<string, unknown> = {}) => ({ name, email: null, phoneCountry: null, type: null, primary: false, ...extra });

describe("clientsFromStaysReservation", () => {
  it("titular pelo cadastro da reserva, com a chave do cliente da Stays", () => {
    expect(clientsFromStaysReservation(reservation())).toEqual({
      reservation: { external_id: "res_teste_1", reference: "AB01C", check_in: "2026-12-01", check_out: "2026-12-04" },
      people: [{ role: "titular", name: "Ana Teste", cpf: CPF, passport: null, phone: "11987654321", email: "ana@exemplo.com", stays_key: "client:cli_teste_1" }],
    });
  });
  it("acompanhantes viram clientes; o titular repetido na lista só completa", () => {
    const result = clientsFromStaysReservation(reservation({
      client: { name: "Ana Teste", email: null, source: null, createdAt: null, cpf: null, foreignDocument: false },
      guestsList: [guest("ANA TESTE", { primary: true, email: "ana@exemplo.com" }), guest("Bruno Exemplo", { staysId: "gst_1" }), guest("Clara Exemplo"), guest("B")],
    }));
    expect(result?.people.map(person => [person.role, person.name, person.stays_key])).toEqual([
      ["titular", "Ana Teste", "client:cli_teste_1"],
      ["acompanhante", "Bruno Exemplo", "guest:gst_1"],
      ["acompanhante", "Clara Exemplo", `guest:res_teste_1:${nameDigest("Clara Exemplo")}`],
    ]);
    expect(result?.people[0].email).toBe("ana@exemplo.com");
  });
  it("estrangeiro sem CPF fica pelo passaporte; CPF inválido é ignorado", () => {
    const result = clientsFromStaysReservation(reservation({
      client: { name: "John Example", email: null, source: null, createdAt: null, cpf: null, foreignDocument: true, passport: "XY123456" },
      guestsList: [guest("Jane Example", { cpf: "11111111111", passport: "ZZ987654" })],
    }));
    expect(result?.people.map(person => [person.cpf, person.passport])).toEqual([[null, "XY123456"], [null, "ZZ987654"]]);
  });
  it("sem cadastro: o hóspede principal (ou o único) é o titular", () => {
    const result = clientsFromStaysReservation(reservation({ client: null, clientId: null, guestsList: [guest("Dora Exemplo")] }));
    expect(result?.people).toEqual([{ role: "titular", name: "Dora Exemplo", cpf: null, passport: null, phone: null, email: null, stays_key: null }]);
  });
  it("referência estranha ou ninguém com nome: nada", () => {
    expect(clientsFromStaysReservation(reservation({ reference: "../x" }))).toBeNull();
    expect(clientsFromStaysReservation(reservation({ client: null, guestsList: [], primaryGuestName: null }))).toBeNull();
  });
  it("datas fora de ordem não vão para o banco", () => {
    expect(clientsFromStaysReservation(reservation({ checkInDate: "2026-12-05", checkOutDate: "2026-12-01" }))?.reservation)
      .toMatchObject({ check_in: "2026-12-05", check_out: null });
  });
  it("data que não existe no calendário não vai para o banco (derrubaria a gravação da reserva inteira)", () => {
    expect(clientsFromStaysReservation(reservation({ checkInDate: "2025-13-40", checkOutDate: "2026-02-30" }))?.reservation)
      .toMatchObject({ check_in: null, check_out: null });
  });
  it("mesmo nome com CPFs diferentes são duas pessoas (pai e filho)", () => {
    const result = clientsFromStaysReservation(reservation({
      client: { name: "Joao Exemplo", email: null, source: null, createdAt: null, cpf: CPF, foreignDocument: false },
      guestsList: [guest("João Exemplo", { cpf: "11144477735" })],
    }));
    expect(result?.people.map(person => [person.role, person.cpf])).toEqual([["titular", CPF], ["acompanhante", "11144477735"]]);
  });
  it("marcadores da Stays (adult1, Adulto 2, Child 1...) não viram cliente; o titular usa o primeiro nome de verdade", () => {
    const result = clientsFromStaysReservation(reservation({
      client: { name: "adult1", email: null, source: null, createdAt: null, cpf: null, foreignDocument: false },
      guestsList: [guest("Ana Teste", { primary: true }), guest("Adult 2"), guest("child1"), guest("Bruno Exemplo")],
    }));
    expect(result?.people.map(person => [person.role, person.name])).toEqual([["titular", "Ana Teste"], ["acompanhante", "Bruno Exemplo"]]);
    expect(clientsFromStaysReservation(reservation({ client: null, clientId: null, guestsList: [guest("adult1"), guest("adult2")] }))).toBeNull();
  });
  it("o hóspede da lista com o cadastro do titular é o titular, mesmo com o nome escrito diferente", () => {
    const result = clientsFromStaysReservation(reservation({
      guestsList: [guest("Ana Maria Teste", { staysClientId: "cli_teste_1", staysId: "cli_teste_1", email: "ana2@exemplo.com" }),
        guest("Bruno Exemplo", { staysClientId: "cli_teste_2", staysId: "cli_teste_2" })],
    }));
    expect(result?.people.map(person => [person.role, person.name, person.stays_key])).toEqual([
      ["titular", "Ana Teste", "client:cli_teste_1"],
      // O acompanhante com cadastro na Stays tem a mesma chave em toda reserva (titular numa, acompanhante noutra).
      ["acompanhante", "Bruno Exemplo", "client:cli_teste_2"],
    ]);
  });
});

describe("busca e ordem", () => {
  it("números procuram no documento/telefone; texto, no nome", () => {
    // Número só completo e exato: pedaço de número não procura (daria para ir descobrindo o cadastro).
    expect(parseClientSearch("529.982")).toEqual({ name: null, digits: null, incomplete: true });
    expect(parseClientSearch("529.982.247-25")).toEqual({ name: null, digits: "52998224725" });
    expect(parseClientSearch("(11) 98765-4321")).toEqual({ name: null, digits: "11987654321" });
    expect(clientDigitsFilter("52998224725")).toBe("cpf.eq.52998224725,phone.eq.52998224725");
    expect(clientDigitsFilter("11222333000181")).toBe("cnpj.eq.11222333000181");
    expect(clientDigitsFilter("1133334444")).toBe("phone.eq.1133334444");
    expect(parseClientSearch("  Ana%_Teste ")).toEqual({ name: "Ana Teste", digits: null });
    expect(parseClientSearch("a")).toEqual({ name: null, digits: null });
    expect(parseClientSearch(5)).toEqual({ name: null, digits: null });
  });
  it("ordena pelo nome sem acento", () => {
    expect(sortClients([{ name: "Érica" }, { name: "bruno" }, { name: "Ana" }]).map(client => client.name)).toEqual(["Ana", "bruno", "Érica"]);
    expect(comparableName("  JOSÉ  da Silva ")).toBe("jose da silva");
    expect(nameDigest("José")).toBe(nameDigest("jose"));
  });
});

describe("clientInitials", () => {
  it("primeira e última palavra, sem acento e sem \"da/de/dos\"", () => {
    expect(clientInitials("Ana Maria Teste")).toBe("AT");
    expect(clientInitials("José da Silva")).toBe("JS");
    expect(clientInitials("Érica")).toBe("ER");
    expect(clientInitials("  ")).toBe("?");
  });
});

describe("isPlaceholderGuestName", () => {
  it("reconhece os nomes de marcador e deixa passar nomes de verdade", () => {
    for (const name of ["adult1", "Adult 2", "ADULTO 3", "Adulto", "child1", "Child 2", "Criança 1", "Hóspede 2", "guest", "Guest #4", "infant1", "Bebê", "N/A", "123", "-", "x", "Não informado"])
      expect(isPlaceholderGuestName(name), name).toBe(true);
    for (const name of ["Ana Teste", "Bruno Adulto", "Guest Smith", "Li", "Maria da Silva"])
      expect(isPlaceholderGuestName(name), name).toBe(false);
  });
});

describe("reservationGuestSlots", () => {
  it("um lugar por pessoa: o total da Stays ou a soma por idade, o maior", () => {
    expect(reservationGuestSlots({ guestCount: 4, adults: 2, children: 1, infants: 0 })).toBe(4);
    expect(reservationGuestSlots({ guestCount: 2, adults: 2, children: 1, infants: 1 })).toBe(4);
    expect(reservationGuestSlots({ guestCount: 0, adults: null, children: null, infants: null })).toBe(0);
    expect(reservationGuestSlots({ guestCount: 500 })).toBe(60);
  });
});
