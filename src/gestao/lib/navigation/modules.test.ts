import { describe, expect, it } from "vitest";
import { isPlannedModule, plannedModules } from "./modules";

describe("plannedModules", () => {
  it("mantém somente o escopo aprovado", () => {
    expect(plannedModules).toEqual(["financeiro", "reservas", "consumos"]);
  });

  it("valida módulos conhecidos", () => {
    expect(isPlannedModule("reservas")).toBe(true);
    expect(isPlannedModule("integração-bb")).toBe(false);
  });
});
