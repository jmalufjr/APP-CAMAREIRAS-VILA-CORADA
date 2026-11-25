import { NextRequest, NextResponse } from "next/server";
import { verifyManagedUserCredentials } from "@/gestao/lib/auth/app-users.server";
import { firstAccessiblePath } from "@/gestao/lib/auth/app-access";
import { configuredAdministratorIdentity, createSessionToken, SESSION_COOKIE, SESSION_TTL_SECONDS } from "@/gestao/lib/auth/session-auth.server";
import { clearLoginFailures, loginAllowed, recordLoginFailure } from "@/gestao/lib/auth/login-rate-limit.server";
import { GESTAO_BASE, gestaoPath } from "@/gestao/lib/base-path";

export async function POST(request: NextRequest) {
  const key = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || request.headers.get("x-real-ip")
    || "unknown";
  const form = await request.formData();
  const username = String(form.get("username") ?? "");
  const password = String(form.get("password") ?? "");
  const allowed = loginAllowed(key);
  const configuredAdministrator = allowed
    ? configuredAdministratorIdentity(username, password)
    : null;
  const managedUser = allowed && !configuredAdministrator
    ? await verifyManagedUserCredentials(username, password)
    : null;
  const user = managedUser ?? configuredAdministrator;
  if (!user || !process.env.APP_SESSION_SECRET) {
    recordLoginFailure(key);
    const response = NextResponse.redirect(new URL(gestaoPath("/login?error=1"), request.url), 303);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  if (configuredAdministrator) console.warn("APP_AUTH_CONFIGURED_ADMINISTRATOR_FALLBACK");
  clearLoginFailures(key);
  const response = NextResponse.redirect(new URL(gestaoPath(firstAccessiblePath(user.pageAccess)), request.url), 303);
  response.cookies.set(SESSION_COOKIE, createSessionToken(process.env.APP_SESSION_SECRET, { username: user.username, pageAccess: user.pageAccess, readOnly: "readOnly" in user && user.readOnly }), {
    httpOnly: true, secure: true, sameSite: "strict", path: GESTAO_BASE, maxAge: SESSION_TTL_SECONDS,
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
