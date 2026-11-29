"use client";

import type { ComponentProps } from "react";
import { NoteIssueDialog } from "@/gestao/components/fiscal/note-issue-dialog";
import { EmissionRowActionsView } from "./emission-row-actions";

/**
 * Liga os botões da linha de "Emitir notas" à confirmação compartilhada com o painel da reserva
 * (src/gestao/components/fiscal/note-issue-dialog.tsx, com reference, kind, accountId e onDone).
 * É o único arquivo da área fiscal que importa esse componente.
 */
export function EmissionRowActions(props: Omit<ComponentProps<typeof EmissionRowActionsView>, "Dialog">) {
  return <EmissionRowActionsView {...props} Dialog={NoteIssueDialog} />;
}
