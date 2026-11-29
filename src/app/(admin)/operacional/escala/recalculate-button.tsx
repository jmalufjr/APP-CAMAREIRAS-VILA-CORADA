"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { recalculateSchedule } from "@/lib/actions/work-schedule";

// Recalcula a escala agora, preservando as edições (o mesmo que a sincronização parcial faz com ela).
export function RecalculateButton() {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <Button
      variant="outline"
      size="sm"
      className="gap-1.5"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const res = await recalculateSchedule();
          if ("error" in res && res.error) toast.error(res.error);
          else {
            toast.success("Escala recalculada (edições preservadas).");
            router.refresh();
          }
        })
      }
    >
      <RefreshCw size={14} /> Recalcular escala
    </Button>
  );
}
