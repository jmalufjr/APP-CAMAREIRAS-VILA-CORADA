export const performanceRouteKeys = ["reservations_list", "reservation_detail", "reception", "lodging_revenue", "financial_receipts"] as const;
export const performanceStages = ["server_render", "browser_ready", "modal_open"] as const;

export type PerformanceRouteKey = typeof performanceRouteKeys[number];
export type PerformanceStage = typeof performanceStages[number];

const MAX_DURATION_MS = 120_000;

function validRoute(value: unknown): value is PerformanceRouteKey {
  return typeof value === "string" && performanceRouteKeys.includes(value as PerformanceRouteKey);
}

function validStage(value: unknown): value is PerformanceStage {
  return typeof value === "string" && performanceStages.includes(value as PerformanceStage);
}

export function parseBrowserPerformanceMetric(value: unknown): { routeKey: PerformanceRouteKey; stage: "browser_ready" | "modal_open"; durationMs: number; outcome: "ok" } | null {
  if (!value || typeof value !== "object") return null;
  const input = value as { routeKey?: unknown; stage?: unknown; durationMs?: unknown };
  if (!validRoute(input.routeKey) || !validStage(input.stage) || (input.stage !== "browser_ready" && input.stage !== "modal_open")) return null;
  if (typeof input.durationMs !== "number" || !Number.isFinite(input.durationMs) || input.durationMs < 0 || input.durationMs > MAX_DURATION_MS) return null;
  return { routeKey: input.routeKey, stage: input.stage, durationMs: Math.round(input.durationMs), outcome: "ok" };
}
