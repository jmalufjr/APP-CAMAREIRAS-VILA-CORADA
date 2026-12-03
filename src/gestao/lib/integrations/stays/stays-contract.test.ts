import { describe, expect, it } from "vitest";
import {
  parseStaysListings, parseStaysPaymentProviders, parseStaysPaymentsPartial, parseStaysReservations, StaysContractError, withStaysExtrasBreakdown,
} from "./stays-contract";
import { parseStaysExtras } from "./stays-extras";

const reservation = {
  _id: "reservation-synthetic-1",
  id: "DEMO1",
  _idlisting: "listing-synthetic-1",
  _idclient: "ignored-client-id",
  checkInDate: "2026-08-10",
  checkOutDate: "2026-08-13",
  type: "booked",
  guests: 2,
  guestsDetails: {
    list: [
      { name: "Hóspede principal", primary: true },
      { name: "Acompanhante", primary: false },
    ],
  },
  partner: { name: "API booking.com", commission: { type: "fixed", _mcval: { BRL: 123.45 } } },
  price: { currency: "BRL", _f_total: 1234.56 },
  stats: { _f_totalPaid: 789.01 },
};

describe("contrato Stays sanitizado", () => {
  it("versiona também alterações vindas do endpoint complementar sem mudar o total", () => {
    const original = parseStaysReservations([reservation])[0];
    const make = (name: string) => parseStaysExtras({ _f_total: 100, fees: [], discounts: [] }, [{ _id: "extra-1", name, _f_val: 100 }]);
    const first = withStaysExtrasBreakdown(original, make("Serviço A"));
    const second = withStaysExtrasBreakdown(original, make("Serviço B"));
    expect(first.grossCents).toBe(original.grossCents);
    expect(first.contentVersion).not.toBe(second.contentVersion);
    expect(first.idempotencyKey).toBe(second.idempotencyKey);
  });
  it("preserva total com extras e detecta edição sem mudança do total", () => {
    const source = { ...reservation, price: { _f_total: 590, hostingDetails: { _f_total: 500 },
      extrasDetails: { _f_total: 90, fees: [{ name: "Taxa", _f_val: 100 }], extraServices: [], discounts: [{ _f_val: 10 }] } } };
    const original = parseStaysReservations([source])[0];
    expect(original).toMatchObject({ grossCents: 59000, hostingCents: 50000, extrasCents: 9000 });
    const edited = parseStaysReservations([{ ...source, price: { ...source.price, extrasDetails: {
      ...source.price.extrasDetails, fees: [{ name: "Taxa", _f_val: 110 }], discounts: [{ _f_val: 20 }],
    } } }])[0];
    expect(edited.grossCents).toBe(original.grossCents);
    expect(edited.contentVersion).not.toBe(original.contentVersion);
    const removed = parseStaysReservations([{ ...source, price: { _f_total: 500, hostingDetails: { _f_total: 500 }, extrasDetails: { _f_total: 0, fees: [], extraServices: [], discounts: [] } } }])[0];
    expect(removed).toMatchObject({ grossCents: 50000, extrasCents: 0, extrasBreakdown: { items: [] } });
  });
  it("mapeia reserva sem PII, em centavos e com idempotência estável", () => {
    const duplicates = parseStaysReservations([reservation, structuredClone(reservation)]);
    const [mapped] = duplicates;
    expect(duplicates).toHaveLength(2);
    expect(mapped).toMatchObject({
      externalId: "reservation-synthetic-1",
      reference: "DEMO1",
      listingId: "listing-synthetic-1",
      clientId: "ignored-client-id",
      primaryGuestName: "Hóspede principal",
      originName: "API booking.com",
      checkInDate: "2026-08-10",
      checkOutDate: "2026-08-13",
      status: "booked",
      guestCount: 2,
      grossCents: 123_456,
      paidCents: 78_901,
      currency: "BRL",
      commissionCents: 12_345,
      idempotencyKey: "stays:reservation:reservation-synthetic-1",
      contentVersion: expect.stringMatching(/^[0-9a-f]{8}$/),
    });
    expect(mapped).not.toHaveProperty("_idclient");
    expect(parseStaysReservations([structuredClone(reservation)])[0].contentVersion).toBe(mapped.contentVersion);
  });

  it("altera a versão quando conteúdo financeiro muda sem alterar a chave estável", () => {
    const original = parseStaysReservations([reservation])[0];
    const changed = parseStaysReservations([{ ...reservation, stats: { _f_totalPaid: 800 } }])[0];
    expect(changed.idempotencyKey).toBe(original.idempotencyKey);
    expect(changed.contentVersion).not.toBe(original.contentVersion);
    expect(changed.paidCents).toBe(80_000);
  });

  it("usa o único hóspede disponível quando a API não marca primary", () => {
    const mapped = parseStaysReservations([{
      ...reservation,
      guests: 1,
      guestsDetails: { list: [{ name: "Hóspede único sem marcação" }] },
    }])[0];
    expect(mapped.primaryGuestName).toBe("Hóspede único sem marcação");
  });

  it("preserva o núcleo da reserva quando o detalhe traz hóspedes parciais", () => {
    const mapped = parseStaysReservations([{
      ...reservation,
      guestsDetails: { list: [{ name: null }, { name: "Hóspede válido", primary: true }] },
    }])[0];
    expect(mapped).toMatchObject({
      reference: "DEMO1",
      grossCents: 123_456,
      primaryGuestName: "Hóspede válido",
    });
  });

  it("rejeita payload incompleto ou status desconhecido", () => {
    expect(() => parseStaysReservations([{ ...reservation, _id: undefined }])).toThrow(StaysContractError);
    expect(() => parseStaysReservations([{ ...reservation, type: "unexpected" }])).toThrow(StaysContractError);
    expect(() => parseStaysReservations([{ ...reservation, price: undefined }])).toThrow(StaysContractError);
    expect(() => parseStaysReservations([{ ...reservation, stats: {} }])).toThrow(StaysContractError);
    expect(() => parseStaysReservations([{ ...reservation, price: { _f_total: "500.00" } }])).toThrow(StaysContractError);
    expect(() => parseStaysReservations([{ ...reservation, price: { _f_total: Number.MAX_VALUE } }])).toThrow(StaysContractError);
    expect(() => parseStaysReservations({})).toThrow(StaysContractError);
  });

  it("retém apenas identificadores mínimos de listagem", () => {
    expect(parseStaysListings([{
      _id: "listing-synthetic-1",
      id: "DEMO-LISTING",
      status: "active",
      internalName: "Suíte demonstração",
      _mstitle: { pt_BR: "Suíte demonstração" },
      _t_propertyTypeMeta: { _mstitle: { pt_BR: "Pousada" } },
      subtype: "entire_home",
      _i_maxGuests: 4,
      _i_rooms: 2,
      _i_beds: 3,
      _f_bathrooms: 1.5,
      _f_square: 42.25,
      deff_curr: "BRL",
      instantBooking: false,
      address: { street: "não deve atravessar a fronteira" },
    }])).toEqual([{
      externalId: "listing-synthetic-1",
      reference: "DEMO-LISTING",
      status: "active",
      internalName: "Suíte demonstração",
      title: "Suíte demonstração",
      propertyType: "Pousada",
      subtype: "entire_home",
      maxGuests: 4,
      rooms: 2,
      beds: 3,
      bathrooms: 1.5,
      squareMeters: 42.25,
      currency: "BRL",
      instantBooking: false,
    }]);
  });

  it("preserva pagamentos válidos quando outra entrada é parcial", () => {
    const result = parseStaysPaymentsPartial([
      { _id: "p1", type: "credit", status: "completed", _f_val: 10 },
      { _id: "p2", type: "credit", status: "pending" },
    ]);
    expect(result).toMatchObject({
      payments: [{ externalId: "p1", amountCents: 1_000 }],
      rejectedCount: 1,
    });
  });

  it("marca o lançamento do canal (readonly) e deixa o lançado à mão sem a marca", () => {
    const { payments } = parseStaysPaymentsPartial([
      { _id: "canal", type: "credit", status: "completed", _f_val: 10, readonly: true },
      { _id: "balcao", type: "credit", status: "pending", _f_val: 10 },
      { _id: "texto", type: "credit", status: "pending", _f_val: 10, readonly: "true" },
    ]);
    expect(payments.map(payment => [payment.externalId, payment.readOnly])).toEqual([["canal", true], ["balcao", false], ["texto", false]]);
  });

  it("lê as formas de pagamento sem quebrar com entrada fora do formato", () => {
    expect(parseStaysPaymentProviders([
      { _id: "p1", type: "bank", internalName: "Banco sintético" },
      { _id: "p2", type: "user", _mstitle: { pt_BR: "Recepção" } },
      { type: "bank" }, "lixo",
    ])).toEqual([{ externalId: "p1", kind: "bank", label: "Banco sintético" }, { externalId: "p2", kind: "user", label: "Recepção" }]);
    expect(parseStaysPaymentProviders({ data: [{ _id: "p3", name: "Pix" }] })).toEqual([{ externalId: "p3", kind: "", label: "Pix" }]);
    expect(() => parseStaysPaymentProviders({ message: "erro" })).toThrow(StaysContractError);
  });
});
