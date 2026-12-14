/**
 * Ficha do hóspede nos cards da Recepção: dois sinais por reserva.
 *
 *   Link   — "Sem link" → "Link gerado" (ninguém abriu ainda) → "Link enviado" (o endereço já foi aberto: a prévia do
 *            WhatsApp ao colar o link na conversa, ou o próprio hóspede). Vencido e desativado aparecem como tal.
 *   Ficha  — "Ficha pendente" → "Ficha recebida" → "Ficha conferida" (a equipe marcou como conferida na reserva).
 *
 * O sistema não sabe se a mensagem saiu do WhatsApp; "enviado" é a primeira abertura registrada do endereço, que
 * acontece quando o link é colado numa conversa (prévia) ou aberto pelo hóspede.
 */

export type ReceptionLinkRow = { status: string; expiresAt: string; lastOpenedAt: string | null; submissions: number };
export type ReceptionSubmissionRow = { createdAt: string; reviewedAt: string | null };

export type ReceptionLinkState = "none" | "generated" | "sent" | "expired" | "inactive";
export type ReceptionFormState = "waiting" | "pending" | "received" | "reviewed";
export type ReceptionIndicator<S extends string> = { state: S; label: string; detail: string };
export type ReceptionGuestForm = { link: ReceptionIndicator<ReceptionLinkState>; form: ReceptionIndicator<ReceptionFormState> };

const when = (value: string) => new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo",
}).format(new Date(value)).replace(",", "");

export function receptionGuestForm(link: ReceptionLinkRow | null, submissions: readonly ReceptionSubmissionRow[], now = Date.now()): ReceptionGuestForm {
  const latest = [...submissions].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;

  let linkIndicator: ReceptionIndicator<ReceptionLinkState>;
  if (!link) linkIndicator = { state: "none", label: "Sem link", detail: "O link da ficha ainda não foi gerado na reserva." };
  else if (link.status === "submitted" || link.submissions > 0 || latest)
    linkIndicator = { state: "sent", label: "Link enviado", detail: "O hóspede abriu o link e enviou a ficha." };
  else if (link.status === "inactive") linkIndicator = { state: "inactive", label: "Link desativado", detail: "O link foi desativado na reserva." };
  else if (Date.parse(link.expiresAt) <= now) linkIndicator = { state: "expired", label: "Link vencido", detail: `Venceu em ${when(link.expiresAt)}. Reative na reserva.` };
  else if (link.lastOpenedAt) linkIndicator = { state: "sent", label: "Link enviado", detail: `Aberto em ${when(link.lastOpenedAt)} (prévia da conversa ou hóspede).` };
  else linkIndicator = { state: "generated", label: "Link gerado", detail: `Ainda não foi aberto. Vale até ${when(link.expiresAt)}.` };

  let formIndicator: ReceptionIndicator<ReceptionFormState>;
  if (latest?.reviewedAt) formIndicator = { state: "reviewed", label: "Ficha conferida", detail: `Recebida em ${when(latest.createdAt)} e conferida pela equipe.` };
  else if (latest) formIndicator = { state: "received", label: "Ficha recebida", detail: `Preenchida em ${when(latest.createdAt)}. Falta conferir na reserva.` };
  else if (!link) formIndicator = { state: "waiting", label: "Ficha pendente", detail: "Gere e envie o link para o hóspede preencher." };
  else formIndicator = { state: "pending", label: "Ficha pendente", detail: "O hóspede ainda não preencheu." };

  return { link: linkIndicator, form: formIndicator };
}
