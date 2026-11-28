import { describe, expect, it } from "vitest";
import { autoBatchPeriod, automaticBatchTitle, batchDisplayTitle, batchDueState, decolarPayoutForCheckout, fourthBankBusinessDayOfNextMonth, fourthFridayOfMonth, isNationalBankBusinessDay } from "./ota-batch-policy";

describe("política de lotes OTA", () => {
  it("agrupa Booking pelo mês de checkout e usa o 4º dia útil bancário do mês seguinte", () => {
    const first = autoBatchPeriod("booking", { checkInDate: "2026-09-28", checkOutDate: "2026-10-01" });
    const last = autoBatchPeriod("booking", { checkInDate: "2026-10-28", checkOutDate: "2026-10-31" });
    expect(first.key).toBe(last.key);
    expect(first.expectedDate).toBe("2026-11-06"); // 02/11 não é dia útil bancário.
    expect(fourthBankBusinessDayOfNextMonth("2026-12")).toBe("2027-01-07");
    expect(isNationalBankBusinessDay("2026-02-16")).toBe(false); // Carnaval.
    expect(isNationalBankBusinessDay("2026-04-03")).toBe(false); // Sexta-feira Santa.
  });

  it("agrupa Airbnb por check-in e usa um dia corrido", () => {
    const period = autoBatchPeriod("airbnb", { checkInDate: "2026-10-31", checkOutDate: "2026-11-03" });
    expect(period.key).toBe("airbnb:2026-10-31");
    expect(period.expectedDate).toBe("2026-11-01");
  });

  it("agrupa Expedia por checkout e prevê 30 dias corridos", () => {
    const period = autoBatchPeriod("expedia", { checkInDate: "2026-02-27", checkOutDate: "2026-03-01" });
    expect(period.key).toBe("expedia:2026-03-01");
    expect(period.expectedDate).toBe("2026-03-31");
  });

  it("usa a 4ª sexta-feira da Decolar e o corte inclusivo de 18 dias", () => {
    expect(fourthFridayOfMonth("2026-10")).toBe("2026-10-23");
    expect(decolarPayoutForCheckout("2026-10-05")).toBe("2026-10-23");
    expect(decolarPayoutForCheckout("2026-10-06")).toBe("2026-11-27");
    expect(autoBatchPeriod("decolar", { checkInDate: "2026-10-04", checkOutDate: "2026-10-05" }).key).toBe("decolar:2026-10-23");
  });

  it("rejeita datas inválidas sem normalização silenciosa", () => {
    expect(() => autoBatchPeriod("booking", { checkInDate: "2026-02-30", checkOutDate: "2026-03-01" })).toThrow("INVALID_OPERATIONAL_DATE");
    expect(() => fourthBankBusinessDayOfNextMonth("2026-13")).toThrow("INVALID_OPERATIONAL_DATE");
  });

  it("apresenta mês e dia na ordem brasileira sem sobrescrever nome personalizado", () => {
    expect(autoBatchPeriod("booking", { checkInDate: "2026-09-28", checkOutDate: "2026-10-01" }).title).toBe("Hospedagens de outubro de 2026");
    expect(automaticBatchTitle("expedia", "2026-10-05", 2)).toBe("Check-outs de 5 de outubro de 2026 · parte 2");
    expect(batchDisplayTitle("Booking · check-outs 2026-10", "booking:2026-10:1")).toBe("Hospedagens de outubro de 2026");
    expect(batchDisplayTitle("Lote ajustado por Pessoa Exemplo", "booking:2026-10:1")).toBe("Lote ajustado por Pessoa Exemplo");
  });

  it("marca atraso apenas em lote aberto após a data de vencimento", () => {
    expect(batchDueState("open", "2026-10-03", "2026-10-04")).toBe("overdue");
    expect(batchDueState("open", "2026-10-04", "2026-10-04")).toBe("today");
    expect(batchDueState("open", "2026-10-05", "2026-10-04")).toBe("upcoming");
    expect(batchDueState("received", "2026-10-03", "2026-10-04")).toBe("none");
    expect(batchDueState("cancelled", "2026-10-03", "2026-10-04")).toBe("none");
  });
});
