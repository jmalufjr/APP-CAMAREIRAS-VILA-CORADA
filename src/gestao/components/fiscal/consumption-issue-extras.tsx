"use client";

import { useId } from "react";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";

/**
 * O que a confirmação da nota de consumo pede A MAIS quando a conta foi paga sem forma de pagamento registrada: a
 * pessoa escolhe a forma de pagamento. A forma vai gravada só na nota; a conta do aplicativo não é alterada.
 * Peça separada de propósito: a confirmação (note-issue-dialog.tsx) só a encaixa.
 */
export function PaymentChoiceField({ options, value, busy, onChange }: {
  options: readonly { method: string; label: string }[]; value: string; busy: boolean; onChange: (method: string) => void;
}) {
  const fieldId = useId();
  if (!options.length) return null;
  return <div className={styles.cpfField}>
    <label htmlFor={`${fieldId}-payment`}>Forma de pagamento</label>
    <select id={`${fieldId}-payment`} value={value} disabled={busy} onChange={event => onChange(event.target.value)}
      aria-invalid={!value} aria-describedby={`${fieldId}-payment-help`}>
      <option value="">Escolha a forma de pagamento</option>
      {options.map(option => <option key={option.method} value={option.method}>{option.label}</option>)}
    </select>
    <p id={`${fieldId}-payment-help`} className={styles.hint}>Este consumo não tem a forma de pagamento registrada. Escolha como o hóspede pagou: ela vai só na nota.</p>
  </div>;
}
