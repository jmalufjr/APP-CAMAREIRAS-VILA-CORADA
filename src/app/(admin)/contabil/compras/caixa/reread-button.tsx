"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { rereadInboxItem } from "@/lib/actions/purchase-inbox";

// Um botão para ler de novo, com a IA, uma ou várias notas que deram erro.
// Várias notas são lidas uma por vez (cada leitura leva alguns segundos).
export function RereadButton({ ids, label, size = "sm", fullReload = false }: { ids: string[]; label: string; size?: "sm" | "default"; fullReload?: boolean }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);

  async function run() {
    if (ids.length > 1 && !confirm(`Ler novamente ${ids.length} notas com a IA? Pode levar alguns minutos; não feche esta tela.`)) return;
    setRunning(true);
    setDone(0);
    let ok = 0;
    let fail = 0;
    let lastError = "";
    for (const id of ids) {
      try {
        const r = await rereadInboxItem(id);
        if (r.ai === "lida") ok++;
        else {
          fail++;
          lastError = r.error ?? "";
        }
      } catch (e) {
        fail++;
        lastError = e instanceof Error ? e.message : String(e);
      }
      setDone((d) => d + 1);
      // Se a primeira já falhou pelo mesmo motivo de acesso à IA, não adianta continuar.
      if (ok === 0 && fail === 1 && /401|api-key|ANTHROPIC_API_KEY|crédit|credit/i.test(lastError) && ids.length > 1) break;
    }
    setRunning(false);
    if (ok) toast.success(ids.length === 1 ? "Nota lida pela IA." : `${ok} nota(s) lida(s) pela IA.`);
    if (fail) toast.error(`${fail} nota(s) ainda com erro${lastError ? `: ${lastError}` : "."}`);
    // Na tela da nota, recarrega a página inteira para o formulário vir preenchido.
    if (fullReload && ok) window.location.reload();
    else router.refresh();
  }

  return (
    <Button size={size} variant="outline" disabled={running || ids.length === 0} onClick={run}>
      {running ? (ids.length > 1 ? `Lendo ${done}/${ids.length}...` : "Lendo...") : label}
    </Button>
  );
}
