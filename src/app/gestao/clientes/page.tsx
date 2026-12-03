import type { Metadata } from "next";
import { cookies } from "next/headers";
import { ClientsBrowser } from "@/gestao/components/clients/clients-browser";
import styles from "@/gestao/components/clients/clients.module.css";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { CLIENTS_PENDING_MESSAGE, CLIENTS_UNAVAILABLE_MESSAGE } from "@/gestao/lib/clients/clients";
import { clientsOverview, listClients } from "@/gestao/lib/clients/clients.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Clientes · Vila Corada" };

/**
 * Cadastro de clientes: titular e acompanhantes de cada reserva (vêm da Stays ao abrir a reserva, ou pela importação)
 * e quem recebe as notas fiscais. Banco ainda sem o 07-gestao-clientes.sql: a tela só avisa, sem erro.
 */
export default async function ClientsPage() {
  const identity = getBoundSessionIdentity((await cookies()).getAll());
  const [result, overview] = await Promise.all([listClients({ limit: 50, withActivity: true }), clientsOverview()]);
  if (result.state !== "ready") return <section className={styles.workspace}>
    <header className={styles.hero}><div><span>Hospedagem</span><h1>Clientes</h1></div></header>
    <p className={styles.notice} role="status">{result.state === "missing" ? `${CLIENTS_PENDING_MESSAGE} As reservas e as notas seguem funcionando normalmente; os clientes aparecem aqui depois da atualização.` : CLIENTS_UNAVAILABLE_MESSAGE}</p>
  </section>;
  return <section className={styles.workspace}>
    <ClientsBrowser initial={result.clients} truncated={result.truncated} readOnly={identity?.readOnly === true}
      stats={overview.state === "ready" ? { clients: overview.clients, withDocument: overview.withDocument, withReservations: overview.withReservations, notes: overview.notes } : null}/>
  </section>;
}
