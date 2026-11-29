import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("@/gestao/lib/integrations/stays/stays.server", () => ({ businessDate: () => "2026-11-29" }));
// O mapa guarda a resposta na memória da aba e só a mostra depois de montado no navegador. Aqui a tela é desenhada
// de uma vez, então a leitura da memória responde na hora (o resto do React é o de verdade).
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, useSyncExternalStore: <T,>(_subscribe: unknown, getSnapshot: () => T) => getSnapshot() };
});

import ReservationMapPage from "./page";
import { ReservationMapView } from "./reservation-map-view";
import { clearReservationMapCache, reservationMapCacheKey, saveReservationMapCache, type ReservationMapResponse } from "@/gestao/lib/reservations/reservation-map-cache";

const TODAY = "2026-11-29";
const START = "2026-11-27";
/** Resposta da rota do mapa, ainda com as marcas de nota de teste de uma leitura guardada de antes. */
const response = (): ReservationMapResponse => ({
  units: [{ externalId: "u1", internalName: "Suíte 01", status: "active" }],
  reservations: [{ externalId: "res-1", reference: "SINT-1", listingId: "u1", primaryGuestName: "Hóspede Sintético", checkInDate: "2026-11-26",
    checkOutDate: "2026-11-28", guestCount: 2, stage: "finalized", channel: "Direta", financial: null,
    notes: { lodging: "pending", consumption: "issued", checkoutPassed: true, hasTestNote: true, testEnvironment: true } as never }],
  unassigned: [], metrics: { units: 1, occupied: 0, unavailable: 0, available: 1, occupancyPercent: 0, arrivals: 0, departures: 0, inHouseGuests: 0 },
  start: START, end: "2026-12-12", days: 15, today: TODAY, syncedAt: "2026-11-29T12:00:00Z",
} as ReservationMapResponse);

/** Desenha a página do mapa como o servidor a monta (com a chave de produção lida do ambiente) e com dados na tela. */
function renderPage(): { testNotes: unknown; html: string } {
  const element = ReservationMapPage();
  expect(element.type).toBe(ReservationMapView);
  saveReservationMapCache(reservationMapCacheKey(TODAY, START, 15), response());
  return { testNotes: (element.props as { testNotes?: unknown }).testNotes, html: renderToStaticMarkup(element).replace(/\s/g, " ") };
}

beforeEach(() => {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); clearReservationMapCache(); });

describe("página do mapa de reservas: sinais de nota de teste", () => {
  it("com a nota de consumo ligada em produção, a página manda o mapa esconder tudo o que fala de nota de teste", () => {
    vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", "true");
    vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", "production");
    const { testNotes, html } = renderPage();
    expect(testNotes).toBe(false);
    // A barra da reserva, a legenda e o rodapé chegam à tela sem nenhum sinal de teste, mesmo com a resposta antiga marcada.
    expect(html).toContain("Hóspede Sintético");
    expect(html).toContain('data-kind="consumption" data-state="issued" title="Nota de consumo emitida"');
    expect(html).toContain("Consumo: Emitida");
    expect(html).toContain("Com contorno: conferir (valor diferente)");
    expect(html).toContain("não que a nota não existe.</p>");
    expect(html).not.toMatch(/teste/i);
    expect(html).not.toContain('data-state="test"');
  });

  it("em modo de teste (nota de consumo em homologação ou desligada) o mapa continua mostrando a nota de teste", () => {
    for (const [enabled, environment] of [["true", "homologation"], ["", "production"], ["false", ""]] as const) {
      vi.stubEnv("FISCAL_NFCE_ISSUANCE_ENABLED", enabled);
      vi.stubEnv("FISCAL_NFCE_ENVIRONMENT", environment);
      const { testNotes, html } = renderPage();
      expect(testNotes).toBe(true);
      expect(html).toContain('data-kind="consumption" data-state="test"');
      expect(html).toContain("Com contorno: conferir (valor diferente ou nota de teste)");
      expect(html).toContain("“Teste” é nota emitida no ambiente de teste, sem valor fiscal.");
      expect(html).not.toContain("Consumo: Emitida");
    }
  });
});
