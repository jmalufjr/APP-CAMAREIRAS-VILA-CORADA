import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { AccountingView } from "./accounting-view";

const preview = {
  available: true,
  nfce: { environment: "production" as const, authorized: 3, cancelled: 1, totalCents: 15400, serviceFeeCents: 1200 },
  nfse: { authorized: 12, cancelled: 0, totalCents: 1234500 },
};

describe("tela Contabilidade", () => {
  it("mostra o mês, a prévia e os quatro downloads", () => {
    const html = renderToStaticMarkup(<AccountingView month="2026-11" basis="emissao" preview={preview} />);
    expect(html).toContain("Novembro de 2026");
    expect(html).toContain("Taxa de serviço 10% (bar)");
    expect(html).toMatch(/R\$\s12,00/);
    for (const href of [
      "/gestao/api/fiscal/contabilidade?tipo=consumo&amp;mes=2026-11&amp;formato=xlsx",
      "/gestao/api/fiscal/contabilidade?tipo=consumo&amp;mes=2026-11&amp;formato=zip",
      "/gestao/api/fiscal/contabilidade?tipo=hospedagem&amp;mes=2026-11&amp;formato=xlsx",
      "/gestao/api/fiscal/contabilidade?tipo=hospedagem&amp;mes=2026-11&amp;formato=zip",
    ]) expect(html).toContain(`href="${href}"`);
    expect(html).not.toContain("Ambiente de teste");
  });

  it("competência vai para o download da hospedagem; teste e falha da prévia aparecem", () => {
    const html = renderToStaticMarkup(<AccountingView month="2026-10" basis="competencia"
      preview={{ available: false, nfce: { ...preview.nfce, environment: "homologation" }, nfse: null }} />);
    expect(html).toContain("tipo=hospedagem&amp;mes=2026-10&amp;formato=zip&amp;base=competencia");
    expect(html).not.toContain("tipo=consumo&amp;mes=2026-10&amp;formato=zip&amp;base=");
    expect(html).toContain("Ambiente de teste");
    expect(html).toContain("Não foi possível ler as notas agora");
    expect(html).toContain("Notas com competência em Outubro de 2026");
  });

  it("conferência do consumo: 'Nada a conferir' sem pendência; cada grupo com reserva, suíte, hóspede, valor, data e o que fazer", () => {
    const empty = { billWithoutReceipt: [], noteWithoutReceipt: [], receiptWithoutNote: [], receiptWithoutNoteSkipped: null };
    const none = renderToStaticMarkup(<AccountingView month="2026-11" basis="emissao" preview={preview}
      conference={{ available: true, days: 30, incomplete: false, conference: empty }} />);
    expect(none).toContain("Conferência do consumo");
    expect(none).toContain("Nada a conferir");
    const item = { accountId: "11111111-1111-4111-8111-111111111111", reservationReference: "QA01", suiteLabel: "Suíte 07",
      guestName: "Hóspede Sintético", amountCents: 7600, day: "2026-12-10", path: "/reservas/QA01" };
    const html = renderToStaticMarkup(<AccountingView month="2026-11" basis="emissao" preview={preview}
      conference={{ available: true, days: 30, incomplete: true, conference: { ...empty,
        billWithoutReceipt: [{ ...item, group: "bill_without_receipt", problem: "Sem o consumo lançado na reserva", action: "Lance o consumo desta conta na reserva." }],
        noteWithoutReceipt: [{ ...item, group: "note_without_receipt", noteNumber: 12, problem: "Recebido na reserva R$ 0,00 de R$ 76,00", action: "Lance o recebimento." }],
        receiptWithoutNote: null, receiptWithoutNoteSkipped: "A nota de consumo não está em produção." } }} />);
    expect(html).not.toContain("Nada a conferir");
    expect(html).toContain("Conta paga no aplicativo sem o recebimento na reserva (1)");
    expect(html).toContain("Nota de consumo emitida sem o recebimento na reserva (1)");
    expect(html).not.toContain("Recebido na reserva, ainda sem nota de consumo");
    expect(html).toContain("A nota de consumo não está em produção.");
    expect(html).toContain("Conferência parcial");
    expect(html).toContain('href="/gestao/reservas/QA01"');
    for (const text of ["Suíte 07", "Hóspede Sintético", "10/12/2026", "nota nº 12", "Lance o consumo desta conta na reserva."]) expect(html).toContain(text);
    expect(html).toMatch(/R\$\s76,00/);
    expect(html).not.toMatch(/quarto/i);
    const failed = renderToStaticMarkup(<AccountingView month="2026-11" basis="emissao" preview={preview} conference={{ available: false, days: 30 }} />);
    expect(failed).toContain("Não foi possível fazer a conferência agora");
  });
});
