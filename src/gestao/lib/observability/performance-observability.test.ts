import { describe, expect, it } from "vitest";
import { parseBrowserPerformanceMetric } from "./performance-observability";

describe("parseBrowserPerformanceMetric", () => {
  it("aceita somente a telemetria permitida e arredonda a duração", () => {
    expect(parseBrowserPerformanceMetric({ routeKey: "lodging_revenue", stage: "modal_open", durationMs: 12.6 }))
      .toEqual({ routeKey: "lodging_revenue", stage: "modal_open", durationMs: 13, outcome: "ok" });
  });

  it("rejeita rota, estágio e duração fora do contrato", () => {
    expect(parseBrowserPerformanceMetric({ routeKey: "/reservas/segredo", stage: "browser_ready", durationMs: 5 })).toBeNull();
    expect(parseBrowserPerformanceMetric({ routeKey: "reservations_list", stage: "server_render", durationMs: 5 })).toBeNull();
    expect(parseBrowserPerformanceMetric({ routeKey: "reservations_list", stage: "browser_ready", durationMs: 120001 })).toBeNull();
  });
});
