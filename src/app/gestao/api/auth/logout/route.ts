import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/gestao/lib/auth/session-auth.server";
import { GESTAO_BASE, gestaoPath } from "@/gestao/lib/base-path";

export async function POST(request: NextRequest) {
  const response = NextResponse.redirect(new URL(gestaoPath("/login"), request.url), 303);
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true, secure: true, sameSite: "strict", path: GESTAO_BASE, maxAge: 0,
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
