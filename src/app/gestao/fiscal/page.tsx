import { redirect } from "next/navigation";
import { gestaoPath } from "@/gestao/lib/base-path";

export default function FiscalPage() {
  redirect(gestaoPath("/fiscal/emissao"));
}
