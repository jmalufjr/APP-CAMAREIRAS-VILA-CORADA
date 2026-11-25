import type { Metadata } from "next";
import Link from "next/link";
import { getSiegOverview, siegDisplayModel, type SiegModel, type SiegRole } from "@/gestao/lib/integrations/fiscal/sieg-archive.server";
import { PdfPreview } from "./PdfPreview";
import styles from "./sieg.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Acervo fiscal · Vila Corada" };

const models: Array<{ key: SiegModel; label: string }> = [
  { key: "all", label: "Todos" }, { key: "NFE", label: "NF-e" },
  { key: "CTE", label: "CT-e" },
];
const roles: Array<{ key: SiegRole; label: string }> = [
  { key: "all", label: "Todos os papéis" }, { key: "issuer", label: "Emitidas" },
  { key: "recipient", label: "Recebidas" }, { key: "other", label: "Outros vínculos" },
];
const modelNames: Record<Exclude<SiegModel, "all">, string> = { NFE: "NF-e", CTE: "CT-e" };
const roleNames: Record<Exclude<SiegRole, "all">, string> = { issuer: "Emitida", recipient: "Recebida", other: "Outro vínculo" };

function date(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Data a conferir";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Fortaleza" }).format(new Date(value));
}

function amount(value: number | null) {
  return value !== null && Number.isSafeInteger(value)
    ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value / 100)
    : "Valor indisponível";
}

function href(model: SiegModel, role: SiegRole, period: string | null, page = 1) {
  const params = new URLSearchParams();
  if (model !== "all") params.set("modelo", model);
  if (role !== "all") params.set("papel", role);
  if (period) params.set("periodo", period);
  if (page > 1) params.set("pagina", String(page));
  return gestaoPath(`/fiscal/sieg${params.size ? `?${params}` : ""}`);
}

export default async function SiegArchivePage({ searchParams }: {
  searchParams: Promise<{ modelo?: string; papel?: string; periodo?: string; pagina?: string }>;
}) {
  const params = await searchParams;
  const model = siegDisplayModel(params.modelo);
  const role = roles.some(item => item.key === params.papel) ? params.papel as SiegRole : "all";
  const period = /^2026-(0[1-9])$/.test(params.periodo ?? "") ? params.periodo! : null;
  const result = await getSiegOverview(model, role, Number(params.pagina ?? 1), period);
  return <div className={styles.workspace}>
    <header className={styles.heading}><div><p className={styles.eyebrow}>Fiscal · Consulta protegida</p>
      <h1>Acervo de documentos</h1><p>Consulte NF-e e CT-e obtidos do SIEG, com fornecedor, valor e PDF quando disponível. Notas de serviço ficam na consulta ADN.</p></div>
      <div className={styles.source}><span>Origem</span><strong>SIEG</strong><small>Somente leitura</small></div></header>
    {result.state === "unavailable" ? <section className={styles.notice} role="status"><h2>Acervo indisponível</h2>
      <p>{result.reason === "configuration" ? "A conexão fiscal ainda não foi configurada neste ambiente."
        : "Não foi possível consultar os documentos protegidos agora."} Nenhum dado demonstrativo foi exibido.</p></section> : <>
      <section className={styles.summary} aria-label="Estado do acervo">
        <div><span>Documentos nesta visão</span><strong>{result.total.toLocaleString("pt-BR")}</strong></div>
        <div><span>Períodos coletados</span><strong>{result.coverage.length} <small>/ 9</small></strong></div>
        <div><span>Modelos nesta página</span><strong>NF-e · CT-e</strong></div>
        <p>{result.coverage.length === 9 ? "Os períodos registram a exportação histórica do SIEG, que incluía outros modelos. Esta tela mostra somente NF-e e CT-e e não comprova cobertura contábil completa."
          : "Há meses sem exportação conferida. Uma lista vazia ou parcial não significa ausência de documentos na origem."}</p>
      </section>
      <section className={styles.ledger} aria-labelledby="archive-title">
        <div className={styles.ledgerHead}><div><p>Documentos arquivados</p><h2 id="archive-title">Consulta</h2></div>
          <Link href={gestaoPath("/fiscal/cobertura")}>Ver cobertura por fonte →</Link></div>
        <div className={styles.filters}><form method="get" action={gestaoPath("/fiscal/sieg")} className={styles.periodFilter}>
          {model !== "all" ? <input type="hidden" name="modelo" value={model} /> : null}
          {role !== "all" ? <input type="hidden" name="papel" value={role} /> : null}
          <label htmlFor="fiscal-period">Período de emissão</label><select id="fiscal-period" name="periodo" defaultValue={period ?? ""}>
            <option value="">Todos os períodos</option>
            {result.coverage.map(item => <option key={item.period} value={item.period}>{item.period}</option>)}
          </select><button type="submit">Filtrar</button></form>
          <div role="group" aria-label="Modelo fiscal">{models.map(item => <Link key={item.key}
          href={href(item.key, role, period)} aria-current={item.key === model ? "page" : undefined}>{item.label}</Link>)}</div>
          <div role="group" aria-label="Papel da empresa">{roles.map(item => <Link key={item.key}
            href={href(model, item.key, period)} aria-current={item.key === role ? "page" : undefined}>{item.label}</Link>)}</div></div>
        {result.entries.length ? <ul className={styles.entries}>{result.entries.map(entry => <li key={entry.id}>
          <div className={styles.identity}><span className={styles.model}>{modelNames[entry.model as Exclude<SiegModel, "all">] ?? entry.model}</span>
            <div><strong>{entry.supplier_name || "Fornecedor não identificado"}</strong><small>{roleNames[entry.company_role as Exclude<SiegRole, "all">] ?? "Papel a conferir"} · Documento ···· {entry.access_key_suffix}</small></div></div>
          <div className={styles.meta}><span>Valor da nota</span><strong>{amount(entry.note_amount_cents)}</strong></div>
          <div className={styles.meta}><span>Emissão</span><strong>{date(entry.issued_at)}</strong></div>
          <div className={styles.files}>{entry.pdf_available
            ? <PdfPreview id={entry.id} supplier={entry.supplier_name} />
            : <span>PDF indisponível na origem</span>}</div>
        </li>)}</ul> : <div className={styles.empty} role="status"><strong>Nenhum documento nesta seleção.</strong>
          <p>Confira outro modelo ou papel. Nesta página aparecem apenas NF-e e CT-e arquivados.</p></div>}
        {result.pageCount > 1 ? <nav className={styles.pagination} aria-label="Paginação do acervo">
          <span>Página {result.page} de {result.pageCount}</span><div>
            {result.page > 1 ? <Link href={href(model, role, period, result.page - 1)}>Anterior</Link> : null}
            {result.page < result.pageCount ? <Link href={href(model, role, period, result.page + 1)}>Próxima</Link> : null}
          </div></nav> : null}
      </section>
    </>}
    <p className={styles.footnote}>Documento recebido não representa despesa paga. Documento emitido não representa entrada bancária. Notas de serviço são consultadas na área NFS-e nacional.</p>
  </div>;
}
