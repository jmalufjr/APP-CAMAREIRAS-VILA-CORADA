import type { ReactNode } from "react";
import kit from "./fiscal-kit.module.css";
import { Icon, type IconName } from "./icon";
import own from "./produtos-situacao.module.css";
import { kitTone, type AnyTone, type KitTone } from "./tone";

/**
 * Peças que as seções Produtos e Situação acrescentam ao kit fiscal. Ficam em arquivo próprio (prefixo
 * "produtos-situacao") e não entram no index do kit: quem usa importa daqui. Sem estado e sem servidor.
 * As que precisam do navegador (abas instantâneas, janela de confirmação) estão em produtos-situacao-client.tsx.
 */

const NOTICE_ICONS: Record<KitTone, IconName> = { neutral: "info", info: "info", ok: "check", warn: "alert", bad: "alert" };

export type NoticeBlockProps = {
  tone?: AnyTone;
  title?: string;
  /** Conteúdo em bloco: parágrafos, lista, botões. (O InlineNotice do kit só aceita uma frase.) */
  children?: ReactNode;
  /** Padrão: alert em "bad", status no resto. */
  role?: "status" | "alert" | "note";
  id?: string;
};

/**
 * A mesma faixa de aviso do InlineNotice, para quando o conteúdo não cabe numa frase: uma lista de pontos, o
 * resultado de um teste linha a linha, uma decisão com botões.
 */
export function NoticeBlock({ tone = "info", title, children, role, id }: NoticeBlockProps) {
  const shown = kitTone(tone);
  return <div className={kit.notice} data-tone={shown} role={role ?? (shown === "bad" ? "alert" : "status")} id={id}>
    <span className={kit.noticeIcon}><Icon name={NOTICE_ICONS[shown]} size={18} /></span>
    <div className={kit.noticeBody}>
      {title ? <strong>{title}</strong> : null}
      {children}
    </div>
  </div>;
}

/** Lista de pontos dentro de um NoticeBlock. */
export function NoticeList({ items }: { items: readonly string[] }) {
  return <ul className={own.noticeList}>{items.map(item => <li key={item}>{item}</li>)}</ul>;
}

export type ResultLine = { label: string; text: string; tone?: AnyTone };

/** Resultado linha a linha (um serviço ou uma fonte por linha) dentro de um NoticeBlock. */
export function ResultList({ lines }: { lines: readonly ResultLine[] }) {
  return <ul className={own.resultList}>{lines.map(line => <li key={line.label} data-tone={kitTone(line.tone ?? "ok")}>
    <strong>{line.label}</strong><span>{line.text}</span>
  </li>)}</ul>;
}

export type SwitchItemProps = {
  /** O que a chave liga (ex.: "Emitir nota de consumo"). */
  title: string;
  on: boolean;
  /** Texto do estado, sempre por escrito (padrão: "Ligada" / "Desligada"). */
  onLabel?: string;
  offLabel?: string;
  /** Explicação de uma linha. */
  children?: ReactNode;
};

/**
 * Interruptor somente leitura: mostra se algo está ligado, sem deixar mexer (quem liga é o servidor). O desenho
 * do interruptor é decorativo; o estado vai sempre escrito ao lado, para não depender da cor nem da posição.
 */
export function SwitchItem({ title, on, onLabel = "Ligada", offLabel = "Desligada", children }: SwitchItemProps) {
  return <li className={own.switchItem} data-on={on ? "true" : "false"}>
    <span className={own.switchTrack} aria-hidden="true" />
    <strong className={own.switchTitle}>{title}</strong>
    <span className={own.switchState}>{on ? onLabel : offLabel}</span>
    {children ? <span className={own.switchText}>{children}</span> : null}
  </li>;
}

export function SwitchList({ label, children }: { label: string; children: ReactNode }) {
  return <ul className={own.switchList} aria-label={label}>{children}</ul>;
}

export type MeterProps = {
  /** Quanto resta (ex.: dias até o vencimento). */
  value: number;
  /** O total (ex.: dias de validade). */
  max: number;
  /** O que a barra mede, para leitor de tela (ex.: "Validade do certificado"). */
  label: string;
  /** A leitura por extenso (ex.: "214 dias restantes de 365"). */
  valueText: string;
  tone?: AnyTone;
};

/** Barra de quanto resta. Qualquer valor acima de zero aparece (pelo menos um fio), para "pouco" não parecer "nada". */
export function Meter({ value, max, label, valueText, tone = "ok" }: MeterProps) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 1;
  const safeValue = Number.isFinite(value) ? Math.min(safeMax, Math.max(0, value)) : 0;
  const percent = safeValue === 0 ? 0 : Math.max(2, Math.round((safeValue / safeMax) * 100));
  return <div className={own.meter} data-tone={kitTone(tone)} role="meter" aria-label={label}
    aria-valuemin={0} aria-valuemax={safeMax} aria-valuenow={safeValue} aria-valuetext={valueText}>
    <span style={{ width: `${percent}%` }} />
  </div>;
}
