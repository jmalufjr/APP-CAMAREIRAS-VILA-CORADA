import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mock = vi.hoisted(() => ({ identity: null as null | { username: string; readOnly: boolean; pageAccess: string[] },
  manage: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({ requestSessionIdentity: () => mock.identity }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-review.server", () => ({ manageConsumptionAccount: mock.manage }));
import { POST } from "./route";

const accountId = "00000000-0000-4000-8000-000000000001";
const request = (action: string) => new NextRequest("https://example.invalid/api/consumo/gerenciar", {
  method: "POST", body: JSON.stringify({ action, accountId, expectedReviewRevision: 1, expectedExclusionRevision: 0 }),
});

beforeEach(() => { mock.identity = null; mock.manage.mockReset(); });

it("bloqueia acesso não autorizado e usuários somente leitura", async () => {
  expect((await POST(request("exclude"))).status).toBe(403);
  mock.identity = { username: "qa", readOnly: true, pageAccess: ["consumption"] };
  expect((await POST(request("exclude"))).status).toBe(403);
  expect(mock.manage).not.toHaveBeenCalled();
});

it("encaminha a revisão sem aceitar alteração financeira do navegador", async () => {
  mock.identity = { username: "qa", readOnly: false, pageAccess: ["consumption"] };
  mock.manage.mockResolvedValue(2);
  expect((await POST(request("exclude"))).status).toBe(200);
  expect(mock.manage).toHaveBeenCalledWith({ accountId, action: "exclude",
    expectedReviewRevision: 1, expectedExclusionRevision: 0, actor: "qa" });
});

it("explica proteção financeira sem expor detalhes internos", async () => {
  mock.identity = { username: "qa", readOnly: false, pageAccess: ["consumption"] };
  mock.manage.mockRejectedValue(new Error("CONSUMPTION_HAS_DISTRIBUTION PRIVATE_DETAIL"));
  const response = await POST(request("exclude"));
  const body = JSON.stringify(await response.json());
  expect(response.status).toBe(409);
  expect(body).toContain("Estorne a distribuição");
  expect(body).not.toContain("PRIVATE_DETAIL");
});
