/**
 * Cliente da nota na confirmação de emissão (as duas notas): escolher um cliente já cadastrado (os da reserva
 * aparecem primeiro, ou busca pelo nome/CPF) preenche "Quem recebe a nota". Depois da nota emitida, ela fica
 * vinculada a esse cliente; sem escolha, ao cliente com o CPF/CNPJ de quem recebeu a nota (achado ou criado).
 * Sem React e sem fetch direto: a rede entra pelo transport, para a regra ser testada.
 */
import { clientDocumentLabel, type ClientContact, type ClientListItem, type ClientNoteKind } from "@/gestao/lib/clients/clients";
import { formatPhone } from "@/gestao/lib/integrations/fiscal/contact";
import type { ReservationNotesPanelData } from "@/gestao/components/reservations/reservation-notes-model";
import type { ClientSearchValue, ClientsCall, SavedClient } from "@/gestao/components/clients/clients-client";
import { NAME_MAX, maskTaxId, taxIdDigits, type IdentityCheck, type IdentityNoteKind, type NoteIdentity } from "./note-recipient";

export type ClientsTransport = {
  search: (input: { search?: string; reference?: string | null }, signal?: AbortSignal) => Promise<ClientsCall<ClientSearchValue>>;
  /** Os dados inteiros do cliente escolhido (a lista só traz o documento em parte). */
  pick: (id: string) => Promise<ClientsCall<ClientContact>>;
  save: (input: { name: string; document: string; phone?: string; email?: string }) => Promise<ClientsCall<SavedClient>>;
  link: (input: { reference: string; kind: ClientNoteKind; documentId: string; clientId: string | null }) => Promise<ClientsCall<{ linked: boolean }>>;
};

/** O cliente escolhido (ou cadastrado) na confirmação: o que basta para saber se os campos ainda são dele. */
export type PickedClient = { id: string; name: string; /** Só os números (CPF ou CNPJ); "" = cliente sem CPF/CNPJ. */ document: string };

/** Os campos "Quem recebe a nota" com os dados do cliente. Nome cortado no tamanho da nota (60 na de consumo). */
export function identityFromClient(kind: IdentityNoteKind, client: Pick<ClientContact, "name" | "cpf" | "cnpj" | "phone" | "email">): NoteIdentity {
  const name = client.name.replace(/\s+/g, " ").trim();
  const fitted = name.slice(0, NAME_MAX[kind]).trim();
  const identity: NoteIdentity = { document: maskTaxId(client.cpf ?? client.cnpj ?? ""), name: fitted, email: client.email ?? "" };
  if (client.phone) identity.phone = formatPhone(client.phone);
  if (fitted.length < name.length) identity.nameCut = true;
  return identity;
}
export const pickedFromClient = (client: Pick<ClientContact, "id" | "name" | "cpf" | "cnpj">): PickedClient =>
  ({ id: client.id, name: client.name, document: client.cpf ?? client.cnpj ?? "" });

/**
 * O cliente escolhido ainda vale? Só enquanto o CPF/CNPJ do campo for o dele: trocar o número é outra pessoa (a nota
 * passa a ser vinculada a quem tiver o número novo). Nome, telefone e e-mail podem ser ajustados para a nota.
 */
export function activePickedClient(identity: NoteIdentity, picked: PickedClient | null): PickedClient | null {
  if (!picked) return null;
  return taxIdDigits(identity.document) === picked.document ? picked : null;
}

/** O documento do cliente escolhido, só em parte: "CPF ***.982.247-**". */
export const pickedDocumentLabel = (picked: PickedClient) =>
  clientDocumentLabel({ cpf: picked.document.length === 11 ? picked.document : null, cnpj: picked.document.length === 14 ? picked.document : null, passport: null });

/** Linha da lista de clientes: "Nome · CPF ***.982.247-**". */
export const clientOptionLabel = (client: Pick<ClientListItem, "name" | "documentLabel">) => `${client.name} · ${client.documentLabel}`;

/**
 * Id da nota que acabou de sair, pela releitura da reserva: a de hospedagem (emitida) ou a da conta de consumo
 * (emitida). null = a releitura não mostra nota emitida (aí nada é vinculado).
 */
export function issuedNoteDocumentId(kind: ClientNoteKind, data: ReservationNotesPanelData | null | undefined, accountId: string | null): string | null {
  if (!data) return null;
  if (kind === "lodging") return data.lodging.status === "issued" ? data.lodging.invoiceId : null;
  const account = data.consumption.accounts.find(entry => entry.accountId === accountId);
  return account?.document?.status === "issued" && account.document.environment === "production" ? account.document.id : null;
}

/**
 * O pedido de vínculo depois da nota emitida; null quando não há o que vincular (nota sem CPF/CNPJ, sem id). Quem
 * recebeu a nota o servidor lê da própria nota; daqui só vai o cliente escolhido, se o CPF/CNPJ do campo for o dele.
 */
export function noteLinkRequest(input: { reference: string; kind: ClientNoteKind; documentId: string | null; picked: PickedClient | null; check: IdentityCheck | null }) {
  const check = input.check;
  if (!input.documentId || !check?.ok || !check.document) return null;
  return { reference: input.reference, kind: input.kind, documentId: input.documentId,
    clientId: input.picked && input.picked.document === check.document ? input.picked.id : null };
}
