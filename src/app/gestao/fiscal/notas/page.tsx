import { redirect } from "next/navigation";
import { legacyFiscalRedirect } from "../fiscal-sections";

/** Endereço antigo: as notas emitidas e a consulta ao portal nacional agora ficam em "Notas emitidas" e "Notas recebidas". */
export default async function LegacyNotesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(legacyFiscalRedirect("notas", await searchParams));
}
