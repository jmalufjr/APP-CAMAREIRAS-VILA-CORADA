import "server-only";

import { createDecipheriv, createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { unzipSync } from "fflate";

const PROPERTY_NAME = "Vila Corada";
const PAGE_SIZE = 50;
export type SiegModel = "all" | "NFE" | "CTE";
export type SiegRole = "all" | "issuer" | "recipient" | "other";
const VISIBLE_MODELS = ["NFE", "CTE"] as const;

export function siegDisplayModel(value: string | undefined): SiegModel {
  return value === "NFE" || value === "CTE" ? value : "all";
}

function client() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
}

async function propertyId(db: NonNullable<ReturnType<typeof client>>) {
  const { data, error } = await db.from("properties").select("id").eq("name", PROPERTY_NAME).maybeSingle();
  if (error || !data?.id) throw new Error("SIEG_PROPERTY_UNAVAILABLE");
  return data.id as string;
}

export async function getSiegOverview(model: SiegModel, role: SiegRole, requestedPage: number, period: string | null = null) {
  const db = client();
  if (!db) return { state: "unavailable" as const, reason: "configuration" as const };
  try {
    const property = await propertyId(db);
    const query = () => {
      let scoped = db.from("fiscal_sieg_documents").select("id", { head: true, count: "exact" })
        .eq("property_id", property);
      scoped = model === "all" ? scoped.in("model", [...VISIBLE_MODELS]) : scoped.eq("model", model);
      if (role !== "all") scoped = scoped.eq("company_role", role);
      if (period) scoped = scoped.eq("source_period", period);
      return scoped;
    };
    const [countResult, coverageResult] = await Promise.all([
      query(),
      db.from("fiscal_sieg_coverage").select("period,cutoff_date,source_rows,imported_rows,observed_at")
        .eq("property_id", property).order("period", { ascending: true }),
    ]);
    if (countResult.error || coverageResult.error) throw new Error("SIEG_LIST_UNAVAILABLE");
    const total = countResult.count ?? 0;
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Number.isSafeInteger(requestedPage) ? Math.max(1, Math.min(pageCount, requestedPage)) : 1;
    let listQuery = db.from("fiscal_sieg_documents")
      .select("id,model,company_role,access_key_suffix,issued_at,pdf_available,imported_at,supplier_name,note_amount_cents")
      .eq("property_id", property).order("issued_at", { ascending: false, nullsFirst: false })
      .order("imported_at", { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    listQuery = model === "all" ? listQuery.in("model", [...VISIBLE_MODELS]) : listQuery.eq("model", model);
    if (role !== "all") listQuery = listQuery.eq("company_role", role);
    if (period) listQuery = listQuery.eq("source_period", period);
    const list = await listQuery;
    if (list.error || !list.data) throw new Error("SIEG_LIST_UNAVAILABLE");
    return { state: "ready" as const, total, page, pageCount,
      coverage: coverageResult.data ?? [], entries: list.data };
  } catch {
    return { state: "unavailable" as const, reason: "database" as const };
  }
}

function decodeArchive(encoded: string, identityHash: string, key: Buffer) {
  if (!/^[0-9a-f]{64}$/.test(identityHash) || !Buffer.isBuffer(key) || key.length !== 32) throw new Error("SIEG_DECRYPT_INPUT");
  const blob = Buffer.from(encoded, "base64");
  if (blob.length < 50 || blob.length > 16 * 1024 * 1024 || blob.toString("ascii", 0, 5) !== "VCFS1")
    throw new Error("SIEG_ARCHIVE_INVALID");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, blob.subarray(5, 17));
    decipher.setAAD(Buffer.from(identityHash, "ascii"));
    decipher.setAuthTag(blob.subarray(17, 33));
    return Buffer.concat([decipher.update(blob.subarray(33)), decipher.final()]);
  } catch { throw new Error("SIEG_DECRYPT_FAILED"); }
}

function unpack(bytes: Buffer, format: "xml" | "pdf") {
  const footer = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (footer < 0 || footer + 22 > bytes.length || bytes.readUInt16LE(footer + 10) > 2)
    throw new Error("SIEG_ZIP_INVALID");
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error("SIEG_ZIP_INVALID"); }
  const names = Object.keys(files);
  if (names.length < 1 || names.length > 2) throw new Error("SIEG_ZIP_INVALID");
  const name = names.find(item => item.toLowerCase().endsWith(`.${format}`));
  if (!name || name.startsWith("/") || name.includes("\\") || name.split("/").some(part => part === ".."))
    throw new Error("SIEG_FILE_UNAVAILABLE");
  const result = Buffer.from(files[name]);
  if (result.length < 5 || result.length > 8 * 1024 * 1024) throw new Error("SIEG_FILE_INVALID");
  if (format === "pdf" && result.toString("ascii", 0, 5) !== "%PDF-") throw new Error("SIEG_PDF_INVALID");
  if (format === "xml" && (!result.toString("utf8", 0, 300).trimStart().startsWith("<")
      || result.includes(Buffer.from("<!DOCTYPE")))) throw new Error("SIEG_XML_INVALID");
  return result;
}

/** Called only after fiscal page authorization; return a verified original. */
export async function getSiegOriginal(id: string, format: "xml" | "pdf"): Promise<Buffer | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const db = client();
  const keyBase64 = process.env.FISCAL_ARCHIVE_KEY_BASE64;
  if (!db || !keyBase64) throw new Error("SIEG_ARCHIVE_CONFIGURATION");
  const key = Buffer.from(keyBase64, "base64");
  const property = await propertyId(db);
  const { data, error } = await db.from("fiscal_sieg_documents")
    .select("model,identity_hash,archive_ciphertext,zip_sha256,xml_sha256,pdf_sha256,pdf_available")
    .eq("property_id", property).eq("id", id).maybeSingle();
  if (error) throw new Error("SIEG_ARCHIVE_READ_FAILED");
  if (!data || !VISIBLE_MODELS.includes(data.model as typeof VISIBLE_MODELS[number])
    || (format === "pdf" && !data.pdf_available)) return null;
  const zip = decodeArchive(data.archive_ciphertext, data.identity_hash, key);
  if (createHash("sha256").update(zip).digest("hex") !== data.zip_sha256) throw new Error("SIEG_ARCHIVE_HASH_MISMATCH");
  const result = unpack(zip, format);
  const expectedHash = format === "xml" ? data.xml_sha256 : data.pdf_sha256;
  if (createHash("sha256").update(result).digest("hex") !== expectedHash) throw new Error("SIEG_FILE_HASH_MISMATCH");
  return result;
}
