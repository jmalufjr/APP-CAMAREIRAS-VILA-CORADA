import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { isGestaoPath } from "@/gestao/lib/base-path";

export async function proxy(request: NextRequest) {
  if (isGestaoPath(request.nextUrl.pathname)) return (await import("@/gestao/proxy")).gestaoProxy(request);
  return await updateSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
    "/gestao/:path*",
  ],
};
