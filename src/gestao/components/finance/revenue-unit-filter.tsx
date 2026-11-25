"use client";

import { useEffect, useRef, useState } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";

type Unit = { externalId: string; internalName: string };

export function RevenueUnitFilter({ initialUnits, selected }: { initialUnits: readonly Unit[]; selected?: string }) {
  const [units, setUnits] = useState(initialUnits);
  const started = useRef(false);

  const load = () => {
    if (started.current) return;
    started.current = true;
    void fetch(gestaoPath("/api/reservations/listings"), { headers: { Accept: "application/json" } })
      .then(async (response) => response.ok ? await response.json() as { units?: Unit[] } : { units: [] })
      .then((result) => { if (result.units?.length) setUnits(result.units); })
      .catch(() => undefined);
  };

  useEffect(() => {
    const schedule = () => load();
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (idleWindow.requestIdleCallback) {
      const id = idleWindow.requestIdleCallback(schedule, { timeout: 1_500 });
      return () => idleWindow.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(schedule, 500);
    return () => window.clearTimeout(id);
  }, []);

  return <label><span>Acomodação</span><select defaultValue={selected ?? ""} name="unit" onFocus={load} onPointerDown={load}>
    <option value="">Todas</option>
    {selected && !units.some((unit) => unit.externalId === selected) ? <option value={selected}>Acomodação selecionada</option> : null}
    {units.map((unit) => <option key={unit.externalId} value={unit.externalId}>{unit.internalName}</option>)}
  </select></label>;
}
