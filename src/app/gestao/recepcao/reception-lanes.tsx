"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import styles from "./reception.module.css";

type LaneKey = "arrivals" | "departures" | "house";
type Lane = { key: LaneKey; label: string; count: number; content: ReactNode };

export function ReceptionLanes({ arrivals, departures, house, arrivalCount, departureCount, houseCount }: {
  arrivals: ReactNode; departures: ReactNode; house: ReactNode;
  arrivalCount: number; departureCount: number; houseCount: number;
}) {
  const [active, setActive] = useState<LaneKey>("arrivals");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const mobileOrder: Lane[] = [
    { key: "arrivals", label: "Chegadas", count: arrivalCount, content: arrivals },
    { key: "departures", label: "Saídas", count: departureCount, content: departures },
    { key: "house", label: "Na casa", count: houseCount, content: house },
  ];
  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === "ArrowRight" ? (index + 1) % mobileOrder.length
      : event.key === "ArrowLeft" ? (index + mobileOrder.length - 1) % mobileOrder.length
        : event.key === "Home" ? 0 : event.key === "End" ? mobileOrder.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    setActive(mobileOrder[next].key);
    tabs.current[next]?.focus();
  }
  return <div className={styles.lanesArea}>
    <div className={styles.laneTabs} role="tablist" aria-label="Movimentação das reservas no dia">
      {mobileOrder.map((lane, index) => <button key={lane.key} id={`reception-tab-${lane.key}`}
        ref={element => { tabs.current[index] = element; }} type="button" role="tab"
        aria-selected={active === lane.key} aria-controls={`reception-panel-${lane.key}`}
        tabIndex={active === lane.key ? 0 : -1} onClick={() => setActive(lane.key)}
        onKeyDown={event => onTabKeyDown(event, index)}>{lane.label}<span>{lane.count}</span></button>)}
    </div>
    <div className={styles.lanes}>
      {([mobileOrder[0], mobileOrder[2], mobileOrder[1]]).map(lane => <div key={lane.key}
        id={`reception-panel-${lane.key}`} className={styles.lanePanel} data-active={active === lane.key}
        role="tabpanel" aria-labelledby={`reception-tab-${lane.key}`} tabIndex={0}>{lane.content}</div>)}
    </div>
  </div>;
}
