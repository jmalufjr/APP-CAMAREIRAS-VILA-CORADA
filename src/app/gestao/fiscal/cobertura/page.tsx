import { redirect } from "next/navigation";
import { legacyFiscalRedirect } from "../fiscal-sections";

/** Endereço antigo: os meses importados ficam em "Notas recebidas" e a saúde da coleta em "Situação". */
export default async function LegacyCoveragePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(legacyFiscalRedirect("cobertura", await searchParams));
}
