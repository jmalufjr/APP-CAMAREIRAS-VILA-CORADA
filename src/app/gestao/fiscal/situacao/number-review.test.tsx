import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { NumberReview, numberReviewText, type NumberReviewView } from "./number-review";

const review: NumberReviewView = { number: 1, series: 1, test: false, attempts: 3, rejections: [
  { code: "464", message: "Rejeição sintética de conteúdo", at: "2026-12-02T13:00:00Z" },
  { code: null, message: null, at: "2026-12-02T12:00:00Z" },
] };
const plain = (html: string) => html.replace(/\s+/g, " ");

describe("Situação: número de nota de consumo recusado 3 vezes", () => {
  it("diz o número, que nada é emitido até a decisão, e o que cada escolha faz", () => {
    const text = numberReviewText(review);
    expect(text.title).toBe("O número 1 da nota de consumo foi recusado 3 vezes");
    expect(text.lead).toContain("Nenhuma nota de consumo é emitida até você decidir");
    expect(text.retire).toContain("fica sem nota para sempre");
    expect(text.confirmRetire).toContain("Isso não pode ser desfeito");
    expect(numberReviewText({ ...review, test: true }).lead).toContain("(ambiente de teste)");
  });

  it("administrador vê os motivos das recusas e os dois botões; pular é o botão de perigo", () => {
    const html = plain(renderToStaticMarkup(<NumberReview review={review} canWrite />));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Rejeição sintética de conteúdo (código 464)");
    expect(html).toContain("Motivo não informado");
    expect(html).toMatch(/<button[^>]*data-variant="primary"[^>]*>Tentar de novo com o número 1<\/button>/);
    expect(html).toMatch(/<button[^>]*data-variant="danger"[^>]*>Pular o número 1<\/button>/);
    // Cada botão vem com a frase de quando usar, logo abaixo dele.
    expect(html).toMatch(/Tentar de novo com o número 1<\/button><p>Use quando o motivo da recusa já foi corrigido/);
    expect(html).toMatch(/Pular o número 1<\/button><p>Use só quando a SEFAZ recusa o próprio número/);
  });

  it("pular o número pede uma segunda confirmação, numa janela que diz que não tem volta", () => {
    const html = plain(renderToStaticMarkup(<NumberReview review={review} canWrite />));
    const dialog = /<dialog[\s\S]*<\/dialog>/.exec(html)?.[0] ?? "";
    expect(dialog).not.toMatch(/<dialog[^>]*\sopen/);
    expect(dialog).toMatch(/<h2[^>]*>Pular o número 1\?<\/h2>/);
    expect(dialog).toContain("Ele fica sem nota para sempre");
    expect(dialog).toContain("Isso não pode ser desfeito.");
    expect(dialog).toMatch(/<button[^>]*>Voltar<\/button><button[^>]*data-variant="danger"[^>]*>Pular este número<\/button>/);
    const text = numberReviewText(review);
    expect(`${text.retireQuestion} ${text.retireConsequence}`).toBe(text.confirmRetire);
  });

  it("quem só consulta vê o aviso e os motivos, sem botão de decisão", () => {
    const html = plain(renderToStaticMarkup(<NumberReview review={review} canWrite={false} />));
    expect(html).toContain("O número 1 da nota de consumo foi recusado 3 vezes");
    expect(html).not.toContain("<button");
    expect(html).toContain("A decisão exige um administrador.");
  });
});
