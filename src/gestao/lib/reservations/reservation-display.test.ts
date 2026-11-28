import { describe, expect, it } from "vitest";
import {
  reservationAdrCents,
  reservationCreatedAtLabel,
  reservationCreationOrder,
  reservationNights,
  reservationOriginLabel,
  reservationPaidCents,
  reservationStatusLabel,
  reservationStayStage,
  reservationStayDateLabel,
} from "./reservation-display";

describe("apresentação de reservas", () => {
  it("traduz os status Stays para português", () => {
    expect(reservationStatusLabel.booked).toBe("Confirmada");
    expect(reservationStatusLabel.canceled).toBe("Cancelada");
  });

  it("separa os estágios da estadia nas datas de entrada e saída", () => {
    expect(reservationStayStage("booked", "2026-09-28", "2026-10-01", "2026-09-27")).toBe("reserved");
    expect(reservationStayStage("booked", "2026-09-28", "2026-10-01", "2026-09-28")).toBe("hosted");
    expect(reservationStayStage("contract", "2026-09-28", "2026-10-01", "2026-09-30")).toBe("hosted");
    expect(reservationStayStage("booked", "2026-09-28", "2026-10-01", "2026-10-01")).toBe("finalized");
  });

  it("preserva cancelamentos e não inventa estágio para datas inválidas", () => {
    expect(reservationStayStage("canceled", "2026-09-28", "2026-10-01", "2026-09-29")).toBe("canceled");
    expect(reservationStayStage("blocked", "2026-09-28", "2026-10-01", "2026-09-29")).toBe("blocked");
    expect(reservationStayStage("booked", "2026-02-30", "2026-03-02", "2026-03-01")).toBe("unknown");
    expect(reservationStayStage("booked", "2026-09-28", "2026-09-28", "2026-09-28")).toBe("unknown");
  });

  it("calcula ADR pelo total dividido pelas diárias", () => {
    expect(reservationNights("2026-07-01", "2026-07-04")).toBe(3);
    expect(reservationAdrCents(100_000, "2026-07-01", "2026-07-04")).toBe(33_333);
    expect(reservationAdrCents(100_000, "2026-07-01", "2026-07-01")).toBeNull();
  });

  it("não apaga recebimento confirmado na Stays quando o livro local está pendente", () => {
    expect(reservationPaidCents(55_000, 0)).toBe(55_000);
    expect(reservationPaidCents(55_000, 65_000)).toBe(65_000);
    expect(reservationPaidCents(0, undefined)).toBe(0);
  });

  it("normaliza o parceiro da reserva sem confundir com agente interno", () => {
    expect(reservationOriginLabel("API booking.com")).toBe("Booking.com");
    expect(reservationOriginLabel("API expedia")).toBe("Expedia");
    expect(reservationOriginLabel("API airbnb")).toBe("Airbnb");
    expect(reservationOriginLabel("Website")).toBe("Site Vila Corada");
    expect(reservationOriginLabel("API SiteMinder")).toBe("SiteMinder");
    expect(reservationOriginLabel("API Decolar")).toBe("Decolar");
    expect(reservationOriginLabel(null)).toBe("Direta");
    expect(reservationOriginLabel("   ")).toBe("Direta");
  });

  it("ordena reservas pela criação e apresenta a data sem deslocar datas puras", () => {
    expect(reservationCreationOrder("2026-07-27T11:30:00Z"))
      .toBeGreaterThan(reservationCreationOrder("2026-07-26"));
    expect(reservationCreatedAtLabel("2026-07-27")).toBe("Criada em 27/07/2026");
    expect(reservationCreatedAtLabel(null)).toBe("Criação não informada pela Stays");
    expect(reservationStayDateLabel("2026-07-27")).toBe("27 jul");
    expect(reservationStayDateLabel("sem-data")).toBe("sem-data");
  });
});
