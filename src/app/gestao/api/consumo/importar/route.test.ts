import { expect, it } from "vitest";
import { POST } from "./route";

it("desativa a importação separada para preservar a associação atômica", async () => {
  const response = await POST();
  expect(response.status).toBe(410);
  expect(await response.json()).toEqual({
    error: "Esta ação foi substituída pela associação da conta à reserva. Atualize a página.",
  });
});
