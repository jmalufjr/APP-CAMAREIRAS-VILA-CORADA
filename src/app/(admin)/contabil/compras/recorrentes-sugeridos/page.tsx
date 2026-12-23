import { redirect } from "next/navigation";

// Os "Itens recorrentes" (lançamento automático) foram substituídos por "Contas recorrentes a pagar".
export default function Page() {
  redirect("/contabil/contas-a-pagar");
}
