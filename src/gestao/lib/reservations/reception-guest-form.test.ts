import { describe, expect, it } from "vitest";
import { receptionGuestForm } from "./reception-guest-form";

const now = Date.parse("2026-12-14T15:00:00Z");
const link = (overrides: Partial<Parameters<typeof receptionGuestForm>[0] & object> = {}) =>
  ({ status: "active", expiresAt: "2026-12-20T15:00:00Z", lastOpenedAt: null, submissions: 0, ...overrides });

describe("ficha do hóspede nos cards da Recepção", () => {
  it("sem link: nada gerado e ficha pendente", () => {
    const value = receptionGuestForm(null, [], now);
    expect(value.link).toMatchObject({ state: "none", label: "Sem link" });
    expect(value.form).toMatchObject({ state: "waiting", label: "Ficha pendente" });
  });

  it("link gerado e ainda não aberto, depois enviado quando abre (prévia da conversa ou hóspede)", () => {
    expect(receptionGuestForm(link(), [], now).link).toMatchObject({ state: "generated", label: "Link gerado" });
    const opened = receptionGuestForm(link({ lastOpenedAt: "2026-12-14T13:05:00Z" }), [], now);
    expect(opened.link).toMatchObject({ state: "sent", label: "Link enviado" });
    expect(opened.link.detail).toContain("14/12 10:05");
    expect(opened.form).toMatchObject({ state: "pending", label: "Ficha pendente" });
  });

  it("vencido e desativado aparecem como tal enquanto a ficha não chegou", () => {
    expect(receptionGuestForm(link({ expiresAt: "2026-12-13T15:00:00Z", lastOpenedAt: "2026-12-12T10:00:00Z" }), [], now).link)
      .toMatchObject({ state: "expired", label: "Link vencido" });
    expect(receptionGuestForm(link({ status: "inactive" }), [], now).link).toMatchObject({ state: "inactive", label: "Link desativado" });
  });

  it("ficha recebida: link conta como enviado; conferida quando a equipe marca a mais recente", () => {
    const received = receptionGuestForm(link({ status: "submitted", submissions: 1 }), [{ createdAt: "2026-12-14T12:00:00Z", reviewedAt: null }], now);
    expect(received.link).toMatchObject({ state: "sent" });
    expect(received.form).toMatchObject({ state: "received", label: "Ficha recebida" });
    const reviewed = receptionGuestForm(link({ status: "inactive", submissions: 2 }), [
      { createdAt: "2026-12-10T12:00:00Z", reviewedAt: null },
      { createdAt: "2026-12-14T12:00:00Z", reviewedAt: "2026-12-14T14:00:00Z" },
    ], now);
    expect(reviewed.link).toMatchObject({ state: "sent" });
    expect(reviewed.form).toMatchObject({ state: "reviewed", label: "Ficha conferida" });
  });
});
