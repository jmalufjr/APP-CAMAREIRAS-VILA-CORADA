import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { newReceivableDraft } from "../../lib/finance/receivable-form";
import { ReceivableFormFields } from "./finance-operation-fields";

describe("compact transaction fields", () => {
  it.each(["direct", "booking"] as const)("shows only the essential %s controls", channel => {
    const html = renderToStaticMarkup(createElement(ReceivableFormFields, { draft: newReceivableDraft(channel, "2026-09-23"), setDraft: () => {} }));
    expect(html).toContain("Valor da transação");
    expect(html).toContain("Data de competência");
    expect(html).toContain("Data de pagamento");
    expect(html).toContain("Meio de pagamento");
    expect(html.match(/<input/g)).toHaveLength(3);
    expect(html.match(/type="date"/g)).toHaveLength(2);
    expect(html.match(/<select/g)).toHaveLength(1);
    expect(html).not.toMatch(/Desconto|Canal|Etapa operacional|Previsão|confirmação|Histórico|Justificativa|Comissão|<details/);
    for (const label of ["Pix", "Dinheiro", "Transferência bancária", "Cartão de crédito", "Cartão de débito", "Link de pagamento", "Pagamento à OTA", "Outro"]) expect(html).toContain(label);
  });
});
