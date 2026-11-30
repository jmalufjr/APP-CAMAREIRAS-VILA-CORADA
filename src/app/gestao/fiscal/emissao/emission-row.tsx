"use client";

import type { ComponentProps } from "react";
import { NoteIssueDialog } from "@/gestao/components/fiscal/note-issue-dialog";
import { EmissionRowActionsView } from "./emission-row-actions";
import { InvoiceFormView } from "./InvoiceForm";

/**
 * Liga os botões de emitir da área fiscal à confirmação compartilhada com o painel da reserva
 * (src/gestao/components/fiscal/note-issue-dialog.tsx, com reference, kind, accountId e onDone): a linha de
 * "Emitir notas" e a nota de hospedagem de uma reserva (/fiscal/emissao?reserva=).
 * É o único arquivo da área fiscal que importa esse componente.
 */
export function EmissionRowActions(props: Omit<ComponentProps<typeof EmissionRowActionsView>, "Dialog">) {
  return <EmissionRowActionsView {...props} Dialog={NoteIssueDialog} />;
}
export function InvoiceForm(props: Omit<ComponentProps<typeof InvoiceFormView>, "Dialog">) {
  return <InvoiceFormView {...props} Dialog={NoteIssueDialog} />;
}
