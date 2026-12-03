"use client";

import { useId } from "react";
import { COMPETENCE_MAX_YEARS_BACK, competenceInEarlierMonth, competenceProblem, fiscalToday } from "@/gestao/lib/integrations/fiscal/invoice";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";

const brDate = (value: string) => value.split("-").reverse().join("/");

/** Frase do problema da competência escolhida; null = pode emitir. */
export function competenceMessage(value: string, now = new Date()): string | null {
  const problem = competenceProblem(value, now);
  if (problem === "invalid") return "Escolha a data de competência.";
  if (problem === "future") return "A competência não pode ser depois de hoje: o portal nacional recusa a nota.";
  if (problem === "too_old") return `A competência pode voltar até ${COMPETENCE_MAX_YEARS_BACK} anos.`;
  return null;
}

/**
 * Data de competência da nota de hospedagem (NFS-e, campo dCompet): o dia do serviço, que decide em que mês o ISS
 * entra. Vem com o check-out (ou com a data já salva na nota) e pode voltar no tempo; nunca depois de hoje.
 * A data de emissão não aparece aqui: é sempre a hora do envio, como o portal exige.
 */
export function CompetenceField({ value, checkOutDate, busy, onChange }: {
  value: string; checkOutDate: string | null; busy: boolean; onChange: (value: string) => void;
}) {
  const id = useId();
  const today = fiscalToday();
  const error = competenceMessage(value);
  const earlier = !error && competenceInEarlierMonth(value);
  const checkoutChoice = checkOutDate && checkOutDate !== value && !competenceProblem(checkOutDate) ? checkOutDate : null;
  return <div className={styles.field}>
    <label htmlFor={`${id}-date`}>Data de competência <small>(dia do serviço)</small></label>
    <input id={`${id}-date`} type="date" required max={today} disabled={busy} value={value}
      onChange={event => onChange(event.target.value)}
      aria-invalid={error !== null} aria-describedby={`${id}-help`}/>
    <p id={`${id}-help`} className={error ? styles.inlineError : earlier ? styles.inlineWarn : styles.hint} role={error ? "alert" : earlier ? "status" : undefined}>
      {error ?? (earlier
        ? `Competência num mês anterior: o ISS desta nota entra em ${brDate(value).slice(3)}. Confira com a contabilidade se esse mês já foi fechado.`
        : value === checkOutDate ? "Data do check-out. Pode escolher um dia anterior; depois de hoje, não."
          : "Pode escolher um dia anterior; depois de hoje, não.")}
    </p>
    {checkoutChoice ? <p className={styles.hint}>
      <button type="button" className={styles.linkButton} disabled={busy} onClick={() => onChange(checkoutChoice)}>
        Usar a data do check-out ({brDate(checkoutChoice)})</button>
    </p> : null}
  </div>;
}
