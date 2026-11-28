import type { Metadata } from "next";
import Link from "next/link";
import { buildSiegPeriodCoverage, type PeriodCoverage } from "@/gestao/lib/integrations/fiscal/coverage-periods";
import { getFiscalOverview } from "@/gestao/lib/integrations/fiscal/fiscal-overview.server";
import { getSiegOverview } from "@/gestao/lib/integrations/fiscal/sieg-archive.server";
import { adnCollectionConfigured, getInvoiceArchive } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import styles from "./coverage.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cobertura fiscal · Vila Corada" };

const number = (value: number) => value.toLocaleString("pt-BR");
function dateTime(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "Não registrada";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" }).format(new Date(value));
}
function shortDate(value: string | null): string {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : "—";
}
function recentlyChecked(value: string | null): boolean {
  if (value === null || !Number.isFinite(Date.parse(value))) return false;
  const ageMs = Date.now() - Date.parse(value);
  return ageMs >= 0 && ageMs < 36 * 60 * 60 * 1000;
}
function currentPeriod(): string {
  const parts = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", timeZone: "America/Fortaleza" }).formatToParts(new Date());
  return `${parts.find(part => part.type === "year")?.value ?? "2026"}-${parts.find(part => part.type === "month")?.value ?? "01"}`;
}
function monthLabel(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}
const periodStates: Record<PeriodCoverage["status"], string> = {
  not_collected: "Sem exportação", mismatch: "Linhas divergentes", partial: "Corte parcial", month_end: "Até o fim do mês",
};

export default async function FiscalCoveragePage() {
  const [adn, sieg, sefin] = await Promise.all([
    getFiscalOverview("issued", 1), getSiegOverview("all", "all", 1), getInvoiceArchive(),
  ]);
  const adnEnabled = adnCollectionConfigured();
  const automaticCollection = adnEnabled && process.env.VERCEL_ENV === "production" && Boolean(process.env.CRON_SECRET);
  const adnRecent = adn.state === "ready" && recentlyChecked(adn.lastCheckedAt);
  const periods = sieg.state === "ready" ? buildSiegPeriodCoverage(sieg.coverage, currentPeriod()) : [];
  const collected = periods.filter(period => period.status !== "not_collected").length;
  const divergent = periods.filter(period => period.status === "mismatch").length;
  const allSiegMonthsThroughEnd = sieg.state === "ready" && periods.length > 0
    && periods.every(period => period.status === "month_end");
  const latestCut = sieg.state === "ready" ? sieg.coverage.map(row => row.cutoff_date).sort().at(-1) ?? null : null;

  return <div className={styles.workspace}>
    <header className={styles.heading}>
      <p className={styles.eyebrow}>Fiscal · acompanhamento</p><h1>Cobertura fiscal</h1>
      <p>O que já está registrado em cada fonte, quando foi consultado e o que ainda precisa de conferência.</p>
    </header>
    <section className={styles.context} aria-label="Como ler a cobertura">
      <strong>Três fontes, três controles.</strong>
      <p>SEFIN registra emissões feitas aqui; ADN distribui NFS-e e eventos; a lista do SIEG mostra NF-e e CT-e importados. Uma NFS-e emitida aqui também pode aparecer no ADN. Não some essas contagens.</p>
    </section>
    <div className={styles.sources}>
      <section className={styles.sourceCard} aria-labelledby="sefin-title">
        <div className={styles.cardTop}><span className={styles.sourceName}>01 · Emissão própria</span>
          <span className={styles.status} data-tone={sefin.state !== "ready" || !sefin.configured ? "muted" : "good"}>
            {sefin.state !== "ready" ? "Consulta indisponível" : sefin.configured ? "Emissão habilitada" : "Emissão desativada"}</span></div>
        <h2 id="sefin-title">SEFIN Nacional</h2>
        <p>Notas autorizadas pelo usuário no sistema após o check-out. Cancelamentos permanecem no histórico.</p>
        {sefin.state === "ready" ? <><dl className={styles.metrics}>
          <div><dt>Emitidas</dt><dd>{number(sefin.counts.issued)}</dd></div>
          <div><dt>Canceladas</dt><dd>{number(sefin.counts.cancelled)}</dd></div>
          <div><dt>Preparações pendentes</dt><dd>{number(sefin.counts.pending)}</dd></div>
        </dl><p className={styles.timestamp}>Último registro · {dateTime(sefin.lastUpdatedAt)}</p></>
          : <p className={styles.unavailable}>Não foi possível ler o arquivo de emissões. Nenhum total foi estimado.</p>}
        <Link className={styles.action} href={gestaoPath("/fiscal/notas")}>Ver notas do sistema <span aria-hidden="true">→</span></Link>
      </section>

      <section className={styles.sourceCard} aria-labelledby="adn-title">
        <div className={styles.cardTop}><span className={styles.sourceName}>02 · Distribuição nacional</span>
          <span className={styles.status} data-tone={adn.state === "ready" && adn.synced && adnRecent ? "good" : "warn"}>
            {adn.state !== "ready" ? "Consulta indisponível" : !adn.synced ? "Sem coleta registrada"
              : adnRecent ? "Consulta recente" : "Atualização pendente"}</span></div>
        <h2 id="adn-title">ADN Nacional</h2>
        <p>Consulta por NSU com certificado digital. A rotina busca novas notas e eventos sem emitir ou alterar documentos.</p>
        {adn.state === "ready" && adn.synced ? <><dl className={styles.metrics}>
          <div><dt>Emitidas</dt><dd>{number(adn.counts.issued)}</dd></div>
          <div><dt>Recebidas</dt><dd>{number(adn.counts.received)}</dd></div>
          <div><dt>Eventos</dt><dd>{number(adn.counts.events)}</dd></div>
        </dl><div className={styles.detailRows}>
          <div><span>Última consulta</span><strong>{dateTime(adn.lastCheckedAt)}</strong></div>
          <div><span>Último NSU salvo</span><strong>{adn.lastNsu}</strong></div>
          <div><span>Busca automática</span><strong>{automaticCollection ? "Diária, configurada no servidor" : adnEnabled ? "Não confirmada neste ambiente" : "Desativada"}</strong></div>
        </div></> : <p className={styles.unavailable}>{adn.state === "ready"
          ? "Ainda não há coleta registrada. Uma lista vazia não significa ausência de notas."
          : "Não foi possível ler o acervo ADN. Nenhum total foi estimado."}</p>}
        <Link className={styles.action} href={gestaoPath("/fiscal/notas?fonte=adn")}>Ver NFS-e e eventos <span aria-hidden="true">→</span></Link>
      </section>

      <section className={styles.sourceCard} aria-labelledby="sieg-title">
        <div className={styles.cardTop}><span className={styles.sourceName}>03 · Documentos importados</span>
          <span className={styles.status} data-tone={allSiegMonthsThroughEnd ? "good" : "warn"}>
            {sieg.state !== "ready" ? "Consulta indisponível" : !collected ? "Sem exportações" : divergent ? "Há divergências"
              : allSiegMonthsThroughEnd ? "Recortes até fim do mês" : "Recorte em andamento"}</span></div>
        <h2 id="sieg-title">SIEG</h2><p>Lista de NF-e e CT-e obtidas de “Notas baixadas”. A exportação é manual e tem um corte próprio; NFS-e são consultadas no ADN.</p>
        {sieg.state === "ready" ? <><dl className={styles.metrics}>
          <div><dt>NF-e e CT-e</dt><dd>{number(sieg.total)}</dd></div>
          <div><dt>Meses com recorte</dt><dd>{collected} <small>/ {periods.length}</small></dd></div>
          <div><dt>Com divergência</dt><dd>{divergent}</dd></div>
        </dl><p className={styles.timestamp}>Último corte · {shortDate(latestCut)}</p></>
          : <p className={styles.unavailable}>Não foi possível ler o arquivo importado. Nenhum total foi estimado.</p>}
        <Link className={styles.action} href={gestaoPath("/fiscal/sieg")}>Ver documentos importados <span aria-hidden="true">→</span></Link>
      </section>
    </div>

    {sieg.state === "ready" ? <section className={styles.periodSection} aria-labelledby="period-title">
      <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>Linha do tempo · SIEG</p><h2 id="period-title">Cobertura por mês</h2></div>
        <p>Recortes mensais de NF-e e CT-e em “Notas baixadas”, conferidos por modelo. O corte do mês atual pode estar em andamento; esta lista não comprova cobertura fiscal completa.</p></div>
      <ol className={styles.periodList}>{periods.map(period => <li key={period.period}>
        <strong className={styles.month}>{monthLabel(period.period)}</strong>
        <span className={styles.periodStatus} data-state={period.status}>{periodStates[period.status]}</span>
        <span className={styles.periodCount}>{period.sourceRows === null ? "Nenhuma linha conferida"
          : `${number(period.importedRows ?? 0)} de ${number(period.sourceRows)} linhas importadas`}</span>
        <span className={styles.periodCut}>Corte: {shortDate(period.cutoffDate)}</span>
      </li>)}</ol>
    </section> : null}
    <section className={styles.caveat} aria-labelledby="limits-title">
      <h2 id="limits-title">O que ainda não está conferido</h2>
      <p>Consulta recente na ADN indica atualização do cursor, não cobertura contábil completa. Os recortes do SIEG precisam ser renovados e confrontados com portal, documentos e contabilidade. Nota emitida não significa recebimento financeiro.</p>
    </section>
  </div>;
}
