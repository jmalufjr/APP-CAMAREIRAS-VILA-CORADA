import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("server-only", () => ({}));

import { SESSION_COOKIE } from "@/gestao/lib/auth/session-auth.server";
import * as login from "./login/route";
import * as logout from "./logout/route";

describe("rotas de sessão da área depois do fim do login próprio", () => {
  it("o login por usuário e senha não autentica mais: 404 e nenhum cookie", async () => {
    for (const handler of [login.GET, login.POST]) {
      const response = handler();
      expect(response.status).toBe(404);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("voltar ao sistema apaga só o cookie da área e leva para a entrada do sistema principal", async () => {
    const response = await logout.POST(new NextRequest("https://production.example.test/gestao/api/auth/logout", { method: "POST" }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://production.example.test/");
    const cookies = response.cookies.getAll();
    expect(cookies.map((cookie) => cookie.name)).toEqual([SESSION_COOKIE]);
    expect(cookies[0].value).toBe("");
    expect(cookies[0].maxAge).toBe(0);
    expect(cookies[0].path).toBe("/gestao");
  });
});
