"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FinanceDialog } from "./finance-dialog";
import { ReceivableFormFields, type ReceivableFormDraft } from "@/gestao/components/finance/finance-operation-fields";
import type { ReservationReceivable } from "@/gestao/lib/finance/reservation-receivables";

import { editReceivableDraft, receivableFormPayload } from "@/gestao/lib/finance/receivable-form";
import { gestaoPath } from "@/gestao/lib/base-path";

export function RevenueReceivableEditor({ receivable }: { receivable: ReservationReceivable }) {
  const router = useRouter(); const [open, setOpen] = useState(false); const [pending, setPending] = useState(false); const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ReceivableFormDraft>(() => editReceivableDraft(receivable));
  async function save(event: React.FormEvent) {
    event.preventDefault(); setPending(true); setError(null);
    try {
      const response = await fetch(gestaoPath(`/api/reservations/${encodeURIComponent(receivable.reservationReference)}/receivables/${receivable.id}`), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(receivableFormPayload(draft, "edit")) });
      const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error ?? "Não foi possível salvar.");
      setOpen(false); router.refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível salvar."); }
    finally { setPending(false); }
  }
  return <>
    <button className="tableAction" type="button" onClick={() => { setDraft(editReceivableDraft(receivable)); setError(null); setOpen(true); }}>Editar pagamento</button>
    {open ? <FinanceDialog compact title="Editar pagamento da reserva" busy={pending} onClose={() => setOpen(false)}>
      <form className="financeOperationForm" onSubmit={save}>
        <ReceivableFormFields autoFocus draft={draft} setDraft={setDraft}/>
        <footer className="canonicalModalFooter">
          <div aria-live="polite">{error ? <span className="error">{error}</span> : null}</div>
          <div>
            <button disabled={pending} type="button" onClick={() => setOpen(false)}>Cancelar</button>
            <button className="primary" disabled={pending} type="submit">{pending ? "Salvando…" : "Salvar alterações"}</button>
          </div>
        </footer>
      </form>
    </FinanceDialog> : null}
  </>;
}
