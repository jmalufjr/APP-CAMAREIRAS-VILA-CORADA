"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { publishScheduleForStaff } from "@/lib/actions/work-schedule";

// Publica a escala atual para as camareiras.
export function PublishButton({ pending }: { pending: boolean }) {
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  return (
    <Button
      size="sm"
      variant={pending ? "default" : "outline"}
      className="gap-1.5"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const res = await publishScheduleForStaff();
          if ("error" in res && res.error) toast.error(res.error);
          else {
            toast.success("Escala atualizada para as camareiras.");
            router.refresh();
          }
        })
      }
    >
      <Send size={14} /> Atualizar escala para as camareiras
    </Button>
  );
}
