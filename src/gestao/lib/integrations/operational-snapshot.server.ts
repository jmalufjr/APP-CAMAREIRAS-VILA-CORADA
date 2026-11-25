import "server-only";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";

export type OperationalSource = "stays" | "consumos";
type SnapshotRow = { schema_version: number; observed_at: string; item_count: number;
  payload_hash: string; payload_ciphertext: string };

const PROPERTY_NAME = "Vila Corada";
const MAX_PLAIN_BYTES = 16_000_000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function key(environment: Readonly<Record<string, string | undefined>>) {
  const encoded = environment.OPERATIONAL_SNAPSHOT_KEY_BASE64?.trim();
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return null;
  const decoded = Buffer.from(encoded, "base64");
  return decoded.length === 32 ? decoded : null;
}

export function operationalSnapshotConfigured(environment: Readonly<Record<string, string | undefined>> = process.env) {
  return Boolean(key(environment) && environment.SUPABASE_URL && environment.SUPABASE_SERVICE_ROLE_KEY);
}

/** AES-GCM with a property/source/scope binding; only ciphertext is persisted. */
export function sealOperationalSnapshot(value: unknown, encryptionKey: Buffer, binding: string) {
  if (encryptionKey.length !== 32) throw new Error("SNAPSHOT_KEY_INVALID");
  const plain = Buffer.from(JSON.stringify(value));
  if (plain.length > MAX_PLAIN_BYTES) throw new Error("SNAPSHOT_TOO_LARGE");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  cipher.setAAD(Buffer.from(binding));
  const ciphertext = Buffer.concat([cipher.update(gzipSync(plain)), cipher.final()]);
  return { payloadHash: createHash("sha256").update(plain).digest("hex"),
    payloadCiphertext: Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64") };
}

export function openOperationalSnapshot<T>(row: Pick<SnapshotRow, "payload_hash" | "payload_ciphertext">,
  encryptionKey: Buffer, binding: string): T {
  if (encryptionKey.length !== 32) throw new Error("SNAPSHOT_KEY_INVALID");
  try {
    const sealed = Buffer.from(row.payload_ciphertext, "base64");
    if (sealed.length < 29) throw new Error("SNAPSHOT_INVALID");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey, sealed.subarray(0, 12));
    decipher.setAAD(Buffer.from(binding));
    decipher.setAuthTag(sealed.subarray(12, 28));
    const plain = gunzipSync(Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]),
      { maxOutputLength: MAX_PLAIN_BYTES });
    if (createHash("sha256").update(plain).digest("hex") !== row.payload_hash) throw new Error("SNAPSHOT_HASH_INVALID");
    return JSON.parse(plain.toString("utf8")) as T;
  } catch { throw new Error("SNAPSHOT_DECRYPTION_FAILED"); }
}

async function context(environment: Readonly<Record<string, string | undefined>>) {
  const encryptionKey = key(environment);
  if (!encryptionKey || !environment.SUPABASE_URL || !environment.SUPABASE_SERVICE_ROLE_KEY) return null;
  const db = createClient(environment.SUPABASE_URL, environment.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
  if (error || !data?.id) return null;
  return { db, propertyId: data.id as string, encryptionKey };
}

export async function readOperationalSnapshot<T>(source: OperationalSource, scope: string,
  environment: Readonly<Record<string, string | undefined>> = process.env): Promise<{ data: T; observedAt: string } | null> {
  try {
    const current = await context(environment);
    if (!current) return null;
    const scopeHash = hash(scope);
    const { data, error } = await current.db.from("operational_source_snapshots")
      .select("schema_version,observed_at,item_count,payload_hash,payload_ciphertext")
      .eq("property_id", current.propertyId).eq("source", source).eq("scope_hash", scopeHash).maybeSingle();
    if (error || !data || data.schema_version !== 1) return null;
    const binding = `${current.propertyId}:${source}:${scopeHash}:1`;
    return { data: openOperationalSnapshot<T>(data as SnapshotRow, current.encryptionKey, binding),
      observedAt: data.observed_at as string };
  } catch { return null; }
}

/** A failed write never replaces the last complete snapshot. */
export async function saveOperationalSnapshot(source: OperationalSource, scope: string, value: unknown,
  itemCount: number, observedAt = new Date().toISOString(),
  environment: Readonly<Record<string, string | undefined>> = process.env): Promise<boolean> {
  try {
    if (!Number.isSafeInteger(itemCount) || itemCount < 0) return false;
    const current = await context(environment);
    if (!current) return false;
    const scopeHash = hash(scope);
    const binding = `${current.propertyId}:${source}:${scopeHash}:1`;
    const sealed = sealOperationalSnapshot(value, current.encryptionKey, binding);
    const { error } = await current.db.rpc("save_operational_source_snapshot", {
      target_property: current.propertyId, target_source: source, target_scope_hash: scopeHash,
      target_observed_at: observedAt, target_item_count: itemCount,
      target_payload_hash: sealed.payloadHash, target_payload_ciphertext: sealed.payloadCiphertext,
    });
    return !error;
  } catch { return false; }
}
