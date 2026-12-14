import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuestFormPage } from "../guest-form-page";
import { clientsFromStaysReservation } from "@/gestao/lib/clients/clients";
import { gestaoEnabled } from "@/gestao/lib/flag";
import { isGuestFormToken } from "@/gestao/lib/guest-form/guest-form";
import { openGuestForm } from "@/gestao/lib/guest-form/guest-form.server";
import { getStaysReservationDetail } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import styles from "../ficha.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Ficha do hóspede · Vila Corada",
  description: "Preencha seus dados para a sua estadia na Vila Corada.",
  openGraph: {
    title: "Ficha do hóspede · Vila Corada",
    description: "Preencha seus dados para a sua estadia na Vila Corada.",
    siteName: "Vila Corada",
    locale: "pt_BR",
    type: "website",
    images: [{ url: "https://ficha.vilacorada.com.br/vila-corada-logo.png", width: 1080, height: 1080, alt: "Vila Corada" }],
  },
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

const brDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : "";

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return <main className={styles.page}><section className={styles.card}>
    <p className={styles.brand}>Vila Corada</p>
    <h1 className={styles.title}>{title}</h1>
    <p className={styles.text}>{children}</p>
  </section></main>;
}

/**
 * Ficha do hóspede: página pública do link que a recepção gera na reserva. Mostra só o necessário para o hóspede
 * conferir (nome, e-mail e telefone que a reserva já tem, e as datas); nunca o CPF nem outro dado da reserva.
 */
export default async function GuestFormRoute({ params }: { params: Promise<{ token: string }> }) {
  if (!gestaoEnabled()) notFound();
  const { token } = await params;
  if (!isGuestFormToken(token)) return <Notice title="Link inválido">Confira o endereço recebido ou peça um novo link à recepção.</Notice>;
  const open = await openGuestForm(token, { touch: true });
  if (open.state === "missing" || open.state === "unavailable")
    return <Notice title="Ficha indisponível agora">Não foi possível abrir a ficha. Tente de novo em alguns minutos.</Notice>;
  if (open.state === "unknown") return <Notice title="Link inválido">Confira o endereço recebido ou peça um novo link à recepção.</Notice>;
  if (open.state === "closed") return open.reason === "submitted"
    ? <Notice title="Ficha recebida">Obrigado! Seus dados já chegaram à recepção. Se precisar corrigir algo, fale com a gente.</Notice>
    : <Notice title="Link fechado">Este link venceu ou foi desativado. Peça um novo link à recepção.</Notice>;

  const read = await getStaysReservationDetail(open.reference).catch(() => null);
  const detail = read?.state === "connected" && read.detail.externalId === open.externalId ? read.detail : null;
  const titular = detail ? clientsFromStaysReservation(detail)?.people.find(person => person.role === "titular") ?? null : null;
  return <main className={styles.page}>
    <GuestFormPage token={token}
      stay={detail ? { checkIn: brDate(detail.checkInDate), checkOut: brDate(detail.checkOutDate) } : null}
      prefill={{ name: titular?.name ?? "", email: titular?.email ?? "", phone: titular?.phone ?? "" }}
      expiresAt={open.expiresAt}/>
  </main>;
}
