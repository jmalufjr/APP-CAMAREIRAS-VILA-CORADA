import { describe, expect, it } from "vitest";
import { clientListItem } from "@/gestao/lib/clients/clients";
import { activePickedClient, canRegisterClient, clientOptionLabel, identityFromClient, noteLinkRequest, pickedFromClient } from "./note-client";

// Dados sintéticos: o CPF 52998224725 é um número de exemplo (dígitos válidos, de ninguém).
const CPF = "52998224725";
const client = { id: "00000000-0000-4000-8000-000000000001", name: "Ana Teste", cpf: CPF, cnpj: null, passport: null, phone: "11987654321", email: "ana@exemplo.com" };
const okCheck = { ok: true as const, document: CPF, kind: "cpf" as const, name: "Ana Teste", email: null, phone: null, target: "Ana Teste" };

describe("cliente na confirmação da nota", () => {
  it("preenche os campos com o cliente escolhido", () => {
    const identity = identityFromClient("lodging", client);
    expect(identity).toMatchObject({ document: "529.982.247-25", name: "Ana Teste", email: "ana@exemplo.com" });
    expect(identity.phone).toBeTruthy();
    expect(identityFromClient("consumption", { ...client, name: "N".repeat(80) }).nameCut).toBe(true);
  });
  it("o escolhido só vale enquanto o CPF do campo for o dele", () => {
    const picked = pickedFromClient(client);
    expect(activePickedClient({ document: "529.982.247-25", name: "Outro nome", email: "" }, picked)).toBe(picked);
    expect(activePickedClient({ document: "111.444.777-35", name: "Ana Teste", email: "" }, picked)).toBeNull();
    expect(activePickedClient({ document: "", name: "", email: "" }, null)).toBeNull();
  });
  it("cadastrar só com nome e documento válidos; a lista mostra o documento em parte", () => {
    expect(canRegisterClient(okCheck)).toBe(true);
    expect(canRegisterClient({ ...okCheck, document: null })).toBe(false);
    expect(canRegisterClient({ ok: false, field: "document", message: "x", target: "" })).toBe(false);
    const item = clientListItem({ ...client, source: "manual", revision: 1, createdAt: "", updatedAt: "" });
    expect(clientOptionLabel(item)).not.toContain(CPF);
    // A linha da lista (o que vai para o navegador) não leva o documento nem o telefone inteiros.
    expect(JSON.stringify(item)).not.toContain(CPF);
    expect(JSON.stringify(item)).not.toContain("11987654321");
  });
  it("vínculo depois da nota: só o escolhido vai (quem recebeu a nota o servidor lê da própria nota)", () => {
    const picked = pickedFromClient(client);
    const base = { reference: "AB01C", kind: "lodging" as const, documentId: "00000000-0000-4000-8000-000000000002", check: okCheck };
    expect(noteLinkRequest({ ...base, picked })).toEqual({ reference: "AB01C", kind: "lodging", documentId: base.documentId, clientId: client.id });
    expect(noteLinkRequest({ ...base, picked: null })?.clientId).toBeNull();
    expect(noteLinkRequest({ ...base, picked: { ...picked, document: "11144477735" } })?.clientId).toBeNull();
    expect(noteLinkRequest({ ...base, picked, documentId: null })).toBeNull();
    expect(noteLinkRequest({ ...base, picked, check: { ...okCheck, document: null } })).toBeNull();
  });
});
