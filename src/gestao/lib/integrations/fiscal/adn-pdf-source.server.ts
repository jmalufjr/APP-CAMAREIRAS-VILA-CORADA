import "server-only";

import { createClient } from "@supabase/supabase-js";
import { decryptAdnOriginal } from "./adn-payload.server";

const MAX_NSU = "9223372036854775807";

function validNsu(value: string): boolean {
  return /^(0|[1-9]\d{0,18})$/.test(value)
    && (value.length < MAX_NSU.length || (value.length === MAX_NSU.length && value <= MAX_NSU));
}

/**
 * Reads one authenticated property's archived NFS-e; never fetches a guest or a public PDF.
 * issuedByCompany: a pousada é a prestadora/emitente desta nota (papel "issuer" gravado na entrada do acervo).
 * Nota de terceiro em que a pousada é só tomadora ou intermediária devolve false, e o PDF sai sem a nossa logomarca.
 */
export async function getAdnPdfSource(nsu: string): Promise<{ xml: string; key: string; cancelled: boolean; issuedByCompany: boolean } | null> {
  if (!validNsu(nsu) || nsu === "0") return null;
  const archiveKeyBase64 = process.env.FISCAL_ARCHIVE_KEY_BASE64;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!archiveKeyBase64 || !supabaseUrl || !serviceKey) throw new Error("ADN_PDF_UNAVAILABLE");
  const archiveKey = Buffer.from(archiveKeyBase64, "base64");
  if (archiveKey.length !== 32) throw new Error("ADN_PDF_UNAVAILABLE");
  try {
    const db = createClient(supabaseUrl, serviceKey,
      { db: { schema: "gestao" }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: property, error: propertyError } = await db.from("properties")
      .select("id").eq("name", "Vila Corada").maybeSingle();
    if (propertyError || !property?.id) throw new Error("ADN_PDF_UNAVAILABLE");
    const { data: note, error: noteError } = await db.from("fiscal_adn_entries")
      .select("access_key,document_type,company_roles,payload_sha256,payload_ciphertext,payload_iv,payload_tag")
      .eq("property_id", property.id).eq("environment", "production").eq("nsu", nsu).maybeSingle();
    if (noteError) throw new Error("ADN_PDF_UNAVAILABLE");
    if (!note || note.document_type !== "NFSE") return null;
    if (!/^\d{50}$/.test(note.access_key)) throw new Error("ADN_PDF_INVALID");
    const { data: events, error: eventError } = await db.from("fiscal_adn_entries")
      .select("event_type").eq("property_id", property.id).eq("environment", "production")
      .eq("document_type", "EVENTO").eq("access_key", note.access_key).limit(50);
    if (eventError) throw new Error("ADN_PDF_UNAVAILABLE");
    const cancelled = (events ?? []).some(event => /(?:CANCEL|101101)/i.test(event.event_type ?? ""));
    const xml = decryptAdnOriginal(note, archiveKey).toString("utf8");
    const issuedByCompany = Array.isArray(note.company_roles) && note.company_roles.includes("issuer");
    return { xml, key: note.access_key, cancelled, issuedByCompany };
  } finally {
    archiveKey.fill(0);
  }
}
