import "server-only";
import { createClient } from "@supabase/supabase-js";
import { FISCAL_ENV, NFCE_DEFAULTS, type NfceEnvironment } from "@/gestao/lib/integrations/fiscal/notes-contract";
import type { NumberingFacts } from "./health-view";

/**
 * Numeração da nota de consumo para a tela de Situação: a série configurada, o último número usado nela e os
 * números pulados. Só leitura (gestao.nfce_numbering, uma linha por ambiente e série); nada aqui reserva número,
 * escreve ou chama a SEFAZ. Falha de leitura nunca vira "nenhuma nota ainda": devolve available=false.
 */

type Env = Readonly<Record<string, string | undefined>>;
const PROPERTY_NAME = "Vila Corada";

function configuredEnvironment(env: Env): NfceEnvironment | null {
  const value = env[FISCAL_ENV.nfceEnvironment];
  return value === "homologation" || value === "production" ? value : null;
}

function configuredSeries(env: Env): number | null {
  const text = env[FISCAL_ENV.nfceSeries]?.trim() || String(NFCE_DEFAULTS.series);
  return /^\d{1,3}$/.test(text) ? Number(text) : null;
}

const wholeNumber = (value: unknown): number | null => {
  const number = typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number >= 0 ? number : null;
};

export async function getNfceNumbering(env: Env = process.env): Promise<NumberingFacts> {
  const environment = configuredEnvironment(env);
  const series = configuredSeries(env);
  const unread: NumberingFacts = { available: false, environment, series, lastNumber: null, retired: [] };
  // Sem ambiente ou sem série válida não existe numeração para ler: não é falha de leitura.
  if (!environment || series === null) return { ...unread, available: true };
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return unread;
  try {
    const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
    const property = await db.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
    const propertyId = (property.data as { id?: unknown } | null)?.id;
    if (property.error || typeof propertyId !== "string") return unread;
    const row = await db.from("nfce_numbering").select("last_number,retired_numbers")
      .eq("property_id", propertyId).eq("environment", environment).eq("series", series).maybeSingle();
    if (row.error) return unread;
    // Série que ainda não emitiu nada não tem linha: é zero de verdade, não falha.
    if (!row.data) return { available: true, environment, series, lastNumber: 0, retired: [] };
    const data = row.data as { last_number?: unknown; retired_numbers?: unknown };
    const lastNumber = wholeNumber(data.last_number);
    if (lastNumber === null) return unread;
    const retired = (Array.isArray(data.retired_numbers) ? data.retired_numbers : []).map(wholeNumber).filter((value): value is number => value !== null);
    return { available: true, environment, series, lastNumber, retired };
  } catch {
    return unread;
  }
}
