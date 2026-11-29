import type { ReactNode } from "react";
import Link from "next/link";
import { ButtonLink, Icon, Tabs, TextLink } from "../_ui";
import { monthLabel } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import styles from "./received.module.css";
import { ALL_MONTHS, RECEIVED_FILTERS, type MonthStepperView, type ReceivedFilter } from "./received-view";

/** Peças de tela próprias de "Notas recebidas", sem estado: seletor de mês, linha da SEFAZ e chips de situação. */

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function Chevron({ direction }: { direction: "left" | "right" }) {
  return <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false"><path d={direction === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} /></svg>;
}

export type MonthFieldProps = {
  view: MonthStepperView;
  /** Endereço da lista num mês ("2026-10"), em todos os meses ("todos") ou no mês atual (null). */
  href: (mes: string | null) => string;
};

/**
 * Seletor de mês com setas. As setas são links (funcionam sem JavaScript e com o botão voltar); a de avançar
 * some do teclado no mês atual, porque não há notas do futuro. Ao lado, o atalho para ver todos os meses.
 */
export function MonthField({ view, href }: MonthFieldProps) {
  const target = (month: string) => href(month === view.current ? null : month);
  return <div className={styles.monthField} role="group" aria-label="Mês das notas">
    <span aria-hidden="true">Mês</span>
    <div className={styles.monthRow}>
      <div className={styles.stepper}>
        {view.previous ? <Link className={styles.stepArrow} href={target(view.previous)}
          aria-label={view.all ? `Ver só ${monthLabel(view.previous)}` : `Mês anterior: ${monthLabel(view.previous)}`}><Chevron direction="left" /></Link>
          : <span className={styles.stepArrow} aria-disabled="true"><Chevron direction="left" /></span>}
        <strong className={styles.stepLabel}>{capitalized(view.label)}</strong>
        {view.next ? <Link className={styles.stepArrow} href={target(view.next)} aria-label={`Próximo mês: ${monthLabel(view.next)}`}><Chevron direction="right" /></Link>
          : <span className={styles.stepArrow} aria-disabled="true" title={view.all ? undefined : "Este é o mês atual"}><Chevron direction="right" /></span>}
      </div>
      {view.all ? <ButtonLink href={href(null)}>Voltar para {monthLabel(view.current)}</ButtonLink>
        : <ButtonLink href={href(ALL_MONTHS)}>Ver todos os meses</ButtonLink>}
    </div>
  </div>;
}

export type SyncLineProps = {
  /** Quando foi a última busca, por extenso; null se nunca houve. */
  latest: string | null;
  /** Botão "Atualizar agora", só para quem pode buscar. */
  action?: ReactNode;
};

/** Linha discreta com a última busca na SEFAZ e, para quem pode, o botão que busca de novo ali mesmo. */
export function SyncLine({ latest, action }: SyncLineProps) {
  return <div className={styles.syncLine}>
    <span className={styles.syncIcon}><Icon name="refresh" size={18} /></span>
    <p className={styles.syncText}>
      <strong>Última busca na SEFAZ:</strong> {latest ?? "ainda não houve nenhuma"}.{" "}
      <TextLink href={fiscalSectionHref("health")}>Ver a situação</TextLink>
    </p>
    {action}
  </div>;
}

export type FilterChipsProps = {
  active: ReceivedFilter;
  /** Quantas notas há em cada chip; null quando a contagem não está à mão (todos os meses). */
  counts: Record<ReceivedFilter, number> | null;
  href: (filter: ReceivedFilter) => string;
};

/** Chips "Todas", "Completa", "Só resumo" e "Cancelada": pílulas do kit, cada uma um endereço. */
export function FilterChips({ active, counts, href }: FilterChipsProps) {
  return <Tabs variant="pill" label="Mostrar notas por situação" active={active}
    items={RECEIVED_FILTERS.map(filter => ({ key: filter.key, label: filter.label, href: href(filter.key), count: counts?.[filter.key] }))} />;
}
