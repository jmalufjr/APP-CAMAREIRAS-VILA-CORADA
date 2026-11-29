import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { InvoiceForm } from "./InvoiceForm";
import { invoiceFailure, invoiceRequestBody } from "./invoice-request";

const base = { reference: "SYNTHETIC", revision: 1, recipient: { document: "", name: "", email: "" }, changed: false, eligible: true, configured: true, canWrite: true, amountCents: 123456 };

describe("invoice action clarity", () => {
  it("explains what a status check does, without offering another active issuance", () => {
    const html = renderToStaticMarkup(<InvoiceForm {...base} status="issued" />);
    expect(html).toContain("Verificar cancelamento no portal"); expect(html).toContain("não cancela nem emite notas");
    expect(html).not.toContain("Atualizar situação na SEFIN"); expect(html).not.toContain("Autorizar e emitir");
  });
  it("offers explicit new preparation after cancellation, not immediate emission", () => {
    const html = renderToStaticMarkup(<InvoiceForm {...base} status="cancelled" />);
    expect(html).toContain("Preparar nova nota"); expect(html).toContain("histórico"); expect(html).not.toContain("Autorizar e emitir");
  });
  it("asks about another active note so a cancelled predecessor does not block confirmation", () => {
    expect(renderToStaticMarkup(<InvoiceForm {...base} status="draft" />)).toContain("não existe outra nota ativa");
  });
});

describe("texto simples na preparação da nota de hospedagem", () => {
  it("fala em quem recebe a nota e em nota de hospedagem, sem siglas", () => {
    const html = renderToStaticMarkup(<InvoiceForm {...base} status="draft" />);
    expect(html).toContain("Quem recebe a nota");
    expect(html).toContain("Autorizar e emitir a nota");
    expect(html).not.toMatch(/tomador|NFS-e|SEFIN|DPS|\bAPI\b/i);
  });
});

describe("confirmação com o valor que a pessoa viu", () => {
  it("a autorização mostra o valor da nota e só fica disponível com valor conhecido", () => {
    const html = renderToStaticMarkup(<InvoiceForm {...base} status="draft" />);
    expect(html).toMatch(/valor da nota R\$\s1\.234,56/);
    expect(html).toMatch(/Conferi quem recebe a nota e o valor de R\$\s1\.234,56/);
    const unknown = renderToStaticMarkup(<InvoiceForm {...base} amountCents={null} status="draft" />);
    expect(unknown).toContain("O valor desta nota não pôde ser conferido agora");
    expect(unknown).toMatch(/<button[^>]*disabled=""[^>]*>Autorizar e emitir a nota<\/button>/);
  });

  const input = { invoiceId: "inv", reference: "SYNTHETIC", revision: 4, recipient: base.recipient, authorized: true, notIssuedElsewhere: true };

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
