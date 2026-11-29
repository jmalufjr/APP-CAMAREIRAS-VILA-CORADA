import "server-only";

import { createClient } from "@supabase/supabase-js";
import {
  fiscalDbErrorCode,
  type AcquireFiscalDfeRunArgs, type AcquireFiscalDfeRunResult, type DfeIngestResult, type DfeRunOutcome, type DfeRunTrigger,
  type DfeSource, type FiscalCollectionSource, type IngestFiscalDfeBatchArgs, type ReleaseFiscalDfeRunArgs,
} from "../notes-contract";
import { DFE_ACKNOWLEDGEMENT_MAX_ATTEMPTS, DFE_FULL_FETCH_MAX_ATTEMPTS, type DfePendingNote, type DfeRunStore } from "./dfe-sync.server";

/**
 * Banco da coleta: só as três funções criadas pela migration 04 (trava, lote com NSU monótono, soltar a trava)
 * e a atualização direta das seis colunas de manifestação liberadas por grant de coluna.
 * Erros levam só um código: nunca o texto cru do banco.
 */

const PROPERTY_NAME = "Vila Corada";

function connect(url: string, key: string) {
  return createClient(url, key, { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
}
export type DfeDatabase = { client: ReturnType<typeof connect>; propertyId: string };

function storeError(error: { message?: string | null } | null, fallback: string): Error {
  return new Error(fiscalDbErrorCode(error) ?? fallback);
}

export async function openDfeDatabase(env: Record<string, string | undefined> = process.env): Promise<DfeDatabase> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("FISCAL_STORE_UNCONFIGURED");
  const client = connect(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const { data, error } = await client.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
  if (error || !data?.id) throw new Error("FISCAL_PROPERTY_UNAVAILABLE");
  return { client, propertyId: data.id as string };
}

function actorName(actor: string): string {
  return actor.replace(/\s+/g, " ").trim().slice(0, 120) || "sistema";
}

/** Só a trava de execução (usada também pela NFS-e, cujo cursor continua no acervo do ADN). */
export function createCollectionLock(db: DfeDatabase, source: FiscalCollectionSource, trigger: DfeRunTrigger, actor: string) {
  return {
    async acquire(): Promise<AcquireFiscalDfeRunResult> {
      const args: AcquireFiscalDfeRunArgs = { target_property: db.propertyId, target_source: source, trigger_name: trigger, actor_name: actorName(actor) };
      const { data, error } = await db.client.rpc("acquire_fiscal_dfe_run", args);
      if (error || !data || typeof data !== "object") throw storeError(error, "FISCAL_STORE_UNAVAILABLE");
      const answer = data as AcquireFiscalDfeRunResult;
      if (answer.acquired === true && typeof answer.token !== "string") throw new Error("FISCAL_STORE_UNAVAILABLE");
      return answer;
    },
    async release(token: string, outcome: DfeRunOutcome): Promise<boolean> {
      const args: ReleaseFiscalDfeRunArgs = {
        target_property: db.propertyId, target_source: source, run_token: token,
        outcome: {
          status: outcome.status,
          ...(outcome.status_code ? { status_code: outcome.status_code.slice(0, 40) } : {}),
          ...(outcome.message ? { message: outcome.message.slice(0, 300) } : {}),
          ...(outcome.blocked_until ? { blocked_until: outcome.blocked_until } : {}),
          ...(outcome.documents === undefined ? {} : { documents: outcome.documents }),
          ...(outcome.batches === undefined ? {} : { batches: outcome.batches }),
        },
      };
      const { data, error } = await db.client.rpc("release_fiscal_dfe_run", args);
      if (error) throw storeError(error, "FISCAL_STORE_UNAVAILABLE");
      return data === true;
    },
  };
}

type PendingRow = { access_key: string | null; manifestation_attempts?: number | null; full_fetch_attempts?: number | null };

export function createDfeRunStore(db: DfeDatabase, source: DfeSource, trigger: DfeRunTrigger, actor: string): DfeRunStore {
  const lock = createCollectionLock(db, source, trigger, actor);
  // Sempre presas à pousada e à fonte; as atualizações alcançam todas as linhas da mesma nota (resumo e completa).
  const documents = () => db.client.from("fiscal_dfe_documents");
  const unique = (rows: PendingRow[], attempts: (row: PendingRow) => number, limit: number): DfePendingNote[] => {
    const seen = new Set<string>();
    const notes: DfePendingNote[] = [];
    for (const row of rows) {
      if (!row.access_key || !/^\d{44}$/.test(row.access_key) || seen.has(row.access_key)) continue;
      seen.add(row.access_key);
      notes.push({ accessKey: row.access_key, attempts: attempts(row) });
      if (notes.length >= limit) break;
    }
    return notes;
  };
  return {
    acquire: lock.acquire,
    release: lock.release,
    async ingest(token, expectedUltNsu, changes, entries): Promise<DfeIngestResult> {
      const args: IngestFiscalDfeBatchArgs = {
        target_property: db.propertyId, target_source: source, run_token: token,
        expected_ult_nsu: expectedUltNsu, cursor_changes: changes, payload: entries,
      };
      const { data, error } = await db.client.rpc("ingest_fiscal_dfe_batch", args);
      if (error || !data || typeof data !== "object") throw storeError(error, "FISCAL_STORE_FAILED");
      const saved = data as DfeIngestResult;
      if (typeof saved.ult_nsu !== "string" || !/^\d{15}$/.test(saved.ult_nsu)) throw new Error("FISCAL_STORE_FAILED");
      return { ult_nsu: saved.ult_nsu, max_nsu: String(saved.max_nsu), inserted: Number(saved.inserted) || 0, duplicates: Number(saved.duplicates) || 0 };
    },
    async pendingAcknowledgements(issuedSince, retryBefore, limit) {
      const { data, error } = await documents().select("access_key,manifestation_attempts")
        .eq("property_id", db.propertyId).eq("source", source).eq("kind", "summary").eq("is_current", true)
        .eq("situation", "authorized").in("manifestation_state", ["none", "failed"])
        .lt("manifestation_attempts", DFE_ACKNOWLEDGEMENT_MAX_ATTEMPTS).gte("issued_at", issuedSince)
        .or(`manifestation_at.is.null,manifestation_at.lt."${retryBefore}"`)
        .order("issued_at", { ascending: true }).limit(limit * 2);
      if (error || !data) throw storeError(error, "FISCAL_STORE_UNAVAILABLE");
      return unique(data as PendingRow[], row => Number(row.manifestation_attempts) || 0, limit);
    },
    async saveManifestation(accessKey, patch) {
      const { error } = await documents().update({
        manifestation_state: patch.state, manifestation_code: patch.code?.slice(0, 40) ?? null,
        manifestation_at: patch.at, manifestation_attempts: Math.min(patch.attempts, 1000),
      }).eq("property_id", db.propertyId).eq("source", source).eq("access_key", accessKey).in("kind", ["summary", "full"]);
      if (error) throw storeError(error, "FISCAL_STORE_FAILED");
    },
    async expireAcknowledgements(issuedBefore, at) {
      const { error } = await documents().update({ manifestation_state: "expired", manifestation_at: at })
        .eq("property_id", db.propertyId).eq("source", source).eq("kind", "summary").eq("is_current", true)
        .in("manifestation_state", ["none", "failed"]).lt("issued_at", issuedBefore);
      if (error) throw storeError(error, "FISCAL_STORE_FAILED");
    },
    async pendingFullFetch(acknowledgedBefore, retryBefore, limit) {
      const { data, error } = await documents().select("access_key,full_fetch_attempts")
        .eq("property_id", db.propertyId).eq("source", source).eq("kind", "summary").eq("is_current", true)
        .eq("situation", "authorized").eq("manifestation_state", "acknowledged")
        .lt("full_fetch_attempts", DFE_FULL_FETCH_MAX_ATTEMPTS).lt("manifestation_at", acknowledgedBefore)
        .or(`full_fetch_at.is.null,full_fetch_at.lt."${retryBefore}"`)
        .order("issued_at", { ascending: false }).limit(limit * 2);
      if (error || !data) throw storeError(error, "FISCAL_STORE_UNAVAILABLE");
      return unique(data as PendingRow[], row => Number(row.full_fetch_attempts) || 0, limit);
    },
    async saveFullFetch(accessKey, attempts, at) {
      const { error } = await documents().update({ full_fetch_attempts: Math.min(attempts, 1000), full_fetch_at: at })
        .eq("property_id", db.propertyId).eq("source", source).eq("access_key", accessKey).in("kind", ["summary", "full"]);
      if (error) throw storeError(error, "FISCAL_STORE_FAILED");
    },
  };
}
