import "server-only";

import { createClient } from "@supabase/supabase-js";
import { decryptAdnOriginal } from "./adn-payload.server";
import { parseInvoiceParticipants, type InvoiceParticipants } from "./invoice-participants";

const PROPERTY_NAME = "Vila Corada";
const PAGE_SIZE = 50;
export type FiscalTab = "issued" | "received" | "events";

export type FiscalListEntry = {
  nsu: string;
  documentType: "NFSE" | "EVENTO";
  eventType: string | null;
  generatedAt: string;
  accessKeySuffix: string;
  participants: InvoiceParticipants | null;
};

export type FiscalOverview =
  | { state: "unavailable"; reason: "configuration" | "database" }
  | { state: "ready"; synced: boolean; lastCheckedAt: string | null; lastNsu: string;
      counts: Record<FiscalTab, number>; tab: FiscalTab; page: number; pageCount: number; entries: FiscalListEntry[] };

/** Counts are metadata-only; names are decrypted only for a requested list page. */
export async function getFiscalOverview(tab: FiscalTab, requestedPage: number, includeParticipants = false): Promise<FiscalOverview> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { state: "unavailable", reason: "configuration" };
  }
  try {
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: property, error: propertyError } = await client.from("properties")
      .select("id").eq("name", PROPERTY_NAME).maybeSingle();
    if (propertyError || !property?.id) return { state: "unavailable", reason: "database" };
    const propertyId = property.id as string;
    const scope = () => client.from("fiscal_adn_entries").select("nsu", { count: "exact", head: true })
      .eq("property_id", propertyId).eq("environment", "production");
    const [cursorResponse, issued, received, events] = await Promise.all([
      client.from("fiscal_adn_cursors").select("last_nsu,last_checked_at")
        .eq("property_id", propertyId).eq("environment", "production").maybeSingle(),
      scope().eq("document_type", "NFSE").contains("company_roles", ["issuer"]),
      scope().eq("document_type", "NFSE").contains("company_roles", ["recipient"]),
      scope().eq("document_type", "EVENTO"),
    ]);
    if (cursorResponse.error || issued.error || received.error || events.error) {
      return { state: "unavailable", reason: "database" };
    }
    const counts = { issued: issued.count ?? 0, received: received.count ?? 0, events: events.count ?? 0 };
    const pageCount = Math.max(1, Math.ceil(counts[tab] / PAGE_SIZE));
    const page = Number.isSafeInteger(requestedPage) ? Math.max(1, Math.min(pageCount, requestedPage)) : 1;
    const start = (page - 1) * PAGE_SIZE;
    let query = client.from("fiscal_adn_entries")
      .select("nsu,document_type,event_type,generated_at,access_key")
      .eq("property_id", propertyId).eq("environment", "production")
      .order("nsu", { ascending: false }).range(start, start + PAGE_SIZE - 1);
    if (tab === "events") query = query.eq("document_type", "EVENTO");
    else query = query.eq("document_type", "NFSE")
      .contains("company_roles", [tab === "issued" ? "issuer" : "recipient"]);
    const list = await query;
    if (list.error || !list.data) return { state: "unavailable", reason: "database" };
    const originals = includeParticipants && tab !== "events" && list.data.length ? await client.from("fiscal_adn_entries")
      .select("nsu,payload_sha256,payload_ciphertext,payload_iv,payload_tag")
      .eq("property_id", propertyId).eq("environment", "production").eq("document_type", "NFSE")
      .in("nsu", list.data.map(row => row.nsu)) : null;
    const originalsByNsu = new Map((originals && !originals.error ? originals.data ?? [] : [])
      .map(row => [String(row.nsu), row]));
    const archiveKey = Buffer.from(includeParticipants ? process.env.FISCAL_ARCHIVE_KEY_BASE64 ?? "" : "", "base64");
    const hasArchiveKey = archiveKey.length === 32;
    let entries: FiscalListEntry[];
    try {
      entries = list.data.map(row => {
        let participants: InvoiceParticipants | null = null;
        if (row.document_type === "NFSE" && hasArchiveKey) {
          try {
            const original = originalsByNsu.get(String(row.nsu));
            if (original) participants = parseInvoiceParticipants(decryptAdnOriginal(original, archiveKey).toString("utf8"),row.access_key);
          } catch { /* A damaged or unavailable original must not be replaced with guessed names. */ }
        }
        return { nsu: String(row.nsu), documentType: row.document_type,
          eventType: row.event_type, generatedAt: row.generated_at,
          accessKeySuffix: String(row.access_key).slice(-6), participants };
      });
    } finally {
      archiveKey.fill(0);
    }
    return {
      state: "ready", synced: Boolean(cursorResponse.data),
      lastCheckedAt: cursorResponse.data?.last_checked_at ?? null,
      lastNsu: String(cursorResponse.data?.last_nsu ?? "0"), counts, tab, page, pageCount,
      entries,
    };
  } catch {
    return { state: "unavailable", reason: "database" };
  }
}
