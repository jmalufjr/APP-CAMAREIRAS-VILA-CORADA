import type { ReactNode } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import type { IssuedConsumptionRead, ReceivedServiceNoteList, ReceivedTypeSummary } from "../fiscal-data.server";
import { Card, Field, FilterBar, FiscalPage, Footnote, Section, StatCard, StatGrid, Tabs, TextLink, Toolbar } from "../_ui";
import { count, money, monthKey, monthLabel, plural } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import { FilterChips, MonthField, SyncLine } from "./received-controls";
import {
  ArchiveListView, CouponList, DfeList, ServiceList, archiveMonths, issuedBlockShown, type ArchiveListData, type CouponListData, type DfeListData, type ListContext,
} from "./received-lists";
import styles from "./received.module.css";
import {
  RECEIVED_TABS, monthStepper, periodParam, periodPhrase, receivedHref,
  type ReceivedFilter, type ReceivedLink, type ReceivedPeriod, type ReceivedTab,
} from "./received-view";

/**
 * Desenho de "Notas recebidas", sem buscar nada: recebe os números e a lista prontos de page.tsx e monta a página
 * com o kit fiscal. No topo, o resumo do mês por tipo e a última busca na SEFAZ; depois, as abas com contadores e a
 * lista da aba escolhida, com mês, busca e situação numa barra só.
 */

/** Resumo de um tipo de nota no mês (a mesma conta da Visão geral). null = não foi possível consultar. */
export type TypeSummary = ReceivedTypeSummary;

export type ReceivedSummary = {
  month: string; nfe: TypeSummary; cte: TypeSummary; nfse: TypeSummary;
  /** Só os cupons de compra lançados em Compras. */
  nfce: TypeSummary;
  /** Notas de consumo emitidas pela pousada no mês: uma linha discreta no cartão de cupons, fora do valor dele. */
  nfceIssued?: TypeSummary;
};

export type ReceivedListData =
  | DfeListData
  | { tab: "nfse"; result: ReceivedServiceNoteList }
  | { tab: "nfce"; data: CouponListData; issued?: IssuedConsumptionRead }
  | ({ tab: "arquivo" } & ArchiveListData);

export type ReceivedNotesViewProps = {
  tab: ReceivedTab;
  period: ReceivedPeriod;
  /** Texto da busca por fornecedor ("" quando não há). */
  search: string;
  /** Chip de situação escolhido (só vale em compras e fretes). */
  filter: ReceivedFilter;
  summary: ReceivedSummary;
  /** Contador de cada aba, para o período da lista. null = não foi possível contar. */
  counts: Record<ReceivedTab, number | null>;
  sync: { latest: string | null; action?: ReactNode };
  list: ReceivedListData;
  /** Instante de referência (o "agora" da página), para o mês atual e o seletor de mês. */
  now?: Date;
};

const UNAVAILABLE = "Não foi possível consultar agora";

const SUMMARY_CARDS: ReadonlyArray<{ key: "nfe" | "cte" | "nfse" | "nfce"; label: string; one: string; many: string }> = [
  { key: "nfe", label: "em compras", one: "nota de compra", many: "notas de compra" },
  { key: "cte", label: "em fretes", one: "nota de frete", many: "notas de frete" },
  { key: "nfse", label: "em serviços", one: "nota de serviço", many: "notas de serviço" },
  { key: "nfce", label: "em cupons de compra", one: "cupom lançado", many: "cupons lançados" },
];

/**
 * "+ 1 nota de consumo emitida, R$ 76,00": o que a pousada emitiu no mês, ao lado dos cupons de compra. Num mês com
 * mais notas do que a leitura alcança, a quantidade e o valor só cobrem as lidas: a linha diz "pelo menos" e "parcial".
 */
function issuedHint(issued: TypeSummary | undefined): ReactNode {
  if (!issued?.count) return null;
  return <span className={styles.statDetail}>+ {issued.partial ? "pelo menos " : ""}{plural(issued.count, "nota de consumo emitida", "notas de consumo emitidas")}, {money(issued.amountCents)}{issued.partial ? " · contagem parcial" : ""}</span>;
}

function summaryHint(summary: NonNullable<TypeSummary>, one: string, many: string): ReactNode {
  const extras = [
    summary.cancelled ? `${plural(summary.cancelled, "cancelada")} fora do valor` : null,
    summary.summaries ? `${count(summary.summaries)} só com resumo` : null,
    summary.partial ? "contagem parcial" : null,
  ].filter(Boolean);
  return <>
    <span className={styles.statDetail}>{plural(summary.count, one, many)}</span>
    {extras.length ? <span className={styles.statDetail}>{extras.join(" · ")}</span> : null}
  </>;
}

const FOOTNOTES: Record<ReceivedTab, ReactNode> = {
  nfe: <>“Só resumo” quer dizer que a SEFAZ liberou apenas os dados principais da nota (fornecedor, valor e data). A nota completa chega depois, sozinha, e então dá para ver o PDF. Nota recebida não é despesa paga: o pagamento é controlado no Financeiro.</>,
  cte: <>“Só resumo” quer dizer que a SEFAZ liberou apenas os dados principais da nota (transportadora, valor e data). A nota completa chega depois, sozinha. Nota recebida não é despesa paga: o pagamento é controlado no Financeiro.</>,
  nfse: <>Nota recebida não é despesa paga: o pagamento é controlado no Financeiro.</>,
  nfce: <>Um cupom de compra só aparece aqui quando é lançado em Compras, com o link do QR code ou os 44 números do cupom no número da nota ou nas observações. As notas de consumo que a pousada emite para os hóspedes aparecem no primeiro bloco e, com todas as ações, em <TextLink href={fiscalSectionHref("issued")}>Notas emitidas</TextLink>.</>,
  arquivo: <>Este arquivo não recebe documentos novos: serve para consultar o passado. As notas de agora ficam nas outras abas.</>,
};

export function ReceivedNotesView({ tab, period, search, filter, summary, counts, sync, list, now = new Date() }: ReceivedNotesViewProps) {
  const current = RECEIVED_TABS.find(item => item.key === tab)!;
  const currentMonth = monthKey(now);
  const mes = periodParam(tab, period, now);
  const q = search || null;
  const link = (extra: Partial<ReceivedLink> = {}) => receivedHref({ tab, mes, q, ...extra });
  const context: ListContext = { period, search, link, now };
  // Ao trocar de aba, o mês acompanha entre as abas do dia a dia; o arquivo histórico tem o seu próprio período.
  const tabHref = (target: ReceivedTab) => receivedHref({ tab: target, mes: target === "arquivo" || tab === "arquivo" ? null : mes, q });
  const summaryMonthParam = summary.month === currentMonth ? null : summary.month;
  const chips = list.tab === "nfe" || list.tab === "cte";
  const archive = list.tab === "arquivo" ? list : null;
  const archiveReady = archive?.result.state === "ready";

  return <FiscalPage title="Notas recebidas"
    lead="Notas que outras empresas emitiram para a pousada: compras, fretes, serviços e cupons de loja.">

    <Section title={`Resumo de ${monthLabel(summary.month)}`} surface="plain" id="recebidas-resumo"
      description={tab === "arquivo" ? "Valor das notas recebidas no mês atual. O arquivo histórico é consultado à parte, logo abaixo."
        : period.mode === "all" ? "Valor das notas recebidas no mês atual. A lista abaixo mostra todos os meses."
        : "Valor das notas recebidas no mês, por tipo. Notas canceladas ficam fora do valor."}>
      <StatGrid>
        {SUMMARY_CARDS.map(card => {
          const data = summary[card.key];
          return <StatCard key={card.key} size="compact" value={data ? money(data.amountCents) : "—"} label={card.label}
            hint={<>{data ? summaryHint(data, card.one, card.many) : UNAVAILABLE}{card.key === "nfce" ? issuedHint(summary.nfceIssued) : null}</>}
            href={receivedHref({ tab: card.key, mes: summaryMonthParam })} action="Ver a lista" />;
        })}
      </StatGrid>
      <SyncLine latest={sync.latest} action={sync.action} />
    </Section>

    <Section title="Lista de notas" surface="plain" id="recebidas-lista" description={current.hint}>
      {/* Mesmo desenho de Notas emitidas: as abas são a primeira faixa dentro do cartão, seguidas dos filtros. */}
      <Card padded={false}>
        <Tabs label="Tipo de nota recebida" active={tab}
          items={RECEIVED_TABS.map(item => ({ key: item.key, label: item.label, href: tabHref(item.key), count: counts[item.key] ?? undefined }))} />
        {archive ? (archiveReady ? <FilterBar action={gestaoPath("/fiscal/recebidas")} label="Filtrar o arquivo histórico" keep={{ aba: tab }}
          clearHref={search || period.mode === "month" || archive.model !== "all" || archive.role !== "all" ? receivedHref({ tab }) : undefined}>
          <Field label="Buscar por fornecedor" grow><input type="search" name="q" defaultValue={search} placeholder="Nome do fornecedor" /></Field>
          <Field label="Mês"><select name="mes" defaultValue={period.mode === "month" ? period.month : ""}>
            <option value="">Todos os meses</option>
            {archiveMonths(archive.result).map(month => <option key={month} value={month}>{monthLabel(month)}</option>)}
          </select></Field>
          <Field label="Tipo"><select name="modelo" defaultValue={archive.model === "all" ? "" : archive.model}>
            <option value="">Compras e fretes</option><option value="NFE">Compras (NF-e)</option><option value="CTE">Fretes (CT-e)</option>
          </select></Field>
          <Field label="Vínculo"><select name="papel" defaultValue={archive.role === "all" ? "" : archive.role}>
            <option value="">Todos</option><option value="recipient">Recebidas</option><option value="issuer">Emitidas pela pousada</option><option value="other">Outro vínculo</option>
          </select></Field>
        </FilterBar> : null)
          : <FilterBar action={gestaoPath("/fiscal/recebidas")} label={`Filtrar ${current.label}`}
            keep={{ aba: tab, mes: mes ?? undefined, situacao: chips && filter !== "todas" ? filter : undefined }}
            clearHref={search ? link({ q: null, situacao: chips ? filter : null }) : undefined}>
            <MonthField view={monthStepper(period, now)} href={target => link({ mes: target, situacao: chips ? filter : null })} />
            <Field label="Buscar por fornecedor" grow><input type="search" name="q" defaultValue={search} placeholder="Nome do fornecedor" /></Field>
          </FilterBar>}
        <ListToolbar list={list} period={period} search={search} filter={filter} link={link} />
        {list.tab === "nfse" ? <ServiceList result={list.result} context={context} />
          : list.tab === "nfce" ? <CouponList data={list.data} issued={list.issued} context={context} />
          : list.tab === "arquivo" ? <ArchiveListView data={list} context={context} />
          : <DfeList data={list} filter={filter} context={context} />}
      </Card>
      <Footnote>{FOOTNOTES[tab]}</Footnote>
    </Section>
  </FiscalPage>;
}

/** Faixa entre os filtros e a tabela: quantas notas a lista tem (e quanto somam, quando há filtro) e os chips. */
function ListToolbar({ list, period, search, filter, link }: {
  list: ReceivedListData; period: ReceivedPeriod; search: string; filter: ReceivedFilter; link: (extra?: Partial<ReceivedLink>) => string;
}) {
  let total: number | null = null;
  let amountCents: number | null = null;
  let noun: [string, string] = ["nota", "notas"];
  if (list.tab === "nfse") {
    if (list.result.state === "ready") { total = list.result.total; amountCents = search ? list.result.totals?.amountCents ?? null : null; }
  } else if (list.tab === "nfce") {
    // Com o bloco das notas emitidas à vista, cada bloco traz a sua contagem no título.
    if (list.issued && issuedBlockShown(list.issued, search)) return null;
    noun = ["cupom", "cupons"];
    if (list.data.state === "ready") { total = list.data.total; amountCents = search ? list.data.amountCents : null; }
  } else if (list.tab === "arquivo") {
    noun = ["documento", "documentos"];
    if (list.result.state === "ready") { total = list.result.total; amountCents = list.result.totals?.amountCents ?? null; }
  } else if (list.available) {
    total = list.total;
    amountCents = search || filter !== "todas" ? list.amountCents : null;
  }
  // Lista vazia sem chip escolhido: o estado vazio já diz tudo, e a faixa só repetiria "0 notas".
  if (total === null || (total === 0 && filter === "todas")) return null;
  const chips = list.tab === "nfe" || list.tab === "cte" ? list : null;
  return <Toolbar inset actions={chips ? <FilterChips active={filter} counts={chips.filterCounts} href={target => link({ situacao: target })} /> : undefined}>
    <span className={styles.listSummary}>
      <strong>{plural(total, noun[0], noun[1])}</strong> {periodPhrase(period)}
      {search ? <> para “{search}”</> : null}
      {amountCents !== null ? <> · <strong>{money(amountCents)}</strong></> : null}
    </span>
  </Toolbar>;
}
