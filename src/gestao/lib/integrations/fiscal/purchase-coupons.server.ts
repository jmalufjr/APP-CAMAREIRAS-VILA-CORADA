import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { couponFromPurchaseRow, mergePurchaseCoupons, type PurchaseCoupon, type PurchaseCouponOrigin } from "./purchase-coupons";

/**
 * LEITURA dos cupons de compra (NFC-e) lançados no módulo de compras do sistema principal (schema public).
 *
 * A SEFAZ não entrega NFC-e para quem comprou; o que existe é o que foi lançado em Compras com o link do QR code
 * ou a chave de 44 números do cupom. São duas origens: o cadastro antigo (expenses, que tem o campo
 * "Link/código da nota fiscal") e o atual (purchases, onde a chave só pode estar no número da nota ou nas
 * observações). O banco só pré-seleciona os lançamentos com cara de cupom; quem decide é purchase-coupons.ts.
 *
 * Somente leitura, como os leitores de consumo da área: nada aqui grava em tabela nenhuma do sistema principal.
 * Falha de leitura nunca vira "não existe": a função devolve "unavailable" ou marca a lista como incompleta.
 * Nunca registrar dados dos lançamentos em log.
 */

type DirectClient = ReturnType<typeof createAdminClient>;
type Row = Record<string, unknown>;

/** Lançamentos lidos por origem a cada consulta. Um mês de pousada fica muito abaixo disso. */
export const PURCHASE_COUPON_SCAN_LIMIT = 1000;

/** Texto com 44 caracteres ou mais: é o tamanho de uma chave, e nenhum número de nota comum chega perto. */
const LONG_TEXT = `*${"_".repeat(44)}*`;
const EXPENSE_CANDIDATES = `nfce_url.not.is.null,document_number.like.${LONG_TEXT},notes.ilike.*nfce*,notes.like.${LONG_TEXT}`;
const PURCHASE_CANDIDATES = `document_number.like.${LONG_TEXT},notes.ilike.*nfce*,notes.like.${LONG_TEXT}`;

export type PurchaseCouponRead =
  | { state: "unavailable"; reason: "configuration" | "database" }
  | {
      state: "ready";
      /** Do mais recente para o mais antigo, sem repetir o mesmo cupom. */
      coupons: PurchaseCoupon[];
      /** false quando uma das duas origens não pôde ser lida (a lista traz só a outra). */
      complete: boolean;
      /** true quando o limite de leitura foi alcançado e pode haver cupons mais antigos fora da lista. */
      truncated: boolean;
    };

const sameAddress = (a: string, b: string) => a.trim().replace(/\/+$/, "").toLowerCase() === b.trim().replace(/\/+$/, "").toLowerCase();

/** Mesma regra dos leitores de consumo: ler de um banco quando a área grava em outro nunca passa em silêncio. */
function directClient(): DirectClient | null {
  const address = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!address || !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) return null;
  const areaAddress = process.env.SUPABASE_URL?.trim();
  if (areaAddress && !sameAddress(areaAddress, address)) return null;
  return createAdminClient();
}

/** Primeiro e último dia (exclusivo) de um mês AAAA-MM, para a coluna de data da compra. */
function monthDays(month: string | null | undefined): { from: string; to: string } | null {
  if (!month || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [year, index] = month.split("-").map(Number);
  const next = index === 12 ? `${year + 1}-01` : `${year}-${String(index + 1).padStart(2, "0")}`;
  return { from: `${month}-01`, to: `${next}-01` };
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const amount = (value: unknown): number | string | null => (typeof value === "number" || typeof value === "string" ? value : null);

function supplierOf(row: Row): { name: string | null; document: string | null } {
  const joined = Array.isArray(row.suppliers) ? row.suppliers[0] : row.suppliers;
  const supplier = joined && typeof joined === "object" ? joined as Row : {};
  return { name: text(supplier.name) ?? text(row.supplier_name), document: text(supplier.cpf_cnpj) };
}

type SourceRead = { ok: true; coupons: PurchaseCoupon[]; truncated: boolean } | { ok: false };

async function readSource(client: DirectClient, origin: PurchaseCouponOrigin, range: { from: string; to: string } | null): Promise<SourceRead> {
  try {
    let query = origin === "expense"
      ? client.from("expenses").select("id,date,document_number,total_amount,nfce_url,notes,suppliers(name,cpf_cnpj)", { count: "exact" }).or(EXPENSE_CANDIDATES)
      : client.from("purchases").select("id,date,supplier_name,document_number,total_amount,notes,status,suppliers(name,cpf_cnpj)", { count: "exact" })
        .neq("status", "cancelada").or(PURCHASE_CANDIDATES);
    if (range) query = query.gte("date", range.from).lt("date", range.to);
    const { data, error, count } = await query.order("date", { ascending: false }).order("created_at", { ascending: false })
      .range(0, PURCHASE_COUPON_SCAN_LIMIT - 1);
    if (error || !Array.isArray(data)) return { ok: false };
    const coupons = (data as unknown as Row[]).flatMap(row => {
      const supplier = supplierOf(row);
      const coupon = couponFromPurchaseRow({
        origin, id: String(row.id ?? ""), date: String(row.date ?? ""), supplierName: supplier.name, supplierDocument: supplier.document,
        documentNumber: text(row.document_number), totalAmount: amount(row.total_amount), link: text(row.nfce_url), notes: text(row.notes),
      });
      return coupon ? [coupon] : [];
    });
    return { ok: true, coupons, truncated: (count ?? data.length) > data.length };
  } catch {
    return { ok: false };
  }
}

/**
 * Cupons de compra lançados em Compras. Com "month" (AAAA-MM), só os daquele mês, pela data da compra; sem mês,
 * os mais recentes de todos os meses, até o limite de leitura. Busca por fornecedor, totais e páginas são feitos
 * por quem chama, com as funções de purchase-coupons.ts: uma leitura serve ao resumo e à lista.
 */
export async function listPurchaseCoupons(filters: { month?: string | null } = {}): Promise<PurchaseCouponRead> {
  let client: DirectClient | null;
  try { client = directClient(); } catch { client = null; }
  if (!client) return { state: "unavailable", reason: "configuration" };
  const range = monthDays(filters.month);
  if (filters.month && !range) return { state: "ready", coupons: [], complete: true, truncated: false };
  const [expenses, purchases] = await Promise.all([readSource(client, "expense", range), readSource(client, "purchase", range)]);
  if (!expenses.ok && !purchases.ok) return { state: "unavailable", reason: "database" };
  return {
    state: "ready",
    coupons: mergePurchaseCoupons([...(expenses.ok ? expenses.coupons : []), ...(purchases.ok ? purchases.coupons : [])]),
    complete: expenses.ok && purchases.ok,
    truncated: (expenses.ok && expenses.truncated) || (purchases.ok && purchases.truncated),
  };
}
