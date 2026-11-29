import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: { expenses: [] as Record<string, unknown>[], purchases: [] as Record<string, unknown>[] },
  failing: new Set<string>(),
  /** Tudo o que o leitor pediu ao banco, por tabela. */
  calls: [] as { table: string; method: string; args: unknown[] }[],
  writes: 0,
  clients: 0,
}));

// Banco do sistema principal em memória. O filtro "or" (pré-seleção por texto) é só registrado: quem decide o que
// é cupom é a regra pura, e o teste confere as duas coisas. Qualquer tentativa de gravar é contada.
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => {
  state.clients += 1;
  return { from: (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    const note = (method: string, ...args: unknown[]) => { state.calls.push({ table, method, args }); return query; };
    const write = () => { state.writes += 1; return query; };
    const query = {
      select: (...args: unknown[]) => note("select", ...args),
      or: (...args: unknown[]) => note("or", ...args),
      neq: (column: string, value: unknown) => { filters.push(row => row[column] !== value); return note("neq", column, value); },
      gte: (column: string, value: string) => { filters.push(row => String(row[column]) >= value); return note("gte", column, value); },
      lt: (column: string, value: string) => { filters.push(row => String(row[column]) < value); return note("lt", column, value); },
      order: (...args: unknown[]) => note("order", ...args),
      range: (from: number, to: number) => {
        note("range", from, to);
        if (state.failing.has(table)) return Promise.resolve({ data: null, error: { message: "synthetic failure" }, count: null });
        const rows = (state.tables[table as "expenses" | "purchases"] ?? []).filter(row => filters.every(filter => filter(row)));
        return Promise.resolve({ data: structuredClone(rows.slice(from, to + 1)), error: null, count: rows.length });
      },
      insert: write, update: write, upsert: write, delete: write,
    };
    return query;
  } };
} }));

import { listPurchaseCoupons, PURCHASE_COUPON_SCAN_LIMIT } from "./purchase-coupons.server";

const COUPON_KEY = "23261111222333000181650010000045211123456784";
const OTHER_COUPON_KEY = "23261011222333000181650020000000771876543210";
const INVOICE_KEY = "23261111222333000181550010000009001111122224";
const QR_LINK = `http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html?p=${COUPON_KEY}|2|1|1|0A1B2C3D4E5F`;
const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`;
const calls = (table: string, method: string) => state.calls.filter(call => call.table === table && call.method === method).map(call => call.args);

const ENVIRONMENT = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const name of ENVIRONMENT) saved[name] = process.env[name];
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://banco.sintetico.example";
  process.env.SUPABASE_URL = "https://banco.sintetico.example/";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "chave-sintetica";
  state.tables.expenses = [
    { id: id("1"), date: "2026-11-12", document_number: "4521", total_amount: 184.9, nfce_url: QR_LINK, notes: null, suppliers: { name: "Mercado Sintético", cpf_cnpj: "11.222.333/0001-81" } },
    { id: id("2"), date: "2026-11-05", document_number: null, total_amount: 900, nfce_url: INVOICE_KEY, notes: null, suppliers: { name: "Atacado Sintético", cpf_cnpj: null } },
    { id: id("3"), date: "2026-10-30", document_number: null, total_amount: "33.50", nfce_url: null, notes: `chave ${OTHER_COUPON_KEY}`, suppliers: null },
  ];
  state.tables.purchases = [
    { id: id("4"), date: "2026-11-20", supplier_name: "Padaria Aurora", document_number: null, total_amount: 40, notes: "https://nfce.sefaz.ce.gov.br/pages/consulta.html", status: "registrada", suppliers: null },
    { id: id("5"), date: "2026-11-21", supplier_name: "Loja Cancelada", document_number: COUPON_KEY, total_amount: 10, notes: null, status: "cancelada", suppliers: null },
    { id: id("6"), date: "2026-11-22", supplier_name: "Papelaria", document_number: "NF 88", total_amount: 15, notes: "observação comprida, com mais de quarenta e quatro letras, sem cupom nenhum", status: "registrada", suppliers: null },
  ];
  state.failing.clear();
  state.calls.length = 0;
  state.writes = 0;
  state.clients = 0;
});

afterEach(() => {
  for (const name of ENVIRONMENT) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

describe("leitura dos cupons lançados em Compras", () => {
  it("lista só o que é cupom, das duas origens, do mês pedido, sem gravar nada", async () => {
    const result = await listPurchaseCoupons({ month: "2026-11" });
    expect(result).toMatchObject({ state: "ready", complete: true, truncated: false });
    if (result.state !== "ready") throw new Error("leitura indisponível");
    expect(result.coupons.map(coupon => [coupon.id, coupon.supplierName, coupon.amountCents])).toEqual([
      [`purchase:${id("4")}`, "Padaria Aurora", 4000],
      [`expense:${id("1")}`, "Mercado Sintético", 18490],
    ]);
    expect(result.coupons[1]).toMatchObject({ number: "4521", supplierDocument: "11222333000181", accessKey: COUPON_KEY, consultUrl: QR_LINK,
      entryPath: `/historico/compras/${id("1")}/editar` });
    expect(result.coupons[0]).toMatchObject({ accessKey: null, entryPath: "/contabil/compras/relatorio?mes=2026-11" });
    expect(state.writes).toBe(0);
  });

  it("pede ao banco só lançamentos com cara de cupom, do mês, e nunca os cancelados", async () => {
    await listPurchaseCoupons({ month: "2026-12" });
    const wide = `*${"_".repeat(44)}*`;
    expect(calls("expenses", "or")).toEqual([[`nfce_url.not.is.null,document_number.like.${wide},notes.ilike.*nfce*,notes.like.${wide}`]]);
    expect(calls("purchases", "or")).toEqual([[`document_number.like.${wide},notes.ilike.*nfce*,notes.like.${wide}`]]);
    expect(calls("purchases", "neq")).toEqual([["status", "cancelada"]]);
    for (const table of ["expenses", "purchases"]) {
      expect(calls(table, "gte")).toEqual([["date", "2026-12-01"]]);
      expect(calls(table, "lt")).toEqual([["date", "2027-01-01"]]);
      expect(calls(table, "range")).toEqual([[0, PURCHASE_COUPON_SCAN_LIMIT - 1]]);
    }
    // Nenhuma coluna além das que a lista mostra; nada de dados de pagamento ou de quem lançou.
    expect(calls("expenses", "select")[0][0]).toBe("id,date,document_number,total_amount,nfce_url,notes,suppliers(name,cpf_cnpj)");
    expect(calls("purchases", "select")[0][0]).toBe("id,date,supplier_name,document_number,total_amount,notes,status,suppliers(name,cpf_cnpj)");
  });

  it("sem mês, traz todos os meses, do mais recente para o mais antigo", async () => {
    const result = await listPurchaseCoupons();
    if (result.state !== "ready") throw new Error("leitura indisponível");
    expect(result.coupons.map(coupon => coupon.date)).toEqual(["2026-11-20", "2026-11-12", "2026-10-30"]);
    expect(calls("expenses", "gte")).toEqual([]);
    expect(result.coupons[2]).toMatchObject({ supplierName: null, number: "77", amountCents: 3350 });
  });

  it("mês fora do formato não lê nada e não vira todos os meses", async () => {
    expect(await listPurchaseCoupons({ month: "2026-13" })).toEqual({ state: "ready", coupons: [], complete: true, truncated: false });
    expect(state.calls).toEqual([]);
  });

  it("uma origem fora do ar: a lista traz a outra e avisa que está incompleta", async () => {
    state.failing.add("purchases");
    const result = await listPurchaseCoupons({ month: "2026-11" });
    expect(result).toMatchObject({ state: "ready", complete: false });
    if (result.state === "ready") expect(result.coupons.map(coupon => coupon.id)).toEqual([`expense:${id("1")}`]);
  });

  it("as duas origens fora do ar: indisponível, nunca lista vazia", async () => {
    state.failing.add("purchases");
    state.failing.add("expenses");
    expect(await listPurchaseCoupons({ month: "2026-11" })).toEqual({ state: "unavailable", reason: "database" });
  });

  it("limite de leitura alcançado: a lista diz que pode haver mais", async () => {
    state.tables.expenses = Array.from({ length: PURCHASE_COUPON_SCAN_LIMIT + 1 }, () => ({ id: id("7"), date: "2026-11-01", document_number: null, total_amount: 1, nfce_url: "sem cupom", notes: null, suppliers: null }));
    expect(await listPurchaseCoupons({ month: "2026-11" })).toMatchObject({ state: "ready", truncated: true });
  });

  it("sem configuração, ou com a área apontando para outro banco, não lê nada", async () => {
    process.env.SUPABASE_URL = "https://outro-banco.example";
    expect(await listPurchaseCoupons({ month: "2026-11" })).toEqual({ state: "unavailable", reason: "configuration" });
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(await listPurchaseCoupons({ month: "2026-11" })).toEqual({ state: "unavailable", reason: "configuration" });
    expect(state.clients).toBe(0);
  });
});
