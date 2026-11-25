import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { collectionWindow, STAYS_FUTURE_WINDOW_END } from "./stays.server";

describe("janela de coleta Stays", () => {
  it("começa em primeiro de janeiro do ano operacional e cobre todo o futuro", () => {
    expect(collectionWindow(new Date("2026-07-26T23:59:59Z"))).toEqual({
      from: "2026-01-01",
      to: STAYS_FUTURE_WINDOW_END,
    });
  });

  it("usa o ano operacional da Vila Corada na virada do dia", () => {
    expect(collectionWindow(new Date("2026-01-01T02:30:00Z")).from).toBe("2025-01-01");
  });
});
