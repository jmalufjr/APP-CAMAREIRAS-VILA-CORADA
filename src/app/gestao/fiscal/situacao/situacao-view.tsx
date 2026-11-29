import type { FiscalCollectionSource } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  ButtonLink, Card, DataCell, DataRow, DataTable, Disclosure, EmptyState, FiscalPage, Footnote, InlineNotice, KeyValueGrid, Section,
  Stack, StatusPill,
} from "../_ui";
import { Meter, NoticeBlock, NoticeList, SwitchItem, SwitchList } from "../_ui/produtos-situacao-pieces";
import { count, dateTime, elapsed } from "../fiscal-format";
import type { FiscalHealthView } from "./fiscal-health.server";
import { HealthActionsProvider, HealthButtons, HealthOutcome } from "./health-actions";
import { certificateView, describeSource, latestCollection, numberingItems, switchRows, type NumberingFacts } from "./health-view";
import { NumberReview, type NumberReviewView } from "./number-review";
import styles from "./situacao.module.css";

/**
 * Desenho da Situação, sem buscar nada: recebe a saúde da área pronta e monta o painel com o kit (_ui).
 * Quem busca os dados é page.tsx. Siglas e códigos (NSU, código de retorno, CSC) só dentro de "Detalhes técnicos".
 */
export type SituacaoViewProps = {
  /** false = só consulta: os botões ficam desligados e a decisão sobre a numeração não aparece. */
  canWrite: boolean;
  health: FiscalHealthView;
  /** Notas recebidas guardadas, por fonte; null = não foi possível contar. */
  stored: Readonly<Record<FiscalCollectionSource, number | null>>;
  numbering: NumberingFacts;
  /** Número de nota de consumo parado à espera de decisão. available=false = não deu para conferir agora. */
  review: { available: boolean; review: NumberReviewView | null };
  /** Resultado de uma busca vindo de um endereço antigo (?resultado=...). */
  legacyResult?: string;
  /** Só para teste: o "agora" das frases de tempo. */
  now?: Date;
};

const NUMBERING_ID = "situacao-numeracao";
const LEGACY_RESULTS: Record<string, { tone: "ok" | "warn" | "bad"; title: string; text: string }> = {
  importado: { tone: "ok", title: "Notas novas guardadas", text: "A busca terminou e as notas encontradas já aparecem em Notas recebidas." },
  "sem-novos": { tone: "ok", title: "Nenhuma nota nova", text: "A busca terminou e não havia nada novo." },
  parcial: { tone: "warn", title: "Busca feita em parte", text: "Parte das notas foi guardada. Clique em Atualizar agora mais tarde para continuar de onde parou." },
  falha: { tone: "bad", title: "A busca não foi concluída", text: "Nada foi perdido. Confira os avisos desta página e tente de novo." },
};

/** "29/11/2026 08:10 (há 2 horas)" → valor e, embaixo, o que estava entre parênteses. */
function withHint(text: string): { value: string; hint?: string } {
  const at = text.indexOf(" (");
  if (at <= 0 || !text.endsWith(")")) return { value: text };
  const hint = text.slice(at + 2, -1);
  return { value: text.slice(0, at), hint: `${hint[0].toUpperCase()}${hint.slice(1)}` };
}

export function SituacaoView({ canWrite, health, stored, numbering, review, legacyResult, now }: SituacaoViewProps) {
  const { certificate, switches, configured } = health;
  const cert = certificateView(certificate);
  const enabled = { nfse: switches.nfseCollection, nfe: switches.dfeCollection, cte: switches.dfeCollection };
  const sources = health.sources.map(status => ({ status, view: describeSource(status, enabled[status.source], now) }));
  const latest = latestCollection(health.sources);
  const legacy = legacyResult ? LEGACY_RESULTS[legacyResult] : undefined;
  const pending = review.review;
  const problemTone = certificate.state === "ok" || certificate.state === "expiring" ? "warn" : "bad";

  return <HealthActionsProvider>
    <FiscalPage title="Situação" lead="O que precisa estar em ordem para emitir e receber notas."
      actions={<HealthButtons canWrite={canWrite} />}>

      <Stack>
        {legacy ? <InlineNotice tone={legacy.tone} title={legacy.title}>{legacy.text}</InlineNotice> : null}
        <HealthOutcome />
        {!canWrite ? <InlineNotice title="Seu acesso permite consultar">Atualizar, testar a conexão e decidir sobre a numeração exigem um administrador.</InlineNotice> : null}
        {pending ? <InlineNotice tone="bad" role="status" title="A numeração da nota de consumo está parada"
          action={<ButtonLink size="sm" href={`#${NUMBERING_ID}`}>{canWrite ? "Ver e decidir" : "Ver o motivo"}</ButtonLink>}>
          O número {count(pending.number)} foi recusado {pending.attempts} vezes. Nenhuma nota de consumo sai até alguém decidir o que fazer com ele.
        </InlineNotice> : null}
        {health.problems.length ? <NoticeBlock tone={problemTone} role="status"
          title={health.problems.length === 1 ? "Um ponto pede atenção" : `${health.problems.length} pontos pedem atenção`}>
          <NoticeList items={health.problems} />
        </NoticeBlock> : !pending ? <InlineNotice tone="ok" title="Tudo em ordem">
          O certificado está válido e não falta nenhuma configuração para o que está ligado.
        </InlineNotice> : null}
      </Stack>

      <div className={styles.healthGrid}>
        <div className={styles.healthColumn}>
          <Section title="Certificado digital" description="É a assinatura da empresa. Sem ele não se emite nem se busca nota."
            actions={<StatusPill tone={cert.status.tone}>{cert.status.label}</StatusPill>}>
            <div className={styles.cardStack}>
              <div className={styles.certificate} data-tone={cert.tone}>
                <p className={styles.certificateDays}><strong>{cert.days}</strong><span>{cert.daysLabel}</span></p>
                {cert.meter ? <Meter label="Prazo do certificado digital" value={cert.meter.value} max={cert.meter.max} valueText={cert.meter.text} tone={cert.tone} /> : null}
                {cert.validFrom || cert.validTo ? <p className={styles.certificateRange}>
                  <span>Válido desde {cert.validFrom ?? "—"}</span><span>Válido até {cert.validTo ?? "—"}</span>
                </p> : null}
              </div>
              {cert.alert ? <InlineNotice tone={cert.alert.tone} role="note" title={cert.alert.title}>{cert.alert.text}</InlineNotice> : null}
              <KeyValueGrid items={[
                { label: "Titular", value: certificate.holder ?? "—" },
                { label: "É da empresa cadastrada?", value: certificate.holderMatches === null ? "Não foi possível conferir" : certificate.holderMatches ? "Sim" : "Não" },
              ]} />
            </div>
          </Section>

          <Section title="Numeração da nota de consumo" id={NUMBERING_ID} description="A série e o último número das notas do bar e do frigobar.">
            <div className={styles.cardStack}>
              <KeyValueGrid columns={2} items={numberingItems(numbering, pending ? { number: pending.number, attempts: pending.attempts } : null, review.available)} />
              {pending ? <NumberReview canWrite={canWrite} review={pending} /> : null}
            </div>
          </Section>
        </div>

        <Section title="O que está ligado" description="Quem liga e desliga é quem cuida do sistema, no servidor. Aqui é só consulta.">
          <SwitchList label="O que está ligado na área fiscal">
            {switchRows(switches, configured).map(row => <SwitchItem key={row.key} title={row.title} on={row.on} onLabel={row.state} offLabel={row.state}>{row.text}</SwitchItem>)}
          </SwitchList>
        </Section>
      </div>

      <Section title="Atualização das notas recebidas" surface="plain"
        description={latest ? `Última busca na SEFAZ: ${dateTime(latest)} (${elapsed(latest, now)}).` : "Ainda não houve nenhuma busca na SEFAZ."}>
        {sources.length ? <div className={styles.sourceGrid}>
          {sources.map(({ status, view }) => {
            const amount = stored[status.source];
            return <Card key={status.source}>
              <div className={styles.sourceHead}><h3>{view.label}</h3><StatusPill tone={view.status.tone} wrap>{view.status.label}</StatusPill></div>
              <KeyValueGrid columns={2} items={[
                { label: "Última busca", ...withHint(view.lastChecked) },
                { label: "Resultado", value: view.result },
                { label: "Próxima busca", ...withHint(view.next) },
                { label: "Notas guardadas", value: amount === null ? "—" : count(amount) },
              ]} />
            </Card>;
          })}
        </div> : <Card><EmptyState title="Não foi possível consultar agora">A situação de cada busca aparece aqui assim que a consulta voltar.</EmptyState></Card>}
      </Section>

      <Disclosure standalone summary="Detalhes técnicos (para o suporte)">
        <div className={styles.technical}>
          <div className={styles.technicalTable}>
            <DataTable caption="Dados técnicos de cada busca" columns={[{ label: "Fonte" }, { label: "Último NSU" }, { label: "Maior NSU" }, { label: "Código" },
              { label: "Mensagem" }, { label: "Bloqueio até", numeric: true }, { label: "Lacunas", numeric: true }]}>
              {health.sources.map(status => <DataRow key={status.source}>
                <DataCell primary><strong>{status.source.toUpperCase()}</strong></DataCell>
                <DataCell label="Último NSU"><span className={styles.mono}>{status.ultNsu ?? "—"}</span></DataCell>
                <DataCell label="Maior NSU"><span className={styles.mono}>{status.maxNsu ?? "—"}</span></DataCell>
                <DataCell label="Código"><span className={styles.mono}>{status.lastStatusCode ?? "—"}</span></DataCell>
                <DataCell label="Mensagem">{status.lastMessage ?? "—"}</DataCell>
                <DataCell label="Bloqueio até" numeric>{dateTime(status.blockedUntil)}</DataCell>
                <DataCell label="Lacunas" numeric>{count(status.pendingGaps)}</DataCell>
              </DataRow>)}
            </DataTable>
          </div>
          <KeyValueGrid columns={3} items={[
            { label: "CNPJ da empresa cadastrado", value: configured.companyCnpj ? "Sim" : "Não" },
            { label: "Chave de proteção das notas emitidas", value: configured.issuanceKey ? "Presente" : "Ausente" },
            { label: "Chave de proteção das notas recebidas", value: configured.archiveKey ? "Presente" : "Ausente" },
            { label: "Dados do emitente da NFC-e", value: configured.nfceEmitter ? "Presentes" : "Ausentes" },
            { label: "CSC da NFC-e (só no QR Code versão 2)", value: configured.nfceCsc ? "Não falta" : "Ausente" },
            { label: "Conferido em", value: dateTime(health.checkedAt) },
          ]} />
        </div>
      </Disclosure>

      <Footnote>Esta página nunca mostra senha, chave ou o arquivo do certificado: só se cada item está presente e em ordem.</Footnote>
    </FiscalPage>
  </HealthActionsProvider>;
}
