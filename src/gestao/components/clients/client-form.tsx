"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import { checkClientInput, type ClientRecord } from "@/gestao/lib/clients/clients";
import { formatPhone } from "@/gestao/lib/integrations/fiscal/contact";
import { formatTaxId } from "@/gestao/lib/integrations/fiscal/tax-id";
import { addReservationGuestRequest, saveClientRequest } from "./clients-client";
import styles from "./clients.module.css";

type Values = { name: string; document: string; passport: string; phone: string; email: string };
const fromClient = (client: ClientRecord | null): Values => ({
  name: client?.name ?? "", document: client?.cpf || client?.cnpj ? formatTaxId(client.cpf ?? client.cnpj) : "",
  passport: client?.passport ?? "", phone: client?.phone ? formatPhone(client.phone) : "", email: client?.email ?? "",
});

/**
 * Cadastro de um cliente: novo (client null) ou correção. Só o nome é obrigatório; CPF ou CNPJ, passaporte, telefone e
 * e-mail, quando vêm, são conferidos aqui e de novo no servidor. Novo cliente com documento que já existe: avisa e
 * leva ao cadastro de antes, sem criar outro.
 */
export function ClientForm({ client, readOnly = false, onCancel, onSaved, stacked = false, reservation }: { client: ClientRecord | null; readOnly?: boolean;
  /** Cliente novo para um lugar vazio desta reserva (reference) e o título do lugar ("Hóspede 3"). */ reservation?: { reference: string; title: string };
  /** No diálogo: botão "Cancelar". */ onCancel?: () => void; /** Depois de salvar uma correção (o diálogo fecha). */ onSaved?: () => void;
  /** Campos um embaixo do outro (coluna estreita). */ stacked?: boolean }) {
  const router = useRouter();
  const fieldId = useId();
  const [values, setValues] = useState<Values>(() => fromClient(client));
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ field?: string; message: string; existingId?: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const set = (key: keyof Values) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setValues(current => ({ ...current, [key]: event.target.value })); setDone(null);
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || readOnly) return;
    const check = checkClientInput(values);
    if (!check.ok) { setFeedback({ field: check.field, message: check.message }); return; }
    setSaving(true); setFeedback(null); setDone(null);
    if (!client && reservation) {
      const added = await addReservationGuestRequest({ reference: reservation.reference, ...values });
      setSaving(false);
      if (!added.ok) { setFeedback({ field: added.field, message: added.message }); return; }
      router.refresh();
      onSaved?.();
      return;
    }
    const result = await saveClientRequest({ id: client?.id ?? null, revision: client?.revision ?? null, ...values });
    setSaving(false);
    if (!result.ok) { setFeedback({ field: result.field, message: result.message }); return; }
    if (result.value.existing) { setFeedback({ message: "Já existe um cliente com este documento.", existingId: result.value.id }); return; }
    if (!client) { router.push(gestaoPath(`/clientes/${result.value.id}`)); return; }
    setDone("Cadastro salvo.");
    router.refresh();
    onSaved?.();
  }

  const invalid = (field: string) => feedback?.field === field;
  const input = (key: keyof Values, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => <div className={styles.field}>
    <label htmlFor={`${fieldId}-${key}`}>{label}</label>
    <input id={`${fieldId}-${key}`} autoComplete="off" disabled={saving || readOnly} value={values[key]} onChange={set(key)}
      aria-invalid={invalid(key === "document" ? "document" : key)} {...extra}/>
  </div>;

  return <form className={styles.card} onSubmit={event => void submit(event)} noValidate>
    <div className={styles.cardHead}><div>
      <h2>{client ? "Dados do cadastro" : reservation ? reservation.title : "Novo cliente"}</h2>
      <p>{client ? "Corrigir aqui vale para as próximas notas. A Stays nunca troca o que foi corrigido."
        : reservation ? "Quem é esta pessoa da reserva. Só o nome é obrigatório; com o CPF, ela entra no mesmo cadastro das outras estadias."
        : "Só o nome é obrigatório. Com o CPF/CNPJ, as notas emitidas para ele entram neste cadastro."}</p>
    </div></div>
    <div className={styles.form} data-layout={stacked ? "stack" : undefined}>
      {input("name", "Nome", { maxLength: 150, required: true })}
      {input("document", "CPF ou CNPJ (opcional)", { inputMode: "numeric", maxLength: 24, placeholder: "Só os números",
        onChange: event => { setValues(current => ({ ...current, document: formatTaxId(event.target.value) })); setDone(null); } })}
      {input("passport", "Passaporte (estrangeiro sem CPF, opcional)", { maxLength: 24 })}
      {input("phone", "Telefone (opcional)", { type: "tel", inputMode: "tel", maxLength: 24, placeholder: "Com DDD" })}
      {input("email", "E-mail (opcional)", { type: "email", maxLength: 80 })}
    </div>
    {feedback ? <p className={styles.error} role="alert">{feedback.message}{feedback.existingId
      ? <> <Link href={gestaoPath(`/clientes/${feedback.existingId}`)}>Abrir o cadastro</Link></> : null}</p> : null}
    {done ? <p className={styles.hint} role="status">{done}</p> : null}
    {readOnly ? <p className={styles.hint}>Seu acesso é somente leitura.</p> : <div className={styles.actions}>
      <button type="submit" className={styles.button} disabled={saving}>{saving ? "Salvando…" : client ? "Salvar alterações" : reservation ? "Salvar na reserva" : "Cadastrar cliente"}</button>
      {onCancel ? <button type="button" className={styles.ghost} disabled={saving} onClick={onCancel}>Cancelar</button> : null}
    </div>}
  </form>;
}
