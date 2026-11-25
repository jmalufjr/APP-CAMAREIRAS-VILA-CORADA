import "server-only";

import { timingSafeEqual } from "node:crypto";

export const REAL_DATA_PATH = "/reservas/reais";
export const REAL_DATA_AUTHORIZED_HEADER = "x-vila-real-data-authorized";

export function auditRealDataAccess(
  outcome: "denied" | "authorized" | "loaded",
  details: { environment?: string; listings?: number; reservations?: number; window?: string } = {},
) {
  console.info(JSON.stringify({
    event: "real_data_access",
    outcome,
    environment: details.environment ?? "unknown",
    ...(details.listings === undefined ? {} : { listings: details.listings }),
    ...(details.reservations === undefined ? {} : { reservations: details.reservations }),
    ...(details.window === undefined ? {} : { window: details.window }),
  }));
}

export function isRealDataEnvironmentAllowed(
  environment: Readonly<Record<string, string | undefined>> = process.env,
) {
  const allowed = (environment.REAL_DATA_ALLOWED_ENVIRONMENTS ?? "preview")
    .split(",")
    .map((value) => value.trim());
  return Boolean(environment.VERCEL_ENV && allowed.includes(environment.VERCEL_ENV));
}

function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function authorizeRealDataRequest(
  authorization: string | null,
  environment: Readonly<Record<string, string | undefined>> = process.env,
) {
  if (!isRealDataEnvironmentAllowed(environment) || environment.REAL_DATA_ACCESS_ENABLED !== "true") return false;
  const expectedUser = environment.REAL_DATA_ACCESS_USERNAME;
  const expectedPassword = environment.REAL_DATA_ACCESS_PASSWORD;
  if (!authorization?.startsWith("Basic ") || !expectedUser || !expectedPassword) return false;

  try {
    const decoded = Buffer.from(authorization.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 0) return false;
    return equal(decoded.slice(0, separator), expectedUser)
      && equal(decoded.slice(separator + 1), expectedPassword);
  } catch {
    return false;
  }
}
