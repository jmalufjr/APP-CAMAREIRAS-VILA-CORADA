import type { Metadata } from "next";
import { cookies } from "next/headers";
import { ClientsBrowser } from "@/gestao/components/clients/clients-browser";
import styles from "@/gestao/components/clients/clients.module.css";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { CLIENTS_PENDING_MESSAGE, CLIENTS_UNAVAILABLE_MESSAGE } from "@/gestao/lib/clients/clients";
import { listClients } from "@/gestao/lib/clients/clients.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Clientes · Vila Corada" };

/**
 * Cadastro de clientes: titular e acompanhantes de cada reserva (vêm da Stays ao abrir a reserva) e quem recebe as
 * notas fiscais. Banco ainda sem o 07-gestao-clientes.sql: a tela só avisa, sem erro.
 */
export default async function ClientsPage() {
  const identity = getBoundSessionIdentity((await cookies()).getAll());
  const result = await listClients({ limit: 50 });
  return <section className={styles.workspace}>
    <header className={styles.hero}>
      <div>
        <span>Hospedagem</span>
        <h1>Clientes</h1>
        <p>Titular e acompanhantes de cada reserva, e quem recebeu as notas fiscais.</p>
      </div>
    </header>
    {result.state === "ready" ? <ClientsBrowser initial={result.clients} truncated={result.truncated} readOnly={identity?.readOnly === true}/>
      : <p className={styles.notice} role="status">{result.state === "missing" ? `${CLIENTS_PENDING_MESSAGE} As reservas e as notas seguem funcionando normalmente; os clientes aparecem aqui depois da atualização.` : CLIENTS_UNAVAILABLE_MESSAGE}</p>}
  </section>;
}
