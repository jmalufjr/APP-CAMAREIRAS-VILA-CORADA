import { notFound, redirect } from "next/navigation";
import { gestaoEnabled } from "@/gestao/lib/flag";
import { GESTAO_HOME_PATH } from "@/gestao/lib/navigation/gestao-menu";

// A area nao tem mais pagina central: as telas sao subitens do item "Gestão" no menu do sistema
// principal. Quem chegar em /gestao (favorito antigo, redirecionamento do proxy) cai na primeira tela.
export default function GestaoEntryPage() {
  if (!gestaoEnabled()) notFound();
  redirect(GESTAO_HOME_PATH);
}
