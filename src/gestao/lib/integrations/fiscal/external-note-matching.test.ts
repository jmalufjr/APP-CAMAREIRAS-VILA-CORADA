import { describe, expect, it } from "vitest";
import { findDuplicateExternalNote, isSafeExternalMatch, matchExternalNotes, type ExternalNoteCandidate, type ExternalPlaceholder } from "./external-note-matching";

const note = (over: Partial<ExternalNoteCandidate>): ExternalNoteCandidate => ({ nsu: "1", accessKey: "k1", number: "10",
  issuedAt: "2026-05-10T10:00:00-03:00", amountsCents: [100000], recipientName: null, guestName: null, description: "", cancelled: false, ...over });
const holder = (over: Partial<ExternalPlaceholder>): ExternalPlaceholder => ({ invoiceId: "i1", externalId: "e1", reference: "AB01J",
  guestName: "Maria Souza", checkOut: "2026-05-08", amountCents: 100000, ...over });

describe("matchExternalNotes", () => {
  it("liga pelo código da reserva escrito na nota, mesmo com valor diferente", () => {
    const result = matchExternalNotes([note({ amountsCents: [5], description: "Hospedagem da reserva AB01J, Suite 01" })], [holder({})]);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].rule).toBe("reference");
  });
  it("liga pelo valor e pela data perto do check-out", () => {
    const result = matchExternalNotes([note({})], [holder({})]);
    expect(result.matches[0]).toMatchObject({ invoiceId: "i1", rule: "amount", days: 2 });
  });
  it("não liga nota fora da janela de datas nem nota cancelada", () => {
    expect(matchExternalNotes([note({ issuedAt: "2026-09-01T10:00:00-03:00" })], [holder({})]).matches).toHaveLength(0);
    expect(matchExternalNotes([note({ cancelled: true })], [holder({})]).matches).toHaveLength(0);
  });
  it("com duas reservas de mesmo valor, o nome desempata", () => {
    const result = matchExternalNotes([note({ recipientName: "JOAO PEREIRA" })],
      [holder({ invoiceId: "i1", guestName: "Maria Souza" }), holder({ invoiceId: "i2", externalId: "e2", reference: "CD02J", guestName: "João Pereira" })]);
    expect(result.matches.map(match => match.invoiceId)).toEqual(["i2"]);
  });
  it("empate de nome e data fica sem vínculo", () => {
    const result = matchExternalNotes([note({})],
      [holder({ invoiceId: "i1", guestName: "Ana" }), holder({ invoiceId: "i2", externalId: "e2", reference: "CD02J", guestName: "Bia" })]);
    expect(result.matches).toHaveLength(0);
    expect(result.ambiguous.sort()).toEqual(["i1", "i2"]);
  });
  it("cada nota liga a uma reserva só", () => {
    const result = matchExternalNotes([note({ accessKey: "k1" }), note({ accessKey: "k2", nsu: "2", number: "11", issuedAt: "2026-05-20T10:00:00-03:00" })],
      [holder({ invoiceId: "i1" }), holder({ invoiceId: "i2", externalId: "e2", reference: "CD02J", guestName: "Outro", checkOut: "2026-05-19" })]);
    expect(new Set(result.matches.map(match => match.note.accessKey)).size).toBe(result.matches.length);
    expect(result.matches).toHaveLength(2);
  });
  it("só grava sem conferência o vínculo seguro", () => {
    const [match] = matchExternalNotes([note({ amountsCents: [144342] })], [holder({ amountCents: 144342 })]).matches;
    expect(isSafeExternalMatch(match, new Set())).toBe(true);
    expect(isSafeExternalMatch(match, new Set([144342]))).toBe(false);
    const [round] = matchExternalNotes([note({ amountsCents: [238000] })], [holder({ amountCents: 238000 })]).matches;
    expect(isSafeExternalMatch(round, new Set())).toBe(false);
    const [named] = matchExternalNotes([note({ amountsCents: [238000], recipientName: "Maria Souza" })], [holder({ amountCents: 238000 })]).matches;
    expect(isSafeExternalMatch(named, new Set())).toBe(true);
  });
});

describe("findDuplicateExternalNote (antes de emitir pelo sistema)", () => {
  const stay = { reference: "RN06J", guestName: "Lucie Zakova", checkIn: "2026-11-25", checkOut: "2026-11-30", amountCents: 416900 };
  const portal = note({ number: "277", issuedAt: "2026-12-01T11:15:11-03:00", amountsCents: [416900],
    description: "Nota fiscal referente a serviço de hospedagem. Hóspede: Lucie Zakova. Check-in: 25/11/2026. Check-out: 30/11/2026. Canal da reserva: Reserva direta." });
  it("acha a nota feita no portal para a mesma estadia (caso RN06J: 277)", () => {
    expect(findDuplicateExternalNote([portal], stay)?.number).toBe("277");
    // Datas da estadia com o nome, mesmo com valor diferente.
    expect(findDuplicateExternalNote([{ ...portal, amountsCents: [400000], guestName: "Lucie Zakova" }], stay)?.number).toBe("277");
    // Mesmo valor e nome, sem as datas no texto, emitida perto do check-out.
    expect(findDuplicateExternalNote([{ ...portal, description: "Hospedagem", guestName: "LUCIE ZAKOVA" }], stay)?.number).toBe("277");
    // Código da reserva escrito na nota.
    expect(findDuplicateExternalNote([{ ...portal, amountsCents: [1], description: "Serviços da reserva RN06J, incluindo extras." }], stay)?.number).toBe("277");
  });
  it("não acusa nota cancelada nem nota de outra estadia", () => {
    expect(findDuplicateExternalNote([{ ...portal, cancelled: true }], stay)).toBeNull();
    // Mesmas datas, outro hóspede e outro valor.
    expect(findDuplicateExternalNote([{ ...portal, amountsCents: [50000], description: portal.description.replace("Lucie Zakova", "Ana Lima") }], stay)).toBeNull();
    // Mesmo valor, sem nome e sem datas: não basta.
    expect(findDuplicateExternalNote([{ ...portal, description: "Hospedagem" }], stay)).toBeNull();
    // Mesmo valor e nome, mas emitida muito depois do check-out.
    expect(findDuplicateExternalNote([{ ...portal, description: "Hospedagem", guestName: "Lucie Zakova", issuedAt: "2027-03-01T10:00:00-03:00" }], stay)).toBeNull();
  });
});
