import { NextRequest, NextResponse } from "next/server";
import { parseBrowserPerformanceMetric } from "@/gestao/lib/observability/performance-observability";
import { recordBrowserPerformanceMetric } from "@/gestao/lib/observability/performance-observability.server";
import { requestHasDirectorSession } from "@/gestao/lib/auth/manual-transaction-request-auth.server";

export async function POST(request: NextRequest) {
  if (!requestHasDirectorSession(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  const metric = parseBrowserPerformanceMetric(await request.json().catch(() => null));
  if (!metric) return NextResponse.json({ error: "Medição inválida." }, { status: 400, headers: { "Cache-Control": "private, no-store" } });
  recordBrowserPerformanceMetric(metric);
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
}
