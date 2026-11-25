import { redirect } from "next/navigation";
import { gestaoPath } from "@/gestao/lib/base-path";

export default function LegacyReservationsPage() {
  redirect(gestaoPath("/reservas"));
}
