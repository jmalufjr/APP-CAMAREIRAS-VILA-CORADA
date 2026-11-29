import { redirect } from "next/navigation";
import { legacyFiscalRedirect } from "../fiscal-sections";

/** Endereço antigo: o acervo importado continua disponível em "Notas recebidas", aba "Arquivo histórico". */
export default async function LegacyArchivePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(legacyFiscalRedirect("sieg", await searchParams));
}
