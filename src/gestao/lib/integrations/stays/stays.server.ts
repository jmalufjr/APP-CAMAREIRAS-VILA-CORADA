import "server-only";

import { StaysApiError, StaysReadOnlyClient } from "./stays-client.server";

export type StaysConnectionStatus =
  | { state: "disabled"; source: "synthetic" }
  | { state: "connected"; source: "stays"; listings: number; reservations: number; truncated: boolean; syncedAt: string; window: { from: string; to: string } }
  | { state: "unavailable"; source: "synthetic"; reason: string };

export const STAYS_FUTURE_WINDOW_END = "2099-12-31";

export function businessDate(value: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function collectionWindow(now: Date) {
  return { from: `${businessDate(now).slice(0, 4)}-01-01`, to: STAYS_FUTURE_WINDOW_END };
}

export async function getStaysConnectionStatus(
  environment: NodeJS.ProcessEnv = process.env,
  now = new Date(),
): Promise<StaysConnectionStatus> {
  if (environment.STAYS_INTEGRATION_ENABLED !== "true") return { state: "disabled", source: "synthetic" };
  if (!environment.STAYS_ACCOUNT_URL || !environment.STAYS_LOGIN || !environment.STAYS_PASSWORD) {
    return { state: "unavailable", source: "synthetic", reason: "STAYS_CONFIG_MISSING" };
  }

  try {
    const coverage = await new StaysReadOnlyClient({
      baseUrl: environment.STAYS_ACCOUNT_URL,
      login: environment.STAYS_LOGIN,
      password: environment.STAYS_PASSWORD,
    }).getCoverage(collectionWindow(now));
    return {
      state: "connected",
      source: "stays",
      listings: coverage.listings.length,
      reservations: coverage.reservations.length,
      truncated: coverage.truncated.listings || coverage.truncated.reservations,
      syncedAt: coverage.syncedAt,
      window: coverage.window,
    };
  } catch (error) {
    const reason = error instanceof StaysApiError ? error.code : "STAYS_UNAVAILABLE";
    return { state: "unavailable", source: "synthetic", reason };
  }
}
