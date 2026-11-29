import "server-only";

import {
  auditRealDataAccess,
  isRealDataEnvironmentAllowed,
  REAL_DATA_AUTHORIZED_HEADER,
} from "../auth/real-data-access.server";
import { StaysReadOnlyClient, type StaysCoverage } from "../integrations/stays/stays-client.server";
import { resolveStaysConnection } from "../integrations/stays/stays-connection.server";
import { collectionWindow } from "../integrations/stays/stays.server";

type RealReservationsDependencies = {
  authorizationMarker: string | null;
  environment?: Readonly<Record<string, string | undefined>>;
  now?: Date;
  getCoverage?: (window: { from: string; to: string }) => Promise<StaysCoverage>;
};

function requiredStaysConnection(environment: Readonly<Record<string, string | undefined>>) {
  const connection = resolveStaysConnection(environment);
  if (connection.state !== "ready") throw new Error("Configuração restrita indisponível.");
  return connection;
}

export async function loadAuthorizedRealReservations({
  authorizationMarker,
  environment = process.env,
  now = new Date(),
  getCoverage,
}: RealReservationsDependencies) {
  if (
    !isRealDataEnvironmentAllowed(environment)
    || environment.REAL_DATA_ACCESS_ENABLED !== "true"
    || authorizationMarker !== "1"
  ) return null;

  const window = collectionWindow(now);
  const load = getCoverage ?? ((targetWindow: { from: string; to: string }) => {
    const connection = requiredStaysConnection(environment);
    return new StaysReadOnlyClient({
      baseUrl: connection.baseUrl,
      login: connection.login,
      password: connection.password,
      maxRecords: 2_000,
    }).getCoverage(targetWindow);
  });

  const coverage = await load(window);
  auditRealDataAccess("loaded", {
    environment: environment.VERCEL_ENV,
    listings: coverage.listings.length,
    reservations: coverage.reservations.length,
    window: `${window.from}/${window.to}`,
  });
  return { coverage, window };
}

export { REAL_DATA_AUTHORIZED_HEADER };
