import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getNfceNumberReview } from "@/gestao/lib/integrations/fiscal/nfce-issuance.server";
import type { FiscalCertificateState } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { storedDocumentCounts } from "../fiscal-data.server";
import { count, dateOnly, dateTime, elapsed } from "../fiscal-format";
import { Notice, PageHeader, Pill, type Tone } from "../fiscal-ui";
import styles from "../fiscal.module.css";
import { getFiscalHealth } from "./fiscal-health.server";
import { HealthActions } from "./health-actions";
import { describeSource, latestCollection } from "./health-view";
import { NumberReview } from "./number-review";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Situação fiscal · Vila Corada" };

const CERTIFICATE_STATES: Record<FiscalCertificateState, { label: string; tone: Tone }> = {
  ok: { label: "Válido", tone: "ok" },
  expiring: { label: "Perto de vencer", tone: "warn" },
  expired: { label: "Vencido", tone: "bad" },
  missing: { label: "Não instalado", tone: "bad" },
  invalid: { label: "Não pôde ser lido", tone: "bad" },
};
const LEGACY_RESULTS: Record<string, { tone: "ok" | "warn" | "bad"; title: string; text: string }> = {
  importado: { tone: "ok", title: "Notas novas guardadas", text: "A busca terminou e as notas encontradas já aparecem em Notas recebidas." },
  "sem-novos": { tone: "ok", title: "Nenhuma nota nova", text: "A busca terminou e não havia nada novo." },
  parcial: { tone: "warn", title: "Busca feita em parte", text: "Parte das notas foi guardada. Clique em Atualizar agora mais tarde para continuar de onde parou." },
  falha: { tone: "bad", title: "A busca não foi concluída", text: "Nada foi perdido. Confira os avisos desta página e tente de novo." },
};

function Switch({ title, on, onLabel = "Ligada", offLabel = "Desligada", children }: { title: string; on: boolean; onLabel?: string; offLabel?: string; children: string }) {
  return <li><strong>{title}</strong><Pill tone={on ? "ok" : "neutral"}>{on ? onLabel : offLabel}</Pill><small>{children}</small></li>;
}

export default async function FiscalHealthPage({ searchParams }: { searchParams: Promise<{ resultado?: string }> }) {
  const search = await searchParams;
  triggerFiscalCollection();
  const [health, stored, canWrite, numbering] = await Promise.all([
    getFiscalHealth(), storedDocumentCounts(),
    cookies().then(store => canStartFiscalSync(getBoundSessionIdentity(store.getAll()))),
    // Número de nota de consumo recusado 3 vezes: a série fica parada até uma pessoa decidir aqui.
    getNfceNumberReview().catch(() => ({ available: false, review: null })),
  ]);
  const { certificate, switches, configured } = health;
  const certificateState = CERTIFICATE_STATES[certificate.state];
  const enabled = { nfse: switches.nfseCollection, nfe: switches.dfeCollection, cte: switches.dfeCollection };
  const sources = health.sources.map(status => ({ status, view: describeSource(status, enabled[status.source]) }));
  const latest = latestCollection(health.sources);
  const legacy = search.resultado ? LEGACY_RESULTS[search.resultado] : undefined;
  const daysTone = certificate.state === "ok" ? undefined : certificate.state === "expiring" ? "warn" : "bad";

  return <div className={styles.page}>
    <PageHeader eyebrow="Fiscal · Situação" title="Situação"
      lead="O que precisa estar em ordem para emitir e receber notas: o certificado digital da empresa, o que está ligado e quando foi a última busca na SEFAZ." />
    {legacy ? <Notice tone={legacy.tone} title={legacy.title}>{legacy.text}</Notice> : null}
    {numbering.review ? <NumberReview canWrite={canWrite} review={{ number: numbering.review.number, series: numbering.review.series,
      test: numbering.review.environment === "homologation", attempts: numbering.review.attempts, rejections: numbering.review.rejections }} /> : null}
    {health.problems.length ? <div className={styles.notice} data-tone={certificate.state === "ok" || certificate.state === "expiring" ? "warn" : "bad"} role="status">
      <strong>{health.problems.length === 1 ? "Um ponto pede atenção" : `${health.problems.length} pontos pedem atenção`}</strong>
      <ul className={styles.problemList}>{health.problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
    </div> : <Notice tone="ok" title="Tudo em ordem">O certificado está válido e não falta nenhuma configuração para o que está ligado.</Notice>}

    <section className={styles.panel} aria-labelledby="situacao-atualizacao">
      <div className={styles.panelHead}><div><h2 id="situacao-atualizacao">Atualização das notas recebidas</h2>
        <p>{latest ? `Última busca na SEFAZ: ${dateTime(latest)} (${elapsed(latest)})` : "Ainda não houve nenhuma busca na SEFAZ."}</p></div></div>
      <div className={styles.panelBody}>
        <HealthActions canWrite={canWrite} />
      </div>
    </section>

    <div className={styles.columns3}>
      {sources.map(({ status, view }) => <section className={styles.sourceCard} key={status.source} aria-label={view.label}>
        <header><h3>{view.label}</h3><Pill tone={view.status.tone}>{view.status.label}</Pill></header>
        <dl className={styles.facts}>
          <div><dt>Última busca</dt><dd>{view.lastChecked}</dd></div>
          <div><dt>Resultado</dt><dd>{view.result}</dd></div>
          <div><dt>Próxima busca permitida</dt><dd>{view.next}</dd></div>
          <div><dt>Documentos guardados</dt><dd>{stored[status.source] === null ? "—" : count(stored[status.source]!)}</dd></div>
        </dl>
      </section>)}
    </div>

    <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="situacao-certificado">
        <div className={styles.panelHead}><div><h2 id="situacao-certificado">Certificado digital</h2><p>É a assinatura da empresa. Sem ele não se emite nem se busca nota.</p></div>
          <Pill tone={certificateState.tone}>{certificateState.label}</Pill></div>
        <div className={styles.panelBody}>
          <div className={styles.certificate}>
            <dl className={styles.facts}>
              <div><dt>Titular</dt><dd>{certificate.holder ?? "—"}</dd></div>
              <div><dt>É da empresa cadastrada?</dt><dd>{certificate.holderMatches === null ? "Não foi possível conferir" : certificate.holderMatches ? "Sim" : "Não"}</dd></div>
              <div><dt>Válido desde</dt><dd>{dateOnly(certificate.validFrom)}</dd></div>
              <div><dt>Válido até</dt><dd>{dateOnly(certificate.validTo)}</dd></div>
            </dl>
            <div className={styles.certificateDays} data-tone={daysTone}>
              <strong>{certificate.daysLeft === null ? "—" : count(certificate.daysLeft)}</strong>
              <span>{certificate.daysLeft === 1 ? "dia restante" : "dias restantes"}{certificate.state === "expiring" ? " · renove agora" : ""}</span>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.panel} aria-labelledby="situacao-chaves">
        <div className={styles.panelHead}><div><h2 id="situacao-chaves">O que está ligado</h2><p>Estas chaves são definidas no servidor por quem cuida do sistema.</p></div></div>
        <div className={styles.panelBody}>
          <ul className={styles.switches}>
            <Switch title="Emitir nota de hospedagem" on={switches.nfseIssuance}>Permite emitir a nota de hospedagem em “Emitir notas” e na página da reserva.</Switch>
            <Switch title="Emitir nota de consumo" on={switches.nfceIssuance}>
              {`Permite emitir a nota do bar e do frigobar. Ambiente: ${switches.nfceEnvironment === "production" ? "de verdade (as notas têm valor fiscal)" : switches.nfceEnvironment === "homologation" ? "teste (as notas não têm valor fiscal; o consumo fica pendente até a nota de verdade ser ligada, e não entra na nota de hospedagem)" : "ainda não definido (nada é enviado)"}.`}
            </Switch>
            <Switch title="Buscar notas de serviço recebidas" on={switches.nfseCollection}>Traz as notas de serviços contratados pela pousada.</Switch>
            <Switch title="Buscar notas de compra e de frete" on={switches.dfeCollection}>Traz da SEFAZ as notas de fornecedores e de transportadoras.</Switch>
            <Switch title="Avisar a SEFAZ que a nota foi vista" on={switches.nfeAcknowledgement}>Com esse aviso automático, a SEFAZ libera a nota completa de cada compra, e não só o resumo.</Switch>
            <Switch title="Atualização automática diária" on={configured.cronSecret} onLabel="Configurada" offLabel="Não configurada">Busca as notas sozinha, todo dia de madrugada.</Switch>
          </ul>
        </div>
      </section>
    </div>

    <details className={`${styles.details} ${styles.detailsStandalone}`}>
      <summary>Detalhes técnicos (para o suporte)</summary>
      <div className={styles.detailsBody}>
        <div className={styles.tableWrap}><table className={styles.table}>
          <thead><tr><th>Fonte</th><th>Último NSU</th><th>Maior NSU</th><th>Código</th><th>Mensagem</th><th>Bloqueio até</th><th>Lacunas</th></tr></thead>
          <tbody>{health.sources.map(status => <tr key={status.source}>
            <td data-label="Fonte"><strong>{status.source.toUpperCase()}</strong></td>
            <td data-label="Último NSU" className={styles.mono}>{status.ultNsu ?? "—"}</td>
            <td data-label="Maior NSU" className={styles.mono}>{status.maxNsu ?? "—"}</td>
            <td data-label="Código" className={styles.mono}>{status.lastStatusCode ?? "—"}</td>
            <td data-label="Mensagem">{status.lastMessage ?? "—"}</td>
            <td data-label="Bloqueio até" className={styles.numeric}>{dateTime(status.blockedUntil)}</td>
            <td data-label="Lacunas" className={styles.numeric}>{count(status.pendingGaps)}</td>
          </tr>)}</tbody>
        </table></div>
        <dl className={styles.facts}>
          <div><dt>CNPJ da empresa cadastrado</dt><dd>{configured.companyCnpj ? "Sim" : "Não"}</dd></div>
          <div><dt>Chave de proteção das notas emitidas</dt><dd>{configured.issuanceKey ? "Presente" : "Ausente"}</dd></div>
          <div><dt>Chave de proteção das notas recebidas</dt><dd>{configured.archiveKey ? "Presente" : "Ausente"}</dd></div>
          <div><dt>Dados do emitente da NFC-e</dt><dd>{configured.nfceEmitter ? "Presentes" : "Ausentes"}</dd></div>
          <div><dt>CSC da NFC-e (só no QR Code versão 2)</dt><dd>{configured.nfceCsc ? "Não falta" : "Ausente"}</dd></div>
          <div><dt>Conferido em</dt><dd>{dateTime(health.checkedAt)}</dd></div>
        </dl>
      </div>
    </details>
    <p className={styles.footnote}>Esta página nunca mostra senha, chave ou o arquivo do certificado: só se cada item está presente e em ordem.</p>
  </div>;
}
