import { gestaoPath } from "@/gestao/lib/base-path";
import type { NotePaymentTotals } from "@/gestao/lib/finance/note-payment-state";
import type { NfceEnvironment } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  ButtonLink, Card, DataTable, Disclosure, EmptyState, Field, FilterBar, FiscalPage, Footnote, InlineNotice, Pagination, Section, Stack,
  StatCard, StatGrid, Tabs, TextLink,
} from "../_ui";
import { count, money, monthLabel, plural, recentMonths } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import { issuedNoteColumns, IssuedNoteRowView } from "./issued-note-row";
import styles from "./issued.module.css";
import {
  ISSUED_PAYMENT_FILTERS, ISSUED_STATE_FILTERS, ISSUED_TABS, issuedQuery, issuedTab, type IssuedFilters, type IssuedNoteRow, type IssuedTab, type IssuedTotals,
} from "./issued-notes";

/**
 * Desenho de "Notas emitidas", sem buscar nada: recebe as linhas e os números prontos e monta a página com o kit.
 * De cima para baixo: avisos, os totais do período, e a lista com as abas (Todas, Hospedagem, Consumo e Notas de
 * teste), os filtros numa barra só e a tabela. Quem busca os dados é page.tsx.
 */
export type IssuedNotesViewProps = {
  filters: IssuedFilters;
  /** Período escolhido: "" = últimos 90 dias, "AAAA-MM" = um mês, "tudo" = sem limite. */
  periodKey: string;
  /** Busca como a pessoa digitou (vai de volta para o campo e para os endereços). */
  search: string;
  /** Linhas da página atual, já com hóspede e para quem a nota saiu. */
  rows: readonly IssuedNoteRow[];
  page: number;
  pageCount: number;
  /** Totais das notas de verdade do período, sem contar aba, situação nem busca. null na aba de notas de teste. */
  totals: IssuedTotals | null;
  /**
   * Pagamento das notas valendo do período (conciliado, a conciliar...). "unavailable" = a leitura falhou; null = quem olha
   * não tem acesso ao financeiro, ou é a aba de teste: aí a coluna, o filtro e o cartão não aparecem.
   */
  payments?: NotePaymentTotals | "unavailable" | null;
  /** Contador de cada aba; aba sem número não mostra contador (leitura indisponível ou não feita). */
  counts: Partial<Record<IssuedTab, number>>;
  /** false quando não existe nenhuma nota carregada (aí o vazio convida a emitir, em vez de mandar ajustar o filtro). */
  hasAnyNote: boolean;
  lodgingAvailable: boolean;
  consumptionAvailable: boolean;
  /** Quantas notas de consumo foram carregadas quando o período tem mais do que cabe; null = todas. */
  consumptionLoaded: number | null;
  /** Quantas notas de hospedagem a busca por nome alcançou, quando não alcançou todas; null = todas. */
  nameSearchLimit: number | null;
  reservationsAvailable: boolean;
  /** A nota de consumo está sendo emitida em ambiente de teste agora. */
  testEnvironment: boolean;
  canWrite: boolean;
  issuing: { enabled: boolean; environment: NfceEnvironment | null };
  /** Meses do seletor de período, do atual para trás. */
  months?: readonly string[];
};

const UNAVAILABLE = "Não foi possível consultar agora";
const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);

export function IssuedNotesView({
  filters, periodKey, search, rows, page, pageCount, totals, counts, hasAnyNote, lodgingAvailable, consumptionAvailable, consumptionLoaded,
  nameSearchLimit, reservationsAvailable, testEnvironment, canWrite, issuing, payments = null, months = recentMonths(18),
}: IssuedNotesViewProps) {
  const base = gestaoPath("/fiscal/emitidas");
  const address = (query: string) => query ? `${base}?${query}` : base;
  const tab = issuedTab(filters);
  const keep = { state: filters.state, payment: filters.payment, q: search, period: periodKey };
  const filtered = !!filters.state || !!filters.payment || !!search || !!periodKey;
  const periodTitle = periodKey === "tudo" ? "Todo o período" : periodKey ? capitalize(monthLabel(periodKey)) : "Últimos 90 dias";
  const periodWords = periodKey === "tudo" ? "de todo o período" : periodKey ? `de ${monthLabel(periodKey)}` : "dos últimos 90 dias";
  const cancelled = totals ? totals.nfse.cancelled + totals.nfce.cancelled : 0;
  const attention = totals ? totals.nfse.attention + totals.nfce.attention : 0;
  const anySource = lodgingAvailable || consumptionAvailable;
  const allSources = lodgingAvailable && consumptionAvailable && consumptionLoaded === null;
  const issuedCents = totals ? (lodgingAvailable ? totals.nfse.issuedCents : 0) + (consumptionAvailable ? totals.nfce.issuedCents : 0) : 0;
  const showPayment = payments !== null && !filters.test;
  const paid = payments && payments !== "unavailable" ? payments : null;
  // Cada número do cartão tem o mesmo nome do filtro que o mostra na lista.
  const open = paid ? ([["pending", "a conciliar"], ["partial", "em parte"], ["none", "sem recebimento"]] as const).filter(([state]) => paid[state] > 0) : [];
  const openFilter = open.length ? ISSUED_PAYMENT_FILTERS.find(item => item.state === open[0][0])!.key : "";
  const incomplete = !lodgingAvailable || !consumptionAvailable;

  return <FiscalPage title="Notas emitidas" lead="As notas de hospedagem e de consumo que a pousada emitiu por este sistema, numa lista só."
    actions={<ButtonLink variant="primary" icon="plus" href={fiscalSectionHref("issue")}>Emitir notas</ButtonLink>}>

    {filters.test || testEnvironment || incomplete || consumptionLoaded !== null || nameSearchLimit !== null || (!reservationsAvailable && lodgingAvailable) ? <Stack>
      {filters.test ? <InlineNotice tone="warn" title="Estas notas são de teste">
        Foram emitidas no ambiente de teste da SEFAZ e não têm valor fiscal. Não contam como nota emitida em nenhuma tela nem nos totais. Servem para conferir o funcionamento antes de emitir de verdade.
      </InlineNotice> : testEnvironment ? <InlineNotice tone="warn" title="A nota de consumo está em ambiente de teste">
        As notas de consumo emitidas agora são de teste e aparecem só na aba “Notas de teste”. As outras abas mostram apenas notas com valor fiscal.
      </InlineNotice> : null}
      {incomplete ? <InlineNotice tone="warn" title="Lista incompleta">
        {!lodgingAvailable && !consumptionAvailable ? "As notas não puderam ser consultadas agora."
          : !lodgingAvailable ? "As notas de hospedagem não puderam ser consultadas agora; a lista mostra só as de consumo."
          : filters.test ? "As notas de teste não puderam ser consultadas agora."
          : "As notas de consumo não puderam ser consultadas agora; a lista mostra só as de hospedagem."} Isso não significa que elas não existam. Atualize a página em instantes.
      </InlineNotice> : null}
      {consumptionLoaded !== null ? <InlineNotice tone="warn" title="Período com muitas notas">Foram carregadas as {count(consumptionLoaded)} notas de consumo mais recentes. Escolha um mês para ver as demais.</InlineNotice> : null}
      {nameSearchLimit !== null ? <InlineNotice tone="warn" title="Busca por nome em parte das notas">
        A busca por nome de quem recebeu a nota olhou as {count(nameSearchLimit)} notas de hospedagem mais recentes da seleção. Escolha um mês para procurar nas demais.
      </InlineNotice> : null}
      {!reservationsAvailable && lodgingAvailable ? <InlineNotice title="Reservas indisponíveis no momento">As notas de hospedagem aparecem sem o código da reserva até a consulta de reservas voltar.</InlineNotice> : null}
    </Stack> : null}

    {totals ? <Section title={periodTitle} surface="plain"
      description={`Notas com valor fiscal neste período${cancelled ? `, fora ${plural(cancelled, "cancelada", "canceladas")}` : ""}.`}>
      <div className={showPayment ? styles.fiveStats : undefined}><StatGrid>
        <StatCard size="compact" value={anySource ? money(issuedCents) : "—"} label="emitidos em notas"
          hint={!anySource ? UNAVAILABLE : allSources ? "Hospedagem e consumo somados" : "Valor parcial: parte das notas não pôde ser lida agora"} />
        <StatCard value={lodgingAvailable ? count(totals.nfse.issued) : "—"} href={address(issuedQuery("nfse", { period: periodKey }))} action="Ver"
          label={totals.nfse.issued === 1 ? "nota de hospedagem emitida" : "notas de hospedagem emitidas"}
          hint={lodgingAvailable ? money(totals.nfse.issuedCents) : UNAVAILABLE} />
        <StatCard value={consumptionAvailable ? `${count(totals.nfce.issued)}${consumptionLoaded === null ? "" : "+"}` : "—"}
          href={address(issuedQuery("nfce", { period: periodKey }))} action="Ver"
          label={totals.nfce.issued === 1 ? "nota de consumo emitida" : "notas de consumo emitidas"}
          hint={consumptionAvailable ? money(totals.nfce.issuedCents) : UNAVAILABLE} />
        <StatCard value={anySource ? count(attention) : "—"} tone={attention ? "warn" : "neutral"}
          label={attention === 1 ? "nota pede atenção" : "notas pedem atenção"}
          hint={!anySource ? UNAVAILABLE : attention ? "Não foi aceita ou ainda espera resposta" : "Nenhuma recusada nem sem resposta"} />
        {showPayment ? <StatCard value={paid ? `${count(paid.reconciled)} de ${count(paid.total)}` : "—"} size="compact"
          label={paid?.total === 1 ? "nota com o pagamento conciliado" : "notas com o pagamento conciliado"}
          hint={!paid ? UNAVAILABLE : !paid.total ? "Nenhuma nota valendo no período" : open.length ? open.map(([state, text]) => `${count(paid[state])} ${text}`).join(" · ") : "Tudo conciliado"}
          {...(openFilter ? { href: address(issuedQuery("todas", { payment: openFilter, period: periodKey })), action: `Ver ${open[0][1]}` } : {})} /> : null}
      </StatGrid></div>
    </Section> : null}

    <Card padded={false}>
      <Tabs label="Quais notas mostrar" active={tab}
        items={ISSUED_TABS.map(item => ({ key: item.key, label: item.label, href: address(issuedQuery(item.key, keep)), count: counts[item.key] }))} />
      <FilterBar action={base} label="Filtrar as notas emitidas" keep={{ ambiente: filters.test ? "teste" : undefined, tipo: filters.test ? undefined : filters.kind }}
        clearHref={filtered ? address(issuedQuery(tab)) : undefined}>
        <Field label="Buscar" grow><input type="search" name="q" defaultValue={search} placeholder="Número da nota, reserva, hóspede ou quem recebeu a nota" /></Field>
        <Field label="Situação"><select name="estado" defaultValue={filters.state}>{ISSUED_STATE_FILTERS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></Field>
        {showPayment ? <Field label="Pagamento"><select name="pagamento" defaultValue={filters.payment ?? ""}>{ISSUED_PAYMENT_FILTERS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></Field> : null}
        <Field label="Período"><select name="periodo" defaultValue={periodKey}><option value="">Últimos 90 dias</option>
          {months.map(month => <option key={month} value={month}>{capitalize(monthLabel(month))}</option>)}<option value="tudo">Todo o período</option></select></Field>
      </FilterBar>
      {rows.length ? <div className={styles.tableFit} data-payment={showPayment ? "true" : undefined}><DataTable caption={`${filters.test ? "Notas de teste" : "Notas emitidas"} ${periodWords}`} columns={issuedNoteColumns(showPayment)}>
        {rows.map(row => <IssuedNoteRowView key={row.key} row={row} canWrite={canWrite} issuing={issuing} showPayment={showPayment} />)}
      </DataTable></div>
        : hasAnyNote ? <EmptyState title={filters.test ? "Nenhuma nota de teste nesta seleção" : "Nenhuma nota nesta seleção"} icon="search"
          action={filtered ? <ButtonLink href={address(issuedQuery(tab))}>Limpar os filtros</ButtonLink> : undefined}>
          Ajuste a busca, a situação{showPayment ? ", o pagamento" : ""} ou o período para ver outras notas.
        </EmptyState>
        : filters.test ? <EmptyState title="Nenhuma nota de teste nesta seleção">
          Notas de teste só aparecem enquanto a nota de consumo estiver no ambiente de teste. Se nenhuma foi emitida, não há o que mostrar.
        </EmptyState>
        : <EmptyState title="Nenhuma nota nesta seleção" icon="file"
          action={<ButtonLink variant="secondary" href={fiscalSectionHref("issue")}>Abrir Emitir notas</ButtonLink>}>
          As notas emitidas por este sistema aparecem aqui assim que a primeira for autorizada. Para emitir, abra “Emitir notas”.
        </EmptyState>}
      <Pagination page={page} pageCount={pageCount} href={target => address(issuedQuery(tab, { ...keep, page: target }))} label="Páginas das notas emitidas" />
      {filters.test ? null : <Disclosure summary="Conferir com o portal nacional de notas de serviço">
        O portal nacional também mostra notas de serviço emitidas em nome da pousada fora deste sistema e os avisos de cancelamento. Use para conferir se alguma nota não passou por aqui.
        {" "}<TextLink href={gestaoPath("/fiscal/emitidas?origem=portal")}>Abrir a conferência com o portal</TextLink>
      </Disclosure>}
    </Card>

    <Footnote>
      Nota cancelada continua na lista para consulta e não conta nos totais de emitidas. A nota de hospedagem é cancelada no portal nacional e conferida na página da reserva; a nota de consumo é cancelada aqui, com motivo, por um administrador.{" "}
      {showPayment ? "“Pagamento” diz se o dinheiro da nota já está conciliado: na de hospedagem, as diárias e os extras da reserva (na OTA, o valor líquido do lote); na de consumo, só a conta daquela nota. Dinheiro, Conta da Érika e Outros contam como conciliados. " : ""}
      “Para quem” mostra o nome que está na própria nota; CPF e CNPJ não aparecem nesta lista.
      {canWrite ? "" : " Seu acesso permite consultar; cancelar, consultar resposta e baixar o XML da nota de hospedagem exigem um administrador."}
    </Footnote>
  </FiscalPage>;
}
