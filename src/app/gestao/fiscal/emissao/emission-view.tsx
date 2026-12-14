import type { ComponentType, ReactNode } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import type { ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  ButtonLink, Disclosure, EmptyState, Field, FilterBar, FiscalPage, Footnote, InlineNotice, Pagination, Section, Stack, StatCard, StatGrid,
} from "../_ui";
import { count, plural } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import {
  EMISSION_FILTERS, EMISSION_PERIODS, type ConsumptionSplit, type EmissionActions, type EmissionFilter, type EmissionSummary,
} from "./emission-board";
import { AllIssued, ConsumptionCell, LodgingCell } from "./emission-cells";
import styles from "./emission.module.css";

/**
 * Desenho de "Emitir notas", sem buscar nada: recebe as reservas e os números prontos e monta a página com o kit.
 * De cima para baixo: avisos, o resumo do período em três cartões (que também filtram a lista), a barra única de
 * filtros e a lista de reservas em cartões-linha. Quem busca os dados é page.tsx.
 */
export const EMISSION_LEAD = "Reservas já encerradas e as notas que faltam em cada uma. Cada botão mostra o valor e só envia depois da sua confirmação.";

export type EmissionListRow = {
  key: string;
  reference: string;
  guest: string;
  /** Período da estadia, por extenso. */
  stay: string;
  /** Frase do que falta nesta reserva. */
  status: string;
  /** Há nota a emitir ou a resolver nesta reserva. */
  pending: boolean;
  notes: ReservationNotesSummary;
  /** Consumo do aplicativo desta reserva; null = as cobranças não puderam ser lidas. */
  split: ConsumptionSplit | null;
  /** Valor previsto da próxima nota de hospedagem; null = sem dados confiáveis. */
  expectedCents: number | null;
  /** Reserva de hoje menos a nota de hospedagem emitida; null = não comparado. */
  differenceCents: number | null;
  actions: EmissionActions;
  /** Cortesia 100% (sem nota de hospedagem): marcar ou desfazer. Ausente = nenhum dos dois. */
  waiver?: { waive: boolean; unwaive: boolean };
};

/** O que a página entrega para cada cartão-linha (ver EmissionRowActionsView). */
export type EmissionRowProps = {
  reference: string; guest: string; reservationHref: string; lodging: boolean; consumption: boolean; consumptionIsTest: boolean;
  accountIds: readonly string[]; pending: boolean; stay?: string; status?: string; lodgingNote?: ReactNode; consumptionNote?: ReactNode;
  waiver?: { waive: boolean; unwaive: boolean };
};

export type EmissionViewProps = {
  /** Resumo do período inteiro, sem contar filtro nem busca. */
  summary: EmissionSummary;
  filter: EmissionFilter;
  period: { key: string; days: number | null; label: string };
  /** true quando o período veio escolhido no endereço (aí ele continua nos links). */
  periodChosen: boolean;
  /** Busca como a pessoa digitou. */
  search: string;
  /** Reservas da página atual. */
  rows: readonly EmissionListRow[];
  /** Total de reservas da lista, em todas as páginas. */
  total: number;
  page: number;
  pageCount: number;
  /** A nota de consumo emitida agora sairia em ambiente de teste. */
  testEnvironment: boolean;
  lodgingAvailable: boolean;
  consumptionAvailable: boolean;
  /** A nota de consumo está valendo de verdade (muda a explicação de como o valor previsto é calculado). */
  consumptionNoteLive: boolean;
  canWrite: boolean;
  /** O cartão-linha: a página passa o que liga a confirmação de verdade (emission-row.tsx). */
  Row: ComponentType<EmissionRowProps>;
};

export function EmissionView({
  summary, filter, period, periodChosen, search, rows, total, page, pageCount, testEnvironment, lodgingAvailable, consumptionAvailable,
  consumptionNoteLive, canWrite, Row,
}: EmissionViewProps) {
  const base = gestaoPath("/fiscal/emissao");
  const address = (params: Record<string, string>) => { const query = new URLSearchParams(params).toString(); return query ? `${base}?${query}` : base; };
  const periodParam: Record<string, string> = periodChosen ? { periodo: period.key } : {};
  const filterParam: Record<string, string> = filter !== "pendentes" ? { falta: filter } : {};
  // Os cartões do topo levam à lista já filtrada, no mesmo período, sem a busca. Cartão com zero não é link.
  const filterHref = (falta: EmissionFilter) => address({ falta, ...periodParam });
  const cardHref = (falta: EmissionFilter, value: number) => value > 0 ? filterHref(falta) : undefined;
  const filtered = !!search || filter !== "pendentes" || periodChosen;
  const complete = lodgingAvailable && consumptionAvailable;
  const periodWords = period.days === null ? "Todas as reservas conhecidas pelo sistema" : `Check-out nos ${period.label.toLowerCase()}`;

  return <FiscalPage title="Emitir notas" lead={EMISSION_LEAD} actions={<ButtonLink href={fiscalSectionHref("issued")}>Ver notas emitidas</ButtonLink>}>
    {testEnvironment || !complete || !canWrite ? <Stack>
      {testEnvironment ? <InlineNotice tone="warn" title="Nota de consumo em ambiente de teste">
        A nota de consumo está em teste. As notas de consumo emitidas agora são de teste e não têm valor fiscal: aparecem como “Teste”, nunca como emitidas. O consumo fica pendente até a nota de consumo de verdade ser ligada, e não entra na nota de hospedagem. Quem liga é quem cuida do sistema; o ambiente atual aparece em Situação.
      </InlineNotice> : null}
      {!complete ? <InlineNotice tone="warn" title="Consulta incompleta">
        {!lodgingAvailable ? "As notas de hospedagem" : "As notas de consumo"} não puderam ser consultadas agora. As notas marcadas como “Indisponível” não significam que a nota não existe.
      </InlineNotice> : null}
      {!canWrite ? <InlineNotice title="Seu acesso permite consultar">Emitir exige um administrador.</InlineNotice> : null}
    </Stack> : null}

    <StatGrid>
      <StatCard value={count(summary.lodgingMissing)} tone={summary.lodgingMissing ? "warn" : "ok"}
        label={summary.lodgingMissing === 1 ? "reserva sem nota de hospedagem" : "reservas sem nota de hospedagem"}
        hint="Hóspede já saiu e a nota ainda não foi emitida" href={cardHref("hospedagem", summary.lodgingMissing)} action="Mostrar" />
      <StatCard value={count(summary.consumptionAccountsMissing)} tone={summary.consumptionAccountsMissing ? "warn" : "ok"}
        label={summary.consumptionAccountsMissing === 1 ? "conta de consumo sem nota" : "contas de consumo sem nota"}
        hint={`Bar e frigobar já pagos${summary.testNotes ? ` · ${plural(summary.testNotes, "reserva com nota só de teste", "reservas com nota só de teste")}` : ""}`}
        href={cardHref("consumo", summary.consumptionAccountsMissing)} action="Mostrar" />
      <StatCard value={count(summary.problemNotes)} tone={summary.problemNotes ? "bad" : "ok"}
        label={summary.problemNotes === 1 ? "nota com problema" : "notas com problema"}
        hint="Não foi aceita ou ainda espera resposta" href={cardHref("problemas", summary.problemNotes)} action="Mostrar" />
    </StatGrid>

    <Section title="Reservas encerradas" padded={false}
      description={`${periodWords} · ${plural(total, "reserva nesta lista", "reservas nesta lista")}`}>
      <FilterBar action={base} label="Filtrar as reservas encerradas" clearHref={filtered ? base : undefined}>
        <Field label="Buscar" grow><input type="search" name="q" defaultValue={search} placeholder="Nome do hóspede ou código da reserva" /></Field>
        <Field label="Mostrar"><select name="falta" defaultValue={filter}>{EMISSION_FILTERS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></Field>
        <Field label="Período"><select name="periodo" defaultValue={period.key}>{EMISSION_PERIODS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}</select></Field>
      </FilterBar>
      {rows.length ? <ul className={styles.list} aria-label="Reservas encerradas">{rows.map(row =>
        <Row key={row.key} reference={row.reference} guest={row.guest} stay={row.stay} status={row.status} pending={row.pending}
          reservationHref={gestaoPath(`/reservas/${encodeURIComponent(row.reference)}#notas`)}
          lodging={row.actions.lodging} consumption={row.actions.consumption} consumptionIsTest={row.actions.consumptionIsTest}
          accountIds={row.split?.accountIds ?? []} waiver={row.waiver}
          lodgingNote={<LodgingCell notes={row.notes} expectedCents={row.expectedCents} differenceCents={row.differenceCents} />}
          consumptionNote={<ConsumptionCell notes={row.notes} split={row.split} />} />)}</ul>
        : search ? <EmptyState title="Nenhuma reserva encontrada" icon="search" action={<ButtonLink href={address({ ...filterParam, ...periodParam })}>Limpar a busca</ButtonLink>}>
          Nenhuma reserva deste filtro combina com a busca. Confira o nome ou o código, ou troque o filtro para “Todas as reservas encerradas”.
        </EmptyState>
        : filter === "todas" ? <EmptyState title="Nenhuma reserva encerrada neste período">Aumente o período para ver reservas mais antigas.</EmptyState>
        : !complete ? <EmptyState title="Nada pendente entre o que foi consultado">
          Parte das notas não pôde ser consultada agora, então pode haver pendência que não aparece aqui. Atualize a página em instantes.
        </EmptyState>
        : <AllIssued title={filter === "hospedagem" ? "Notas de hospedagem em dia" : filter === "consumo" ? "Notas de consumo em dia" : filter === "problemas" ? "Nenhuma nota com problema" : "Tudo emitido"}
          action={<><ButtonLink variant="secondary" href={filterHref("todas")}>Ver todas as reservas encerradas</ButtonLink><ButtonLink href={fiscalSectionHref("issued")}>Ver notas emitidas</ButtonLink></>}>
          {filter === "hospedagem" ? "Nenhuma reserva encerrada neste período está sem nota de hospedagem."
            : filter === "consumo" ? "Nenhuma conta de consumo deste período está sem nota."
            : filter === "problemas" ? "Nenhuma nota deste período foi recusada ou ficou sem resposta."
            : "Todas as reservas encerradas deste período estão com as notas em dia."}
        </AllIssued>}
      <Pagination page={page} pageCount={pageCount} label="Páginas das reservas"
        href={target => address({ ...(search ? { q: search } : {}), ...filterParam, ...periodParam, ...(target > 1 ? { pagina: String(target) } : {}) })} />
    </Section>

    <Disclosure summary="Como estes valores são calculados" standalone>
      O valor previsto da nota de hospedagem soma só hospedagem e extras. Todo o consumo sai em nota de consumo; a taxa de serviço fica fora dela.
      {consumptionNoteLive ? "" : " A nota de consumo de verdade ainda não está ligada: até lá o consumo fica pendente, e não entra na nota de hospedagem."}
    </Disclosure>
    <Footnote>“Pendente” considera só as notas feitas por este sistema: se alguma nota foi emitida por fora, confira antes de emitir outra.</Footnote>
  </FiscalPage>;
}
