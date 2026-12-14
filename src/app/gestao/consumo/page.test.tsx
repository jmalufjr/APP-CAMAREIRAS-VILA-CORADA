import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, getAll: () => [] }) }));
vi.mock("@/gestao/lib/auth/session-auth.server", () => ({ getBoundSessionIdentity: () => null }));

const { getDashboard, listAccounts, listRooms, listImported, listReviews, listExclusions, getStays, getGuestNames, getStoredNames } = vi.hoisted(() => ({ getDashboard: vi.fn(), listAccounts: vi.fn(), listRooms: vi.fn(), listImported: vi.fn(), listReviews: vi.fn(), listExclusions: vi.fn(), getStays: vi.fn(), getGuestNames: vi.fn(), getStoredNames: vi.fn() }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-dashboard-source.server", () => ({ getConsumptionDashboardSourceForPage: getDashboard }));
vi.mock("@/gestao/lib/integrations/consumos/consumos-client.server", () => ({
  listConsumptionAccounts: listAccounts, listConsumptionRooms: listRooms,
}));
vi.mock("@/gestao/lib/integrations/consumos/consumption-charge.server", () => ({ listImportedConsumptionCharges: listImported }));
vi.mock("@/gestao/lib/integrations/consumos/consumption-review.server", () => ({ listConsumptionReviews: listReviews, listConsumptionExclusions: listExclusions }));
vi.mock("@/gestao/lib/integrations/stays/stays-hospitality.server", () => ({ getStaysHospitalitySnapshotForPage: getStays, getVisiblePrimaryGuestNames: getGuestNames }));
vi.mock("@/gestao/lib/finance/manual-reservation-transactions.server", () => ({ listKnownGuestNamesByReservation: getStoredNames }));
const { listAfterCheckout } = vi.hoisted(() => ({ listAfterCheckout: vi.fn() }));
vi.mock("@/gestao/lib/integrations/consumos/unpaid-consumption-bills.server", () => ({ listUnpaidConsumptionAfterCheckout: listAfterCheckout }));

import ConsumptionPage from "./page";

function account(id: string, status: "open" | "closed_pending_payment" | "paid") {
  return {
    account_id: id, status, room_id: "room-1", room_number: "1", guest_slot: "unica", version: 1,
    reservation: { stays_id: null, link_status: "unlinked" }, items: [],
    payment_data_quality: "not_recorded",
    totals: { gross_cents: 1000, service_charge_cents: 0, total_cents: 1000, reported_paid_cents: null },
    updated_at: "2026-09-24T12:00:00Z",
  };
}

describe("página de Consumo", () => {
  beforeEach(() => {
    getDashboard.mockReset(); listAccounts.mockReset(); listRooms.mockReset(); listImported.mockReset(); listReviews.mockReset(); listExclusions.mockReset(); getStays.mockReset(); getGuestNames.mockReset(); getStoredNames.mockReset();
    getDashboard.mockImplementation(async () => { const [result, rooms] = await Promise.all([listAccounts(), listRooms()]);
      return { result, rooms, state: "live", observedAt: null, asOfEpochMs: Date.now(), canOperate: result.state === "ready" && rooms !== null }; });
    listRooms.mockResolvedValue([]); listImported.mockResolvedValue({ state: "connected", charges: [] });
    listReviews.mockResolvedValue({ state: "connected", reviews: [] });
    listExclusions.mockResolvedValue({ state: "connected", exclusions: [] });
    getStays.mockResolvedValue({ state: "connected", complete: true, syncedAt: new Date().toISOString(), reservations: [] });
    getGuestNames.mockResolvedValue(new Map());
    getStoredNames.mockResolvedValue(new Map());
    listAfterCheckout.mockReset(); listAfterCheckout.mockResolvedValue({ state: "ready", bills: [] });
  });

  it("alerta contas abertas depois do check-out, com link para a reserva", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [] });
    getStays.mockResolvedValue({ state: "connected", complete: true, syncedAt: new Date().toISOString(),
      reservations: [{ externalId: "stays-1", reference: "RX02J" }] });
    listAfterCheckout.mockResolvedValue({ state: "ready", bills: [{ accountId: "bill-1", roomNumber: "6", status: "open",
      reservationExternalId: "stays-1", guestName: "Klara", stayCheckIn: "2026-12-08", stayCheckOut: "2026-12-11", totalCents: 1320,
      items: [{ id: "minibar:agua", description: "Água com gás", quantity: 2, totalCents: 1320 }] }] });
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Contas abertas depois do check-out");
    expect(html).toContain("Suíte 6"); expect(html).toContain("Klara"); expect(html).toMatch(/R\$\s13,20/);
    expect(html).toContain("Check-out em 11/12/2026"); expect(html).toMatch(/há \d+ dias?/);
    expect(html).toContain("/reservas/RX02J"); expect(html).toContain("Reserva RX02J");
  });

  it("mostra estado vazio e não esconde falha na leitura do alerta", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [] });
    let html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Nenhuma conta aberta de hóspede que já saiu.");
    listAfterCheckout.mockResolvedValue({ state: "unavailable", issue: "database_error" });
    html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Não foi possível conferir as contas depois do check-out");
    expect(html).not.toContain("Nenhuma conta aberta de hóspede que já saiu.");
  });

  it("não inventa contas nem fala em token quando a leitura direta falha", async () => {
    listAccounts.mockResolvedValue({ state: "unavailable", source: "production", issue: "database_error" });
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Não foi possível consultar os consumos");
    expect(html).toContain("database_error");
    expect(html).not.toContain("Contas encontradas");
    expect(html).not.toContain("não configurada");
    expect(html).not.toContain("token");
    expect(html).not.toContain("homologação");
  });

  it("identifica o retrato salvo e mantém validação no servidor ao salvar", async () => {
    getDashboard.mockResolvedValue({ result: { state: "ready", source: "production", accounts: [account("saved", "open")] },
      rooms: [], state: "stored", observedAt: "2026-10-03T10:00:00Z", asOfEpochMs: Date.parse("2026-10-03T10:05:00Z"),
      canOperate: true });
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "open" }) }));
    expect(html).toContain("Dados salvos de");
    expect(html).toContain("origem será validada novamente ao salvar");
  });

  it("identifica contas reais sem chamá-las de dados sintéticos", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [] });
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Origem em leitura · Dados reais");
    expect(html).toContain("Nenhuma conta de consumo registrada");
    expect(html).toContain("lidas direto do sistema da pousada");
    expect(html).not.toContain("Dados sintéticos");
  });

  it("inicia consultas independentes antes de a lista de contas terminar, sem depender de token", async () => {
    let finishAccounts!: (value: unknown) => void;
    listAccounts.mockReturnValue(new Promise(resolve => { finishAccounts = resolve; }));
    const rendering = ConsumptionPage({ searchParams: Promise.resolve({}) });
    expect(listRooms).toHaveBeenCalledOnce();
    expect(getStays).toHaveBeenCalledOnce();
    finishAccounts({ state: "ready", source: "production", accounts: [] });
    await rendering;
    vi.unstubAllEnvs();
  });

  it("evita busca adicional de nomes quando a Stays já informa o hóspede", async () => {
    vi.stubEnv("CONSUMOS_CHARGE_IMPORT_ENABLED", "true");
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [
      { ...account("account-1", "open"), reservation: { stays_id: "reservation-1", link_status: "linked" } },
    ] });
    listRooms.mockResolvedValue([{ id: "room-1", number: "1", stays_listing_id: "listing-1" }]);
    getStays.mockResolvedValue({ state: "connected", complete: true, syncedAt: new Date().toISOString(), reservations: [{ externalId: "reservation-1",
      reference: "REF-1", listingId: "listing-1", status: "reserved", currency: "BRL",
      primaryGuestName: "Pessoa sintética", checkInDate: "2026-09-24", checkOutDate: "2026-09-25" }] });
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "open" }) }));
    expect(html).toContain("Pessoa sintética");
    expect(html).toContain("Check-out da reserva:");
    expect(html).toContain("25/09/2026");
    expect(html).toContain("24/09/2026 a 25/09/2026");
    expect(html).not.toContain("2026-09-24 a 2026-09-25");
    expect(getStoredNames).not.toHaveBeenCalled();
    expect(getGuestNames).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("abre em Abertas e mantém contas pendentes acessíveis sem a aba Fechadas", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [
      account("open-one", "open"), account("pending-one", "closed_pending_payment"), account("paid-one", "paid"),
    ] });
    const initial = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(initial).toContain('data-group="open"');
    expect(initial).toContain("1 conta nesta etapa");
    expect(initial).toContain("Revisar pendências");
    expect(initial).toContain("tab=closed");
    expect(initial).not.toContain('>Fechadas<span>');
    const pending = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "closed" }) }));
    expect(pending).toContain("Pendentes de associação");
    expect(pending).toContain("2 contas nesta etapa");
    expect(pending).toContain("Fechada · pagamento pendente");
    expect(pending).toContain("Pagamento informado");
    expect(pending).not.toContain("Finalizada no Vila Corada");
  });

  it("não mostra acesso a pendências quando todas as contas estão classificadas", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [account("open-one", "open")] });
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(html).not.toContain("Revisar pendências");
    expect(html).not.toContain("tab=closed");
  });

  it("pagina a aba ativa e preserva filtros", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [
      ...Array.from({ length: 21 }, (_, index) => account(`open-${index}`, "open")),
      ...Array.from({ length: 22 }, (_, index) => account(`paid-${index}`, "paid")),
    ] });
    const first = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(first).toContain("page=2");
    expect((first.match(/<article/g) ?? []).length).toBe(20);

    const second = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ page: "2" }) }));
    expect((second.match(/<article/g) ?? []).length).toBe(1);
    const onlyOpen = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "open" }) }));
    expect(onlyOpen).toContain('data-group="open"');
    expect((onlyOpen.match(/<article/g) ?? []).length).toBe(20);
    const pendingSecond = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "closed", page: "2" }) }));
    expect((pendingSecond.match(/<article/g) ?? []).length).toBe(2);
  });

  it("mostra destino integrado sem seletor manual", async () => {
    vi.stubEnv("CONSUMOS_CHARGE_IMPORT_ENABLED", "true");
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [{
      ...account("account-1", "closed_pending_payment"),
      reservation: { stays_id: "reservation-1", link_status: "linked" }, totals: { gross_cents: 1000, service_charge_cents: 0, total_cents: 1000, reported_paid_cents: null },
    }] });
    listRooms.mockResolvedValue([{ id: "room-1", number: "1", stays_listing_id: "listing-1" }]);
    getStays.mockResolvedValue({ state: "connected", complete: true, syncedAt: new Date().toISOString(), reservations: [
      { externalId: "reservation-1", reference: "REF-1", listingId: "listing-1", status: "reserved", currency: "BRL", primaryGuestName: "Pessoa sintética", checkInDate: "2026-09-24", checkOutDate: "2026-09-25" },
      { externalId: "reservation-2", reference: "REF-2", listingId: "listing-2", status: "reserved", currency: "BRL", primaryGuestName: "Outra pessoa", checkInDate: "2026-09-24", checkOutDate: "2026-09-25" },
    ] });
    listImported.mockResolvedValue({ state: "connected", charges: [{ accountId: "account-1", reservationExternalId: "reservation-1", reservationReference: "REF-1", distributedCents: 0, amountCents: 1000, sourceVersion: 1, status: "active" }] });
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "finalized" }) }));
    expect(html).toContain("Reserva associada");
    expect(html).toContain('href="/gestao/reservas/REF-1"');
    expect(html).toContain("Ir para reserva");
    expect(html).toContain("REF-1");
    expect(html).toContain("Pessoa sintética");
    expect(html).not.toContain("Reserva de destino");
    expect(html).toMatch(/Hóspede<\/span><strong[^>]*>Pessoa sintética<\/strong>/);
    expect(html).not.toContain("Outra pessoa");
    vi.unstubAllEnvs();
  });

  it("recupera o nome faltante pelo ID exato e não atribui nome por suíte", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [
      { ...account("linked", "open"), reservation: { stays_id: "reservation-1", link_status: "linked" } },
      account("unlinked", "open"),
    ] });
    getStays.mockResolvedValue({ state: "connected", complete: true, syncedAt: new Date().toISOString(), reservations: [
      { externalId: "reservation-1", reference: "REF-1", listingId: "listing-1", primaryGuestName: null },
    ] });
    getGuestNames.mockResolvedValue(new Map([["reservation-1", "Pessoa verificada"]]));
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "open" }) }));
    expect(getGuestNames).toHaveBeenCalledWith([expect.objectContaining({ externalId: "reservation-1" })]);
    expect(html.match(/Pessoa verificada/g)).toHaveLength(1);
    expect(html).toContain("Sem nome verificado");
  });

  it("não busca hóspedes de outras reservas da suíte sem ID informado", async () => {
    vi.stubEnv("CONSUMOS_CHARGE_IMPORT_ENABLED", "true");
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [{
      ...account("account-1", "closed_pending_payment"),
      totals: { gross_cents: 1000, service_charge_cents: 0, total_cents: 1000, reported_paid_cents: null },
    }] });
    listRooms.mockResolvedValue([{ id: "room-1", number: "1", stays_listing_id: "listing-1" }]);
    getStays.mockResolvedValue({ state: "connected", complete: true, syncedAt: new Date().toISOString(), reservations: [
      { externalId: "reservation-1", reference: "REF-1", listingId: "listing-1", status: "reserved", currency: "BRL", primaryGuestName: null, checkInDate: "2026-09-24", checkOutDate: "2026-09-25" },
      { externalId: "reservation-2", reference: "REF-2", listingId: "listing-1", status: "reserved", currency: "BRL", primaryGuestName: "Hóspede a conferir", checkInDate: "2026-09-26", checkOutDate: "2026-09-27" },
      { externalId: "reservation-3", reference: "REF-3", listingId: "listing-2", status: "reserved", currency: "BRL", primaryGuestName: null, checkInDate: "2026-09-26", checkOutDate: "2026-09-27" },
    ] });
    getStoredNames.mockResolvedValue(new Map([["reservation-1", "Pessoa armazenada"]]));
    getGuestNames.mockResolvedValue(new Map([["reservation-2", "Pessoa consultada"]]));
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "closed" }) }));
    expect(getStoredNames).not.toHaveBeenCalled();
    expect(getGuestNames).not.toHaveBeenCalled();
    expect(html).toContain("Sem ID Stays informado pelo app");
    expect(html).not.toContain("REF-3");
    expect(html).not.toContain("Motivo da conferência");
    expect(html).toContain("Sem nome verificado");
    vi.unstubAllEnvs();
  });

  it("coloca associadas e fechadas zeradas em Finalizadas, sem exigir baixa financeira", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [
      account("97000000-0000-4000-8000-000000000010", "paid"),
      { ...account("97000000-0000-4000-8000-000000000011", "paid"),
        totals: { gross_cents: 0, service_charge_cents: 0, total_cents: 0, reported_paid_cents: null } },
      account("97000000-0000-4000-8000-000000000012", "paid"),
    ] });
    listReviews.mockResolvedValue({ state: "connected", reviews: [{
      accountId: "97000000-0000-4000-8000-000000000012", reservationExternalId: "reservation-1",
      reservationReference: "REF-1", sourceVersion: 1, sourceTotalCents: 1000,
      state: "linked", revision: 1, finalizedAt: null,
    }] });
    const closed = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "closed" }) }));
    const finalized = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "finalized" }) }));
    expect((closed.match(/<article/g) ?? []).length).toBe(1);
    expect((finalized.match(/<article/g) ?? []).length).toBe(2);
    expect(finalized).toContain("Sem cobrança");
    expect(finalized).toContain("Associada");
    expect(finalized).toContain('href="/gestao/reservas/REF-1"');
    expect(closed).not.toContain("Reabrir conferência anterior");
  });

  it("mantém conta aberta zerada em Abertas porque ainda pode receber itens", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [{
      ...account("open-zero", "open"),
      totals: { gross_cents: 0, service_charge_cents: 0, total_cents: 0, reported_paid_cents: null },
    }] });
    const open = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "open" }) }));
    const finalized = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "finalized" }) }));
    expect((open.match(/<article/g) ?? []).length).toBe(1);
    expect((finalized.match(/<article/g) ?? []).length).toBe(0);
  });

  it("separa excluídas das abas operacionais e permite restauração local", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [
      account("97000000-0000-4000-8000-000000000020", "paid"),
      account("97000000-0000-4000-8000-000000000021", "paid"),
    ] });
    listExclusions.mockResolvedValue({ state: "connected", exclusions: [{
      accountId: "97000000-0000-4000-8000-000000000021", excluded: true, revision: 1,
      changedAt: "2026-09-26T12:00:00Z",
    }] });
    const closed = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "closed" }) }));
    const excluded = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({ tab: "excluded" }) }));
    expect((closed.match(/<article/g) ?? []).length).toBe(1);
    expect((excluded.match(/<article/g) ?? []).length).toBe(1);
    expect(excluded).toContain("Excluída localmente");
    expect(excluded).toContain("Restaurar");
  });

  it("não classifica contas quando a revisão local está indisponível", async () => {
    listAccounts.mockResolvedValue({ state: "ready", source: "production", accounts: [account("account-1", "paid")] });
    listReviews.mockResolvedValue({ state: "unavailable", reviews: [] });
    const html = renderToStaticMarkup(await ConsumptionPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Conferência indisponível");
    expect(html).not.toContain("<article");
    expect(html).not.toContain("1 conta nesta etapa");
  });
});
