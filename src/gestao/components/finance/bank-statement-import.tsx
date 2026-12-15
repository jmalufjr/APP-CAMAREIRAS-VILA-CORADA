"use client";

import { useRef, useState } from "react";
import type { BankImport } from "@/gestao/lib/finance/bank-statements.server";
import { gestaoPath } from "@/gestao/lib/base-path";
import { dateTime, plural, shortDate } from "./bank-reconciliation-view";
import { useRemoteJson } from "./use-remote-json";
import styles from "./bank-statement-board.module.css";

type Preview = { total: number; newRows: number; duplicates: number; alreadyImported: boolean;
  format: "ofx" | "xlsx"; periodFrom: string; periodTo: string; verifiedAccount: boolean;
  unidentifiedRows: number; overlapsExistingPeriod: boolean };

/** Bloco recolhido "Importar extrato": analisa o arquivo, mostra a prévia e só então grava. */
export function BankStatementImport({ accountId, accountActive, readOnly, revision, open, onOpenChange, onImported }: {
  accountId: string; accountActive: boolean; readOnly: boolean; revision: number;
  open: boolean; onOpenChange: (open: boolean) => void; onImported: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const history = useRemoteJson<{ imports: BankImport[] }>(
    open && accountId ? gestaoPath(`/api/financeiro/extratos?view=imports&accountId=${encodeURIComponent(accountId)}`) : null, revision);
  const imports = history.data?.imports ?? [];
  const needsReview = !!preview && preview.unidentifiedRows > 0 && preview.overlapsExistingPeriod;

  async function send(intent: "preview" | "import") {
    if (!file || !accountId || readOnly) return;
    setBusy(true); setError("");
    try {
      const form = new FormData(); form.set("accountId", accountId); form.set("file", file); form.set("intent", intent);
      const response = await fetch(gestaoPath("/api/financeiro/extratos"), { method: "POST", body: form });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error ?? "Não foi possível analisar o extrato.");
      if (intent === "preview") { setPreview(body); setAcknowledged(false); return; }
      setFile(null); setPreview(null); setAcknowledged(false);
      if (input.current) input.current.value = "";
      onImported(body.alreadyImported ? "Este arquivo já tinha sido importado. Nenhum movimento foi repetido."
        : `${plural(body.inserted, "movimento novo", "movimentos novos")} no extrato; ${plural(body.duplicates, "repetido ignorado", "repetidos ignorados")}.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Não foi possível processar o extrato."); }
    finally { setBusy(false); }
  }

  return <details className={styles.importPanel} open={open} onToggle={event => onOpenChange(event.currentTarget.open)}>
    <summary><span><strong>Importar extrato</strong><small>Arquivo OFX ou Excel do banco. Nada é gravado antes de você conferir a prévia.</small></span></summary>
    <div className={styles.importBody}>
      {readOnly ? <p className={styles.helper}>Este acesso é somente leitura: a importação fica com quem administra o financeiro.</p>
        : <div className={styles.importControls}>
          <label>Arquivo do banco<input ref={input} type="file" accept=".ofx,.xlsx,.excel" disabled={busy}
            onChange={event => { setFile(event.target.files?.[0] ?? null); setPreview(null); setAcknowledged(false); setError(""); }}/></label>
          <button type="button" className={styles.secondary} disabled={!file || !accountId || busy || !accountActive}
            onClick={() => send("preview")}>{busy && !preview ? "Analisando…" : "Analisar arquivo"}</button>
        </div>}
      {!accountActive && accountId && !readOnly ? <p className={styles.helper}>Esta conta está inativa. Escolha uma conta ativa para importar.</p> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {preview ? <div className={styles.importPreview} role="status">
        <div><strong>{preview.alreadyImported ? "Arquivo já importado" : "Prévia da importação"}</strong>
          <span>{preview.format.toUpperCase()} · {shortDate(preview.periodFrom)} a {shortDate(preview.periodTo)} · {plural(preview.total, "movimento", "movimentos")}</span></div>
        <div className={styles.importCounts}><span><b>{preview.newRows}</b> novos</span><span><b>{preview.duplicates}</b> repetidos</span>
          <span>{preview.verifiedAccount ? "Conta confirmada pelo arquivo" : "Confira se o arquivo é desta conta"}</span></div>
        {needsReview ? <label className={styles.reviewWarning}><input type="checkbox" checked={acknowledged}
          onChange={event => setAcknowledged(event.target.checked)}/><span>Este período já apareceu em outro arquivo e {plural(preview.unidentifiedRows, "movimento não tem", "movimentos não têm")} identificador do banco. Conferi a conta e vou revisar possíveis repetições pela descrição.</span></label> : null}
        {!readOnly && !preview.alreadyImported && preview.newRows > 0 ? <button type="button" className={styles.primary}
          disabled={busy || (needsReview && !acknowledged)} onClick={() => send("import")}>{busy ? "Importando…" : `Importar ${plural(preview.newRows, "movimento novo", "movimentos novos")}`}</button> : null}
        {preview.newRows === 0 ? <p className={styles.helper}>Todos os movimentos deste arquivo já estão no extrato.</p> : null}
      </div> : null}
      {imports.length ? <div className={styles.importHistory}><h3>Últimas importações</h3>
        <ul>{imports.map(item => <li key={item.id}><span>{dateTime(item.importedAt)} · {item.format.toUpperCase()} · {shortDate(item.periodFrom)} a {shortDate(item.periodTo)}</span>
          <strong>{item.insertedRows} novos · {item.totalRows - item.insertedRows} repetidos</strong></li>)}</ul></div> : null}
      {history.failed ? <p className={styles.helper} role="status">Não foi possível consultar as últimas importações.</p> : null}
    </div>
  </details>;
}
