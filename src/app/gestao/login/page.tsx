import { redirect } from "next/navigation";
import { gestaoPath } from "@/gestao/lib/base-path";

// A area nao tem mais tela de login: entra quem esta logado no sistema principal como administrador.
// O proxy da area ja redireciona este endereco; esta pagina e so a segunda trava.
export default function LoginPage() {
  redirect(gestaoPath("/"));
}
