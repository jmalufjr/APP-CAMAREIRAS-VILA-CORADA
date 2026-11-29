import type { ReactNode } from "react";
import { noteStateView, type FiscalNoteState } from "../fiscal-note-state";
import styles from "./fiscal-kit.module.css";
import { kitTone, type AnyTone } from "./tone";

export type StatusPillProps = {
  /**
   * Estado de uma nota (issued, pending, cancelled, test...). O nome e a cor vêm de notes-contract.ts, pelo mesmo
   * caminho dos selos da reserva (fiscal-note-state.ts): o mesmo estado tem o mesmo nome em todo o sistema.
   */
  state?: FiscalNoteState | string;
  /** Texto do selo quando não é estado de nota (ex.: "Atualizado", "Desligada"). */
  children?: ReactNode;
  /** Cor. Com "state", só troca a cor (ex.: emitida com diferença a conferir não fica verde). */
  tone?: AnyTone;
  /** Complemento do nome do estado (ex.: "conferir diferença" → "Emitida · conferir diferença"). */
  suffix?: string;
  /** Frase por extenso para leitor de tela e para quem passa o mouse (ex.: "Nota de consumo emitida"). */
  description?: string;
  /** Sem a bolinha (selo dentro de texto corrido). */
  plain?: boolean;
  /** Deixa o texto quebrar linha (selo com frase longa em coluna estreita). */
  wrap?: boolean;
};

/**
 * Selo de situação em pílula. A cor nunca é a única informação: o selo sempre traz o nome da situação por
 * escrito, e "description" acrescenta a frase completa para leitor de tela. Nota de teste nunca aparece em verde
 * e ganha contorno tracejado.
 */
export function StatusPill({ state, children, tone, suffix, description, plain, wrap }: StatusPillProps) {
  const view = state === undefined ? null : noteStateView(state);
  const isTest = state === "test";
  const shownTone = isTest ? "neutral" : kitTone(tone ?? view?.tone);
  const text = view ? (suffix ? `${view.label} · ${suffix}` : view.label) : children;
  return <span className={styles.pill} data-tone={shownTone} data-test={isTest ? "true" : undefined}
    data-plain={plain ? "true" : undefined} data-wrap={wrap ? "true" : undefined} title={description}>
    {text}{description ? <span className={styles.srOnly}>: {description}</span> : null}
  </span>;
}
