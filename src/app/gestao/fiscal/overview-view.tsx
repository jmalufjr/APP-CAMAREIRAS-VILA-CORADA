import type { ReactNode } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import {
  ButtonLink, FiscalPage, Footnote, InlineNotice, KeyValueGrid, LinkCard, LinkGrid, Section, Stack, StatCard,
  StatGrid, StatusPill, TextLink, type AnyTone,
} from "./_ui";
import type { EmissionSummary } from "./emissao/emission-board";
import type { IssuedTotals } from "./emitidas/issued-notes";
import type { ReceivedMonthCounts } from "./fiscal-data.server";
import { count, money, monthLabel, plural } from "./fiscal-format";
import { fiscalSectionHref } from "./fiscal-sections";

/**
 * Desenho da Visão geral, sem buscar nada: recebe os números prontos e monta a página com o kit (_ui).
 * É a página de referência do kit para as outras seções: cabeçalho pelo FiscalPage, blocos pelo Section,
 * números pelo StatCard, selos pelo StatusPill. Quem busca os dados é page.tsx.
 */
export type OverviewSource = { key: string; label: string; status: { label: string; tone: AnyTone }; when: string | null };

export type FiscalOverviewProps = {
  /** Mês corrente, "2026-11". */
  month: string;
  /** Pendências das reservas encerradas; null quando não deu para consultar. */
  summary: EmissionSummary | null;
  /** Janela das pendências, em minúsculas (ex.: "últimos 60 dias"). */
  windowLabel: string;
  /** true quando a nota de consumo está sendo emitida em ambiente de teste. */
  testEnvironment: boolean;
  /** Aviso do certificado digital, quando ele pede atenção. */
  certificate: { tone: "warn" | "bad"; message: string } | null;
  /** Outros pontos de configuração que pedem atenção. */
  otherProblems: number;
  issued: { totals: IssuedTotals; lodgingAvailable: boolean; consumptionAvailable: boolean; consumptionComplete: boolean; testNotes: number };
  received: ReceivedMonthCounts;
  sefaz: {
    /** Quando foi a última busca, por extenso; null se nunca houve. */
    latest: string | null;
    sources: readonly OverviewSource[];
    /** Botão "Atualizar agora", só para quem pode buscar. */
    action?: ReactNode;
  };
};

const UNAVAILABLE = "Não foi possível consultar agora";

export function FiscalOverview({ month, summary, windowLabel, testEnvironment, certificate, otherProblems, issued, received, sefaz }: FiscalOverviewProps) {
  const emission = (filter: string) => gestaoPath(`/fiscal/emissao?falta=${filter}`);
  const issuedHref = (kind?: "nfse" | "nfce") => gestaoPath(`/fiscal/emitidas?periodo=${month}${kind ? `&tipo=${kind}` : ""}`);
  const pending = summary ? summary.lodgingMissing + summary.consumptionAccountsMissing + summary.problemNotes : null;
  const { nfse, nfce } = issued.totals;
  const cancelled = nfse.cancelled + nfce.cancelled;
  const issuedCents = (issued.lodgingAvailable ? nfse.issuedCents : 0) + (issued.consumptionAvailable ? nfce.issuedCents : 0);
  const anyIssuedSource = issued.lodgingAvailable || issued.consumptionAvailable;
  const allIssuedSources = issued.lodgingAvailable && issued.consumptionAvailable && issued.consumptionComplete;

  return <FiscalPage title="Visão geral" trail={[{ label: "Fiscal" }]}
    lead="O que precisa de atenção nas notas da pousada e como está o mês."
    actions={<ButtonLink variant="primary" icon="plus" href={fiscalSectionHref("issue")}>Emitir notas</ButtonLink>}>

    {certificate || otherProblems > 0 || testEnvironment ? <Stack>
      {certificate ? <InlineNotice tone={certificate.tone} title="Certificado digital pede atenção"
        action={<ButtonLink size="sm" href={fiscalSectionHref("health")}>Abrir Situação</ButtonLink>}>{certificate.message}</InlineNotice> : null}
      {otherProblems > 0 ? <InlineNotice tone="warn" role="status"
        title={otherProblems === 1 ? "Um ponto de configuração pede atenção" : `${otherProblems} pontos de configuração pedem atenção`}
        action={<ButtonLink size="sm" href={fiscalSectionHref("health")}>Ver o que falta</ButtonLink>} /> : null}
      {testEnvironment ? <InlineNotice tone="warn" title="Nota de consumo em ambiente de teste">
        As notas de consumo emitidas agora são de teste e não têm valor fiscal. Elas aparecem como “Teste” e não entram em nenhum número desta página. O ambiente atual aparece em Situação.
      </InlineNotice> : null}
    </Stack> : null}

    <Section title="Precisa de atenção" surface="plain"
      description={pending === null ? `${UNAVAILABLE}.` : pending === 0 ? `Nada pendente nas reservas encerradas nos ${windowLabel}.`
        : `Reservas encerradas nos ${windowLabel}. Toque em um cartão para resolver.`}>
      <StatGrid>
        <StatCard value={summary ? count(summary.lodgingMissing) : "—"} tone={!summary ? "neutral" : summary.lodgingMissing ? "warn" : "ok"}
          label={summary?.lodgingMissing === 1 ? "reserva sem nota de hospedagem" : "reservas sem nota de hospedagem"}
          hint={summary ? "Hóspede já saiu e a nota ainda não foi emitida" : UNAVAILABLE} href={emission("hospedagem")} action="Emitir" />
        <StatCard value={summary ? count(summary.consumptionAccountsMissing) : "—"} tone={!summary ? "neutral" : summary.consumptionAccountsMissing ? "warn" : "ok"}
          label={summary?.consumptionAccountsMissing === 1 ? "conta de consumo sem nota" : "contas de consumo sem nota"}
          hint={summary ? `Bar e frigobar já pagos${summary.testNotes ? ` · ${plural(summary.testNotes, "reserva com nota só de teste", "reservas com nota só de teste")}` : ""}` : UNAVAILABLE}
          href={emission("consumo")} action="Emitir" />
        <StatCard value={summary ? count(summary.problemNotes) : "—"} tone={!summary ? "neutral" : summary.problemNotes ? "bad" : "ok"}
          label={summary?.problemNotes === 1 ? "nota com problema" : "notas com problema"}
          hint={summary ? "Não foi aceita ou ainda espera resposta" : UNAVAILABLE} href={emission("problemas")} action="Resolver" />
      </StatGrid>
    </Section>

    <Section title="Este mês" surface="plain" description={`Notas com valor fiscal em ${monthLabel(month)}.`}
      actions={<ButtonLink size="sm" href={issuedHref()}>Ver notas emitidas</ButtonLink>}>
      <StatGrid>
        <StatCard size="compact" value={anyIssuedSource ? money(issuedCents) : "—"} label="emitidos em notas"
          hint={!anyIssuedSource ? UNAVAILABLE : allIssuedSources ? "Hospedagem e consumo somados" : "Valor parcial: parte das notas não pôde ser lida agora"} />
        <StatCard value={issued.lodgingAvailable ? count(nfse.issued) : "—"} href={issuedHref("nfse")} action="Ver"
          label={nfse.issued === 1 ? "nota de hospedagem emitida" : "notas de hospedagem emitidas"}
          hint={issued.lodgingAvailable ? money(nfse.issuedCents) : UNAVAILABLE} />
        <StatCard value={issued.consumptionAvailable ? `${count(nfce.issued)}${issued.consumptionComplete ? "" : "+"}` : "—"} href={issuedHref("nfce")} action="Ver"
          label={nfce.issued === 1 ? "nota de consumo emitida" : "notas de consumo emitidas"}
          hint={issued.consumptionAvailable ? money(nfce.issuedCents) : UNAVAILABLE} />
        <StatCard value={count(received.total)} href={fiscalSectionHref("received")} action="Ver"
          label={received.total === 1 ? "nota recebida" : "notas recebidas"}
          hint={`${received.nfe ?? "—"} de compras · ${received.cte ?? "—"} de fretes · ${received.nfse ?? "—"} de serviços · ${received.nfce ?? "—"} ${received.nfce === 1 ? "cupom" : "cupons"}. Sem as canceladas${received.complete ? "" : " · contagem incompleta"}`} />
      </StatGrid>
      {cancelled || issued.testNotes ? <Footnote>
        {cancelled ? `${plural(cancelled, "nota cancelada", "notas canceladas")} no mês.` : null}
        {cancelled && issued.testNotes ? " " : null}
        {issued.testNotes ? <>Fora dos totais: <TextLink href={gestaoPath(`/fiscal/emitidas?ambiente=teste&periodo=${month}`)}>
          {plural(issued.testNotes, "nota de teste", "notas de teste")}</TextLink>.</> : null}
      </Footnote> : null}
    </Section>

    <Section title="Atualização da SEFAZ" id="visao-sefaz"
      description={sefaz.latest ? `Última busca de notas recebidas: ${sefaz.latest}.` : "Ainda não houve nenhuma busca de notas recebidas."}
      actions={<ButtonLink size="sm" href={fiscalSectionHref("health")}>Ver a situação</ButtonLink>}>
      <KeyValueGrid columns={3} items={sefaz.sources.map(source => ({
        label: source.label,
        value: <StatusPill tone={source.status.tone}>{source.status.label}</StatusPill>,
        hint: source.when ? `Última busca ${source.when}` : "Ainda não buscou",
      }))} />
      {sefaz.action}
    </Section>

    <Section title="Emitir" surface="plain" description="Cada nota mostra o valor e só é enviada depois da sua confirmação.">
      <LinkGrid>
        <LinkCard href={emission("hospedagem")} title="Nota de hospedagem">Para reservas já encerradas.</LinkCard>
        <LinkCard href={emission("consumo")} title="Nota de consumo">Bar e frigobar, depois que a conta é paga.</LinkCard>
        <LinkCard href={emission("todas")} title="Todas as reservas encerradas">Ver o que já foi emitido em cada uma.</LinkCard>
      </LinkGrid>
    </Section>
  </FiscalPage>;
}

