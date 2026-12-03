"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { importClientsRequest } from "./clients-client";
import styles from "./clients.module.css";

type Period = "full" | "recent";
type Tally = { reservations: number; people: number; failed: number; linked: number; skipped: number };
type Run =
  | { state: "idle" }
  | { state: "running" | "paused" | "failed"; step: "stays" | "notas"; cursor: unknown; label: string; percent: number; message?: string }
  | { state: "done" };
const ZERO: Tally = { reservations: 0, people: 0, failed: 0, linked: 0, skipped: 0 };
const PERIODS: Record<Period, { title: string; text: string }> = {
  full: { title: "Tudo", text: "Reservas dos últimos 3 anos e as próximas chegadas, mais as notas já emitidas. Leva alguns minutos." },
  recent: { title: "Só os últimos meses", text: "Reservas dos últimos 2 meses e as próximas chegadas, mais as notas já emitidas. Bom para atualizar." },
};

/**
 * "Importar clientes": traz para o cadastro os titulares e acompanhantes das reservas da Stays e quem recebeu as notas
 * já emitidas. Pede ao servidor um lote de cada vez (as reservas de um mês, de 20 em 20; depois as notas) e mostra o
 * andamento; dá para pausar e continuar de onde parou. Repetir não duplica ninguém.
 */
export function ClientImport({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [period, setPeriod] = useState<Period>("full");
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [tally, setTally] = useState<Tally>(ZERO);
  const stop = useRef(false);
  const running = run.state === "running";

  useEffect(() => () => { stop.current = true; }, []);

  async function go(from: { step: "stays" | "notas"; cursor: unknown; label: string; percent: number }) {
    stop.current = false;
    let at = from;
    setRun({ state: "running", ...at });
    for (;;) {
      if (stop.current) { setRun({ state: "paused", ...at }); return; }
      const result = await importClientsRequest({ step: at.step, period: at.step === "stays" ? period : undefined, cursor: at.cursor });
      if (!result.ok) { setRun({ state: "failed", ...at, message: result.message }); return; }
      const batch = result.value;
      setTally(current => ({ reservations: current.reservations + (batch.reservations ?? 0), people: current.people + (batch.people ?? 0),
        failed: current.failed + (batch.failed ?? 0), linked: current.linked + (batch.linked ?? 0), skipped: current.skipped + (batch.skipped ?? 0) }));
      if (at.step === "stays") {
        const progress = batch.progress;
        const percent = progress && progress.total ? Math.min(90, Math.round((progress.step / progress.total) * 90)) : at.percent;
        at = batch.done ? { step: "notas", cursor: null, label: "Ligando as notas já emitidas aos clientes", percent: 90 }
          : { step: "stays", cursor: batch.cursor, label: progress ? `Lendo as reservas de ${progress.label} (${progress.step} de ${progress.total} meses)` : at.label, percent };
      } else {
        if (batch.done) { setRun({ state: "done" }); router.refresh(); return; }
        at = { ...at, cursor: batch.cursor, percent: Math.min(99, at.percent + 1) };
      }
      setRun(current => current.state === "running" ? { state: "running", ...at } : current);
    }
  }

  function start() {
    setTally(ZERO);
    void go({ step: "stays", cursor: null, label: "Começando pelas reservas mais antigas", percent: 0 });
  }

  if (!open && run.state === "idle") return null;
  const progress = run.state === "running" || run.state === "paused" || run.state === "failed" ? run : null;
  return <section className={`${styles.card} ${styles.import}`} aria-labelledby="clientes-importar">
    <div className={styles.cardHead}>
      <div>
        <h2 id="clientes-importar">Importar clientes</h2>
        <p>Titulares e acompanhantes das reservas da Stays e quem recebeu as notas já emitidas. Ninguém é duplicado e nada que foi corrigido à mão é trocado.</p>
      </div>
      {!running ? <button type="button" className={styles.ghost} onClick={() => { setRun({ state: "idle" }); onClose(); }}>Fechar</button> : null}
    </div>

    {run.state === "idle" ? <>
      <div className={styles.options} role="radiogroup" aria-label="O que importar">
        {(Object.keys(PERIODS) as Period[]).map(key => <label key={key} className={styles.option}>
          <input type="radio" name="clientes-periodo" value={key} checked={period === key} onChange={() => setPeriod(key)}/>
          <strong>{PERIODS[key].title}</strong>
          <span>{PERIODS[key].text}</span>
        </label>)}
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={start}>Começar importação</button>
        <span className={styles.hint}>Pode continuar usando o sistema; deixe esta página aberta até terminar.</span>
      </div>
    </> : null}

    {progress ? <div className={styles.progress}>
      <div className={styles.bar} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} aria-label="Andamento da importação">
        <span style={{ width: `${Math.max(3, progress.percent)}%` }}/>
      </div>
      <div className={styles.progressText} aria-live="polite">
        <strong>{progress.state === "paused" ? "Pausada" : progress.state === "failed" ? "Parou" : progress.label}</strong>
        <span>{progress.percent}%</span>
      </div>
      {progress.state === "failed" && progress.message ? <p className={styles.error} role="alert">{progress.message}</p> : null}
    </div> : null}

    {run.state !== "idle" ? <ul className={styles.tally} aria-label="Resultado até agora">
      <li><b>{tally.reservations}</b> reservas lidas</li>
      <li><b>{tally.people}</b> hóspedes no cadastro</li>
      <li><b>{tally.linked}</b> notas ligadas a clientes</li>
      {tally.failed ? <li><b>{tally.failed}</b> reservas que a Stays não abriu</li> : null}
    </ul> : null}

    {run.state === "done" ? <p className={styles.done} role="status">Importação concluída. A lista abaixo já mostra os clientes.</p> : null}

    {progress ? <div className={styles.actions}>
      {progress.state === "running" ? <button type="button" className={styles.secondary} onClick={() => { stop.current = true; }}>Pausar</button>
        : <button type="button" className={styles.button} onClick={() => void go({ step: progress.step, cursor: progress.cursor, label: progress.label, percent: progress.percent })}>Continuar de onde parou</button>}
    </div> : null}
  </section>;
}
