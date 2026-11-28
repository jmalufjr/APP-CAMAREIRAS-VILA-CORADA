import "server-only";

import { after } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { PerformanceRouteKey, PerformanceStage } from "./performance-observability";

export type { PerformanceRouteKey, PerformanceStage } from "./performance-observability";
type PerformanceSource = "server" | "browser";
type PerformanceOutcome = "ok" | "error";

const PROPERTY_NAME = "Vila Corada";
const MAX_DURATION_MS = 120_000;

type MetricInput = {
  routeKey: PerformanceRouteKey;
  stage: PerformanceStage;
  source: PerformanceSource;
  durationMs: number;
  outcome: PerformanceOutcome;
};

type PerformanceRow = MetricInput & { property_id: string; environment: "development" | "preview" | "production" | "unknown" };

function getClient(environment: Readonly<Record<string, string | undefined>> = process.env) {
  if (!environment.SUPABASE_URL || !environment.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(environment.SUPABASE_URL, environment.SUPABASE_SERVICE_ROLE_KEY, {
    db: { schema: "gestao" },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function environmentName(value: string | undefined): PerformanceRow["environment"] {
  return value === "development" || value === "preview" || value === "production" ? value : "unknown";
}

function duration(value: number) {
  return Math.min(MAX_DURATION_MS, Math.max(0, Math.round(value)));
}

async function propertyId(client: NonNullable<ReturnType<typeof getClient>>) {
  const { data, error } = await client.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
  if (error || !data?.id) throw new Error("PERFORMANCE_PROPERTY_UNAVAILABLE");
  return data.id as string;
}

async function persist(input: MetricInput, environment: Readonly<Record<string, string | undefined>> = process.env) {
  const client = getClient(environment);
  if (!client) return;
  try {
    const property_id = await propertyId(client);
    const row: PerformanceRow = { ...input, durationMs: duration(input.durationMs), property_id, environment: environmentName(environment.VERCEL_ENV ?? environment.NODE_ENV) };
    const { error } = await client.from("performance_measurements").insert({
      property_id: row.property_id,
      route_key: row.routeKey,
      stage: row.stage,
      source: row.source,
      duration_ms: row.durationMs,
      outcome: row.outcome,
      environment: row.environment,
    });
    if (error) throw error;
  } catch {
    // Observabilidade é auxiliar: nunca pode tornar a tela indisponível.
    console.warn("PERFORMANCE_MEASUREMENT_WRITE_FAILED");
  }
}

export function recordBrowserPerformanceMetric(input: Omit<MetricInput, "source">) {
  after(() => persist({ ...input, source: "browser" }));
}

export async function measureServerPage<T>(routeKey: PerformanceRouteKey, operation: () => Promise<T>) {
  const startedAt = performance.now();
  try {
    const result = await operation();
    after(() => persist({ routeKey, stage: "server_render", source: "server", durationMs: performance.now() - startedAt, outcome: "ok" }));
    return result;
  } catch (error) {
    after(() => persist({ routeKey, stage: "server_render", source: "server", durationMs: performance.now() - startedAt, outcome: "error" }));
    throw error;
  }
}
