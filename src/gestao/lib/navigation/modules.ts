export const plannedModules = ["financeiro", "reservas", "consumos"] as const;

export type PlannedModule = (typeof plannedModules)[number];

export function isPlannedModule(value: string): value is PlannedModule {
  return plannedModules.includes(value as PlannedModule);
}
