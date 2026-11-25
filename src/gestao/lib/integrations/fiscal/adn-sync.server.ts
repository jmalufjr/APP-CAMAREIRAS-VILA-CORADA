import "server-only";

import { createClient } from "@supabase/supabase-js";
import { createAdnMtlsRequest, readAdnDfe, type AdnRequest } from "./adn-readonly.server";
import { prepareAdnEntry, type PreparedAdnEntry } from "./adn-payload.server";
import { adnConfiguration } from "./adn-config.server";

const PROPERTY_NAME = "Vila Corada";

export type AdnCursorStore = {
  current(): Promise<string>;
  commit(expectedNsu: string, entries: PreparedAdnEntry[]): Promise<string>;
};

export type AdnSyncResult = { state: "imported" | "empty"; count: number; lastNsu: string };
export type AdnCollectionResult = {
  state: "imported" | "empty" | "partial";
  count: number;
  batches: number;
  caughtUp: boolean;
  errorCode?: string;
};

function safeErrorCode(caught: unknown): string {
  return caught instanceof Error && /^(?:ADN|ADN_PAYLOAD|FISCAL)_[A-Z0-9_]{3,60}$/.test(caught.message)
    ? caught.message : "FISCAL_COLLECTION_FAILED";
}

/** Exactly one batch per invocation. The cursor moves only with the encrypted originals. */
export async function syncAdnBatch(options: {
  request: AdnRequest;
  store: AdnCursorStore;
  companyCnpj: string;
  archiveKey: Buffer;
}): Promise<AdnSyncResult> {
  const expectedNsu = await options.store.current();
  const result = await readAdnDfe(expectedNsu, options.request, true);
  const entries = result.documents.map(document => prepareAdnEntry(document, options.companyCnpj, options.archiveKey));
  const lastNsu = await options.store.commit(expectedNsu, entries);
  const requestedLast = entries.at(-1)?.nsu ?? expectedNsu;
  if (lastNsu !== requestedLast) throw new Error("ADN_CURSOR_MISMATCH");
  return { state: entries.length ? "imported" : "empty", count: entries.length, lastNsu };
}

function privateError(code: string): Error {
  return new Error(`FISCAL_${code}`);
}

/** Disabled by default. Called only from an authorized server-side operation. */
export async function syncConfiguredAdnBatch(): Promise<AdnSyncResult> {
  const config = adnConfiguration();
  try {
    const client = createClient(config.supabaseUrl, config.supabaseKey,
      { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: property, error: propertyError } = await client.from("properties")
      .select("id").eq("name", PROPERTY_NAME).maybeSingle();
    if (propertyError || !property?.id) throw privateError("PROPERTY_UNAVAILABLE");
    const propertyId = property.id as string;
    const store: AdnCursorStore = {
      async current() {
        const { data, error } = await client.from("fiscal_adn_cursors").select("last_nsu")
          .eq("property_id", propertyId).eq("environment", config.environment).maybeSingle();
        if (error) throw privateError("CURSOR_UNAVAILABLE");
        return data?.last_nsu == null ? "0" : String(data.last_nsu);
      },
      async commit(expectedNsu, entries) {
        const { data, error } = await client.rpc("ingest_fiscal_adn_batch", {
          target_property: propertyId,
          target_environment: config.environment,
          expected_nsu: expectedNsu,
          payload: entries,
        });
        if (error) throw privateError("COMMIT_FAILED");
        return String(data);
      },
    };
    const request = createAdnMtlsRequest({ environment: config.environment, pfx: config.pfx,
      passphrase: config.passphrase, companyCnpj: config.companyCnpj });
    return await syncAdnBatch({ request, store, companyCnpj: config.companyCnpj, archiveKey: config.archiveKey });
  } finally {
    config.pfx.fill(0);
    config.archiveKey.fill(0);
  }
}

/** A bounded catch-up run. Each batch commits independently with a compare-and-swap cursor. */
export async function collectAdnBatches(
  sync: () => Promise<AdnSyncResult>,
  maxBatches = 4,
  budgetMs = 25_000,
): Promise<AdnCollectionResult> {
  if (!Number.isSafeInteger(maxBatches) || maxBatches < 1 || maxBatches > 10
    || !Number.isSafeInteger(budgetMs) || budgetMs < 1_000 || budgetMs > 45_000) {
    throw privateError("RUN_LIMIT_INVALID");
  }
  const deadline = Date.now() + budgetMs;
  let count = 0;
  let batches = 0;
  let caughtUp = false;
  while (batches < maxBatches && (batches === 0 || Date.now() < deadline)) {
    let result: AdnSyncResult;
    try {
      result = await sync();
    } catch (caught) {
      if (batches > 0) return { state: "partial", count, batches, caughtUp: false, errorCode: safeErrorCode(caught) };
      throw new Error(safeErrorCode(caught));
    }
    batches++;
    count += result.count;
    if (result.state === "empty") {
      caughtUp = true;
      break;
    }
  }
  return { state: count > 0 ? "imported" : "empty", count, batches, caughtUp };
}

export function collectConfiguredAdnBatches() {
  return collectAdnBatches(syncConfiguredAdnBatch);
}
