"use client";

import { useEffect } from "react";
import type { PerformanceRouteKey } from "@/gestao/lib/observability/performance-observability";
import { gestaoPath } from "@/gestao/lib/base-path";

function report(routeKey: PerformanceRouteKey, stage: "browser_ready" | "modal_open", durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 120_000) return;
  void fetch(gestaoPath("/api/observability/performance"), {
    method: "POST",
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    body: JSON.stringify({ routeKey, stage, durationMs: Math.round(durationMs) }),
    keepalive: true,
  }).catch(() => undefined);
}

export function PagePerformanceReporter({ routeKey }: { routeKey: PerformanceRouteKey }) {
  useEffect(() => {
    const storageKey = `vila-performance:${routeKey}:browser_ready`;
    if (window.sessionStorage.getItem(storageKey)) return;
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (!navigation) return;
    window.sessionStorage.setItem(storageKey, "1");
    report(routeKey, "browser_ready", navigation.duration);
  }, [routeKey]);
  return null;
}

export function ModalPerformanceReporter({ routeKey, openedAt }: { routeKey: PerformanceRouteKey; openedAt: number }) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => report(routeKey, "modal_open", performance.now() - openedAt)));
    return () => cancelAnimationFrame(frame);
  }, [openedAt, routeKey]);
  return null;
}
