import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MapNoteDots, MapNoteLegend, MapNoteLines } from "./map-note-marks";

describe("notas fiscais no mapa de reservas", () => {
  it("desenha dois pontinhos sem texto, com a frase por extenso no title e no aria-label", () => {
    const html = renderToStaticMarkup(<MapNoteDots notes={{ lodging: "issued", consumption: "pending" }} />);
    expect((html.match(/role="img"/g) ?? [])).toHaveLength(2);
    expect(html).toContain('data-kind="lodging" data-state="issued" title="Nota de hospedagem emitida" aria-label="Nota de hospedagem emitida"');
    expect(html).toContain('data-kind="consumption" data-state="pending" title="Há consumo sem nota emitida" aria-label="Há consumo sem nota emitida"');
    expect(html.replace(/<[^>]+>/g, "")).toBe("");
  });

  it("mostra o terceiro estado quando a consulta falhou, sem confundir com 'sem nota'", () => {
    const html = renderToStaticMarkup(<MapNoteDots notes={{ lodging: "unavailable", consumption: "unavailable" }} />);
    expect((html.match(/data-state="unavailable"/g) ?? [])).toHaveLength(2);
    expect(html).toContain("Não foi possível consultar a nota de hospedagem agora");
    expect(html).not.toContain('data-state="pending"');
    expect(html).not.toContain('data-state="not_applicable"');
  });

  it("não desenha nada em bloqueio, manutenção ou resposta antiga sem o campo", () => {
    expect(renderToStaticMarkup(<MapNoteDots notes={null} />)).toBe("");
    expect(renderToStaticMarkup(<MapNoteDots notes={undefined} />)).toBe("");
    expect(renderToStaticMarkup(<MapNoteLines notes={null} />)).toBe("");
  });

  it("escreve as duas linhas por extenso no resumo da reserva", () => {
    const html = renderToStaticMarkup(<MapNoteLines notes={{ lodging: "processing", consumption: "not_applicable" }} />);
    expect(html).toContain('aria-label="Notas fiscais"');
    expect(html).toContain("<span>Nota de hospedagem enviada, aguardando resposta</span>");
    expect(html).toContain("<span>Sem consumo para emitir nota</span>");
    expect(html).toMatch(/<li data-tone="pending">/);
    expect(html).toMatch(/<li data-tone="neutral">/);
  });

  it("a legenda explica a forma de cada nota e todos os estados", () => {
    const html = renderToStaticMarkup(<MapNoteLegend />);
    expect(html).toContain('role="group"');
    for (const text of ["Hospedagem", "Consumo", "Emitida", "Pendente", "Em processamento", "Rejeitada", "Cancelada", "Não se aplica", "Indisponível"])
      expect(html).toContain(text);
    expect((html.match(/data-state=/g) ?? [])).toHaveLength(9);
  });
});
