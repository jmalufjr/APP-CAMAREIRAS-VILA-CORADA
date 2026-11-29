import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({ session: true, admin: true, panel: vi.fn() }));
vi.mock("@/gestao/lib/auth/manual-transaction-request-auth.server", () => ({
  requestHasDirectorSession: () => mocks.session, requestSessionIdentity: () => mocks.session ? { username: "synthetic-admin", pageAccess: ["reservations"] } : null }));
vi.mock("@/gestao/lib/integrations/fiscal/fiscal-auth.server", () => ({ canStartFiscalSync: async () => mocks.admin }));
vi.mock("@/gestao/lib/integrations/fiscal/nfce-reservation-notes.server", () => ({
  getReservationNotesPanel: mocks.panel,
  reservationNotesErrorMessage: (error: unknown) => error instanceof Error && error.message === "RESERVATION_NOT_FOUND"
    ? { code: "RESERVATION_NOT_FOUND", message: "Reserva não encontrada.", status: 404 }
    : { code: "SOURCE_UNAVAILABLE", message: "Não foi possível consultar as notas desta reserva agora. Tente de novo em instantes.", status: 503 } }));

import { GET } from "./route";

const request = () => new NextRequest("https://example.test/gestao/api/reservations/QA01/notes");
const params = { params: Promise.resolve({ reference: "QA01" }) };
const panel = { reference: "QA01", reservationExternalId: "stays-synthetic", lodging: { state: "pending" }, consumption: { state: "not_applicable", accounts: [] } };

beforeEach(() => { mocks.session = true; mocks.admin = true; mocks.panel.mockReset().mockResolvedValue(panel); });

describe("reservation notes route", () => {
  it("returns the panel summary and whether the logged-in person may issue", async () => {
    const response = await GET(request(), params);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ ok: true, canIssue: true, ...panel });
    expect(mocks.panel).toHaveBeenCalledExactlyOnceWith("QA01");
    mocks.admin = false;
    expect(await (await GET(request(), params)).json()).toMatchObject({ ok: true, canIssue: false, reference: "QA01" });
  });

  it("o caminho do XML da nota de hospedagem só vai para quem é administrador da área fiscal", async () => {
    const withXml = { ...panel, lodging: { state: "issued", pdfHref: "/gestao/api/reservations/invoices/inv-1/pdf", xmlHref: "/gestao/api/reservations/invoices/inv-1/xml" } };
    mocks.panel.mockResolvedValue(withXml);
    expect((await (await GET(request(), params)).json()).lodging).toEqual(withXml.lodging);
    mocks.admin = false;
    expect((await (await GET(request(), params)).json()).lodging).toEqual({ ...withXml.lodging, xmlHref: null });
  });

  it("requires a session with access to reservations and reads nothing without it", async () => {
    mocks.session = false;
    const response = await GET(request(), params);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, code: "UNAUTHENTICATED", message: "Sua sessão terminou. Entre de novo para continuar." });
    expect(mocks.panel).not.toHaveBeenCalled();
  });

  it("answers with a plain sentence when the reservation is unknown or the readings are out", async () => {
    mocks.panel.mockRejectedValueOnce(new Error("RESERVATION_NOT_FOUND"));
    let response = await GET(request(), params);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false, code: "RESERVATION_NOT_FOUND", message: "Reserva não encontrada." });
    mocks.panel.mockRejectedValueOnce(new Error("timeout reading stays"));
    response = await GET(request(), params);
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("timeout");
  });
});
