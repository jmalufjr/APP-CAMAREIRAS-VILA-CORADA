/** Entrada (seta para dentro, verde) e saída (seta para fora, vermelha). A cor é dada por quem usa, pelo data-flow-arrow. */
const PATHS = { in: "M18 6 7 17M7 8v9h9", out: "M6 18 17 7M8 7h9v9" } as const;
export function FlowArrow({ flow }: { flow: keyof typeof PATHS }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true" data-flow-arrow={flow}><path d={PATHS[flow]}/></svg>;
}
