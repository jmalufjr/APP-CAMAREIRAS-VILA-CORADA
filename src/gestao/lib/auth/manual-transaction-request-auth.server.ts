import "server-only";

import type { NextRequest } from "next/server";
import { canAccessPath } from "./app-access";
import { stripGestaoPath } from "../base-path";
import { getBoundSessionIdentity } from "./session-auth.server";

// Segunda trava (a primeira e o proxy da area): so vale o cookie emitido pela sessao do sistema principal
// e preso aos cookies dessa sessao. Cookie antigo do login proprio (8 h) ou de outro usuario devolve null.
export function requestHasDirectorSession(request: NextRequest) {
  const identity = requestSessionIdentity(request);
  return Boolean(identity && canAccessPath(identity.pageAccess, stripGestaoPath(request.nextUrl.pathname)));
}

export function requestSessionIdentity(request: NextRequest) {
  return getBoundSessionIdentity(request.cookies.getAll());
}
