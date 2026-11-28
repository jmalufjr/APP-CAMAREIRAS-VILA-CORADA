import "server-only";

import type { NextRequest } from "next/server";
import { canAccessPath } from "./app-access";
import { stripGestaoPath } from "../base-path";
import { SESSION_COOKIE, getSessionIdentity } from "./session-auth.server";

export function requestHasDirectorSession(request: NextRequest) {
  const identity = getSessionIdentity(request.cookies.get(SESSION_COOKIE)?.value, process.env.APP_SESSION_SECRET);
  return Boolean(identity && canAccessPath(identity.pageAccess, stripGestaoPath(request.nextUrl.pathname)));
}

export function requestSessionIdentity(request: NextRequest) {
  return getSessionIdentity(request.cookies.get(SESSION_COOKIE)?.value, process.env.APP_SESSION_SECRET);
}
