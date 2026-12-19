import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { InvoiceFormView } from "./InvoiceForm";
import { IssueConfirmation, type IssueDialogProps } from "./emission-row-actions";
import { invoiceFailure, invoiceRequestBody } from "./invoice-request";

/** A confirmação compartilhada, trocada por uma marca: o teste só confere que é ela que abre, com a nota certa. */
function FakeDialog(props: IssueDialogProps) { return <div data-dialog={props.kind} data-reference={props.reference}>confirmação compartilhada</div>; }
const base = { reference: "SYNTHETIC", revision: 1, eligible: true, configured: true, canWrite: true, Dialog: FakeDialog };

describe("a nota de hospedagem da reserva na área fiscal usa a mesma confirmação do painel da reserva", () => {
  it("sem nota, rascunho, recusada ou cancelada: um botão 'Emitir nota', sem os campos soltos nem as duas etapas antigas", () => {
    for (const status of [null, "draft", "rejected", "cancelled"] as const) {
      const html = renderToStaticMarkup(<InvoiceFormView {...base} status={status} />);
      expect(html, String(status)).toContain(">Emitir nota<");
      for (const absent of ["<input", "Salvar preparação", "Autorizar e emitir", "Nome ou razão social", "E-mail", "não existe outra nota ativa"])
        expect(html, `${status}: ${absent}`).not.toContain(absent);
      expect(html).not.toMatch(/tomador|NFS-e|SEFIN|DPS|\bAPI\b/i);
    }
    expect(renderToStaticMarkup(<InvoiceFormView {...base} status="cancelled" />)).toContain("histórico");
    expect(renderToStaticMarkup(<InvoiceFormView {...base} status="rejected" />)).toContain("emita de novo");
  });
  it("o botão abre a confirmação compartilhada (a do painel da reserva) para a nota de hospedagem desta reserva", () => {
    // A tela monta a confirmação com a nota de hospedagem, sem conta de consumo.
    expect(renderToStaticMarkup(<IssueConfirmation Dialog={FakeDialog} reference="SYNTHETIC" target={{ kind: "lodging" }} turn={1} onDone={() => {}} />))
      .toContain('data-dialog="lodging" data-reference="SYNTHETIC"');
    const source = readFileSync(path.join(__dirname, "InvoiceForm.tsx"), "utf8");
    expect(source).toMatch(/<IssueConfirmation Dialog=\{props\.Dialog\} reference=\{props\.reference\} target=\{\{ kind: "lodging" \}\}/);
    // A página usa a versão ligada ao NoteIssueDialog, o mesmo do painel da reserva e de "Emitir notas".
    const wiring = readFileSync(path.join(__dirname, "emission-row.tsx"), "utf8");
    expect(wiring).toMatch(/export function InvoiceForm[\s\S]*<InvoiceFormView \{\.\.\.props\} Dialog=\{NoteIssueDialog\} \/>/);
    expect(readFileSync(path.join(__dirname, "page.tsx"), "utf8")).toMatch(/import \{ EmissionRowActions, InvoiceForm \} from "\.\/emission-row";/);
  });
  it("antes do check-out, com a emissão desligada ou sem acesso de administrador, o botão fica desligado e diz por quê", () => {
    const disabled = (html: string) => /<button[^>]*disabled=""[^>]*>(?:<[^>]+>)*Emitir nota<\/button>/.test(html);
    const early = renderToStaticMarkup(<InvoiceFormView {...base} status={null} eligible={false} />);
    expect(early).toContain("depois do check-out"); expect(disabled(early)).toBe(true);
    const off = renderToStaticMarkup(<InvoiceFormView {...base} status={null} configured={false} />);
    expect(off).toContain("não foi ligada no servidor"); expect(disabled(off)).toBe(true);
    const viewer = renderToStaticMarkup(<InvoiceFormView {...base} status={null} canWrite={false} />);
    expect(viewer).toContain("exigem um administrador"); expect(disabled(viewer)).toBe(true);
    expect(disabled(renderToStaticMarkup(<InvoiceFormView {...base} status={null} />))).toBe(false);
  });
});

describe("consultas ao portal ficam nesta tela", () => {
  it("nota emitida: sem consulta ao portal; o cancelamento é feito no cartão da reserva", () => {
    const html = renderToStaticMarkup(<InvoiceFormView {...base} status="issued" />);
    expect(html).not.toContain("Verificar cancelamento no portal"); expect(html).not.toContain("<button");
    expect(html).toContain("use “Cancelar nota” no cartão da hospedagem");
    expect(html).not.toContain(">Emitir nota<");
  });
  it("envio sem resposta: só a consulta do resultado, sem reenviar", () => {
    for (const status of ["unknown", "submitting"] as const) {
      const html = renderToStaticMarkup(<InvoiceFormView {...base} status={status} />);
      expect(html).toContain("Consultar resultado da emissão"); expect(html).toContain("sem reenviar");
      expect(html).not.toContain(">Emitir nota<");
    }
  });
});

describe("pedido e resposta da rota da nota de hospedagem", () => {
  const input = { invoiceId: "inv", reference: "SYNTHETIC", revision: 4, recipient: { document: "", name: "", email: "" }, authorized: true, notIssuedElsewhere: true };

  it("autorizar sempre manda o valor visto; preparar e consultar não mandam", () => {
    expect(invoiceRequestBody({ ...input, action: "authorize", amountCents: 123456 })).toMatchObject({ action: "authorize", revision: 4, expectedAmountCents: 123456, authorized: true, notIssuedElsewhere: true });
    expect(invoiceRequestBody({ ...input, action: "prepare", amountCents: 123456 })).not.toHaveProperty("expectedAmountCents");
    expect(invoiceRequestBody({ ...input, action: "check", amountCents: null })).toMatchObject({ action: "check", invoiceId: "inv" });
  });

  it("sem valor conhecido não existe pedido de autorização", () => {
    for (const amountCents of [null, 0, -5, 10.5, Number.NaN]) expect(invoiceRequestBody({ ...input, action: "authorize", amountCents }), String(amountCents)).toBeNull();
  });

  it("valor mudou no servidor: nada foi emitido, a frase traz o valor novo e pede nova confirmação", () => {
    const changed = invoiceFailure({ ok: false, code: "AMOUNT_CHANGED", message: "O valor da nota mudou para R$ 1.300,00. Confira e confirme de novo.", amountCents: 130000 });
    expect(changed).toEqual({ message: "O valor da nota mudou para R$ 1.300,00. Confira e confirme de novo.", amountChanged: true, amountCents: 130000 });
    expect(invoiceFailure({ ok: false, code: "AMOUNT_CHANGED" })).toMatchObject({ amountChanged: true, amountCents: null, message: "O valor da nota mudou. Confira o valor novo e confirme de novo." });
  });

  it("outras recusas mostram a frase do servidor (formato novo ou antigo) e nunca texto cru", () => {
    expect(invoiceFailure({ error: "Esta nota foi atualizada. Recarregue a página antes de continuar." }))
      .toEqual({ message: "Esta nota foi atualizada. Recarregue a página antes de continuar.", amountChanged: false, amountCents: null });
    expect(invoiceFailure({ ok: false, code: "INVOICE_LOCKED", message: "Esta nota já foi enviada." })).toMatchObject({ message: "Esta nota já foi enviada.", amountChanged: false });
    for (const body of [null, "erro", [], { error: 42 }, { message: "x".repeat(500) }])
      expect(invoiceFailure(body).message).toBe("Não foi possível concluir. Atualize a página e confira a situação da nota antes de tentar de novo.");
  });
});
