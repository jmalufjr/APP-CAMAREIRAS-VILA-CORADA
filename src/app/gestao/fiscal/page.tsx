import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getInvoiceArchive } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import { listNfceDocuments } from "@/gestao/lib/integrations/fiscal/notes-read.server";
import { EMISSION_PERIODS, DEFAULT_EMISSION_PERIOD, summarizeEmission } from "./emissao/emission-board";
import { consumptionRows, filterIssuedNotes, issuedPeriod, issuedTotals, lodgingRows, parseIssuedFilters } from "./emitidas/issued-notes";
import { triggerFiscalCollection } from "./fiscal-collection-trigger.server";
import { loadEmissionBoard, receivedMonthCounts } from "./fiscal-data.server";
import { count, dateTime, daysAgoKey, elapsed, money, monthKey, monthLabel, plural } from "./fiscal-format";
import { fiscalSectionHref, fiscalSections } from "./fiscal-sections";
import { Notice, PageHeader, Pill, StatCard } from "./fiscal-ui";
import styles from "./fiscal.module.css";
import { getFiscalHealth } from "./situacao/fiscal-health.server";
import { CollectNow } from "./situacao/health-actions";
import { describeSource, latestCollection } from "./situacao/health-view";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Fiscal · Vila Corada" };

const SHORTCUT_TEXT: Record<string, string> = {
  issue: "Veja as reservas encerradas e emita o que falta, com confirmação.",
  issued: "Consulte, baixe o PDF e o XML ou cancele uma nota já emitida.",
  received: "Notas de compras, fretes e serviços que chegaram para a pousada.",
  products: "Ligue cada produto do bar e do frigobar à linha da contabilidade.",
  health: "Certificado digital, o que está ligado e a última busca na SEFAZ.",
};

/**
 * Notas emitidas no mês corrente, pelos mesmos critérios da seção "Notas emitidas": só conta nota de consumo
 * gravada como produção. As de teste são contadas à parte e nunca entram no total.
 */
async function issuedThisMonth(month: string) {
  const period = issuedPeriod(month);
  const range = { from: period.from ?? undefined, to: period.to ?? undefined };
  const [archive, consumption, tests] = await Promise.all([
    getInvoiceArchive(),
    listNfceDocuments({ environment: "production", ...range, pageSize: 200 }),
    listNfceDocuments({ environment: "homologation", statuses: ["issued"], ...range, pageSize: 1 }),
  ]);
  const rows = [
    ...(archive.state === "ready" ? lodgingRows(archive.entries, [], new Map()) : []),
    ...consumptionRows(consumption.documents),
  ];
  return {
    totals: issuedTotals(filterIssuedNotes(rows, parseIssuedFilters({}, period))),
    lodgingAvailable: archive.state === "ready",
    consumptionAvailable: consumption.available,
    consumptionComplete: consumption.total <= consumption.documents.length,
    testNotes: tests.available ? tests.total : 0,
  };
}

export default async function FiscalOverviewPage() {
  triggerFiscalCollection();
  const month = monthKey();
  const emissionWindow = EMISSION_PERIODS.find(item => item.key === DEFAULT_EMISSION_PERIOD)!;
  const [board, health, received, issued, canWrite] = await Promise.all([
    loadEmissionBoard(daysAgoKey(emissionWindow.days ?? 60)), getFiscalHealth(), receivedMonthCounts(month), issuedThisMonth(month),
    cookies().then(store => canStartFiscalSync(getBoundSessionIdentity(store.getAll()))),
  ]);
  const summary = board.state === "ready" ? summarizeEmission(board.rows.map(row => row.need)) : null;
  const enabled = { nfse: health.switches.nfseCollection, nfe: health.switches.dfeCollection, cte: health.switches.dfeCollection };
  const latest = latestCollection(health.sources);
  const certificate = health.certificate;
  const certificateAlert = certificate.state !== "ok";
  const otherProblems = health.problems.length - (certificateAlert ? 1 : 0);
  const emissionHref = (filter: string) => gestaoPath(`/fiscal/emissao?falta=${filter}`);
  const unavailableHint = "Não foi possível consultar agora";

  return <div className={styles.page}>
    <PageHeader eyebrow="Fiscal" title="Visão geral" lead="O que precisa de atenção hoje nas notas da pousada e quando a SEFAZ foi consultada pela última vez." />

    {certificateAlert ? <Notice tone={certificate.state === "expiring" ? "warn" : "bad"} title="Certificado digital pede atenção" role="alert">
      {health.problems[0] ?? "Confira o certificado digital."} <Link href={fiscalSectionHref("health")}>Abrir Situação</Link>
    </Notice> : null}
    {otherProblems > 0 ? <Notice tone="warn" title={otherProblems === 1 ? "Um ponto de configuração pede atenção" : `${otherProblems} pontos de configuração pedem atenção`}>
      Veja o que falta em <Link href={fiscalSectionHref("health")}>Situação</Link>.
    </Notice> : null}
    {board.state === "ready" && board.environment === "homologation" ? <Notice tone="warn" title="Nota de consumo em ambiente de teste">
      As notas de consumo emitidas agora são de teste e não têm valor fiscal: aparecem como “Teste” e não entram em nenhum número desta página. Quem liga a nota de consumo de verdade é quem cuida do sistema; o ambiente atual aparece em Situação.
    </Notice> : null}

    <section aria-label="Pendências">
      <div className={styles.stats}>
        <StatCard value={summary ? count(summary.lodgingMissing) : "—"} tone={!summary ? "neutral" : summary.lodgingMissing ? "warn" : "ok"}
          label={summary?.lodgingMissing === 1 ? "reserva sem nota de hospedagem" : "reservas sem nota de hospedagem"}
          hint={summary ? `Reservas encerradas nos ${emissionWindow.label.toLowerCase()}` : unavailableHint} href={emissionHref("hospedagem")} action="Emitir" />
        <StatCard value={summary ? count(summary.consumptionAccountsMissing) : "—"} tone={!summary ? "neutral" : summary.consumptionAccountsMissing ? "warn" : "ok"}
          label={summary?.consumptionAccountsMissing === 1 ? "conta de consumo sem nota" : "contas de consumo sem nota"}
          hint={summary ? `Bar e frigobar já pagos, ainda sem nota${summary.testNotes ? ` · ${plural(summary.testNotes, "reserva com nota só de teste", "reservas com nota só de teste")}` : ""}` : unavailableHint}
          href={emissionHref("consumo")} action="Emitir" />
        <StatCard value={summary ? count(summary.problemNotes) : "—"} tone={!summary ? "neutral" : summary.problemNotes ? "bad" : "ok"}
          label={summary?.problemNotes === 1 ? "nota com problema" : "notas com problema"}
          hint={summary ? "Notas que não foram aceitas ou que ainda esperam resposta" : unavailableHint} href={emissionHref("problemas")} action="Resolver" />
        <StatCard value={count(received.total)} tone="neutral"
          label={received.total === 1 ? "documento recebido este mês" : "documentos recebidos este mês"}
          hint={`${received.nfe ?? "—"} de compras · ${received.cte ?? "—"} de fretes · ${received.nfse ?? "—"} de serviços${received.complete ? "" : " · contagem incompleta"}`}
          href={fiscalSectionHref("received")} action="Ver recebidas" />
      </div>
    </section>

    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="visao-sefaz">
        <div className={styles.panelHead}><div><h2 id="visao-sefaz">Última atualização da SEFAZ</h2>
          <p>{latest ? `${dateTime(latest)} (${elapsed(latest)})` : "Ainda não houve nenhuma busca."}</p></div>
          <Link className={styles.buttonQuiet} href={fiscalSectionHref("health")}>Ver a situação</Link></div>
        <div className={styles.panelBody}>
          <dl className={styles.facts}>{health.sources.map(status => {
            const view = describeSource(status, enabled[status.source]);
            return <div key={status.source}><dt>{view.label}</dt>
              <dd><Pill tone={view.status.tone}>{view.status.label}</Pill>{status.lastCheckedAt ? ` · ${elapsed(status.lastCheckedAt)}` : ""}</dd></div>;
          })}</dl>
          {/* O botão busca de verdade, aqui mesmo; quem só consulta vê o caminho para a Situação, acima. */}
          {canWrite ? <CollectNow /> : null}
        </div>
      </section>

      <section className={styles.panel} aria-labelledby="visao-mes">
        <div className={styles.panelHead}><div><h2 id="visao-mes">Emitidas em {monthLabel(month)}</h2><p>Notas com valor fiscal emitidas por este sistema no mês.</p></div>
          <Link className={styles.buttonQuiet} href={gestaoPath(`/fiscal/emitidas?periodo=${month}`)}>Ver todas</Link></div>
        <div className={styles.panelBody}>
          <dl className={styles.facts}>
            <div><dt>Notas de hospedagem</dt><dd>{issued.lodgingAvailable ? `${plural(issued.totals.nfse.issued, "nota")} · ${money(issued.totals.nfse.issuedCents)}` : "Indisponível agora"}</dd></div>
            <div><dt>Notas de consumo</dt><dd>{!issued.consumptionAvailable ? "Indisponível agora"
              : `${plural(issued.totals.nfce.issued, "nota")}${issued.consumptionComplete ? "" : " ou mais"} · ${money(issued.totals.nfce.issuedCents)}`}</dd></div>
            <div><dt>Canceladas no mês</dt><dd>{count(issued.totals.nfse.cancelled + issued.totals.nfce.cancelled)}</dd></div>
            {issued.testNotes ? <div><dt>Notas de teste (fora dos totais)</dt>
              <dd><Link className={styles.link} href={gestaoPath(`/fiscal/emitidas?ambiente=teste&periodo=${month}`)}>{plural(issued.testNotes, "nota")}</Link></dd></div> : null}
          </dl>
        </div>
      </section>
    </div>

    <nav aria-label="Seções da área fiscal">
      <ul className={styles.shortcuts}>{fiscalSections.filter(section => section.key !== "overview").map(section => <li key={section.key}>
        <Link href={gestaoPath(section.path)}><strong>{section.label}</strong><span>{SHORTCUT_TEXT[section.key]}</span></Link></li>)}</ul>
    </nav>
  </div>;
}
