import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { MapNotes } from "@/gestao/lib/reservations/reservation-map";
import { MapNoteDots, MapNoteLegend, MapNoteLines, mapNoteMarks, tapOpensPreviewFirst } from "./map-note-marks";

/** Resposta nova da rota do mapa: o estado puro e as marcas sim/não. */
const marked = (lodging: string, consumption: string, marks: Record<string, boolean> = {}) => ({ lodging, consumption, ...marks }) as unknown as MapNotes;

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
    for (const text of ["Hospedagem", "Consumo", "Emitida", "Pendente", "Aguardando resposta", "Recusada", "Cancelada", "Não se aplica", "Indisponível",
      "Teste", "Incluído na hospedagem (nota antiga)", "Aguardando pagamento da conta", "Após o check-out", "conferir (valor diferente ou nota de teste)"])
      expect(html).toContain(text);
    // 2 formas + 11 estados + o contorno de "conferir".
    expect((html.match(/data-state=/g) ?? [])).toHaveLength(14);
  });

  it("com a nota de consumo em produção, o mapa não mostra nenhum sinal de nota de teste: nem pontinho, nem resumo, nem legenda", () => {
    // Resposta guardada de antes (ainda com as marcas de teste): o mapa as ignora.
    const stale = marked("pending", "issued", { checkoutPassed: true, hasTestNote: true, testEnvironment: true });
    const dots = renderToStaticMarkup(<MapNoteDots notes={stale} stage="finalized" testNotes={false} />);
    expect(dots).toContain('data-kind="consumption" data-state="issued" title="Nota de consumo emitida"');
    expect(dots).not.toContain("data-attention");
    const lines = renderToStaticMarkup(<MapNoteLines notes={stale} stage="finalized" testNotes={false} />);
    for (const html of [dots, lines]) expect(html).not.toMatch(/teste/i);
    expect(mapNoteMarks(stale, "finalized", false)[1]).toMatchObject({ state: "issued", label: "Consumo: Emitida", testMark: false, tone: "success" });
    // A marca de "valor diferente" não tem nada a ver com teste e continua.
    expect(mapNoteMarks(marked("issued", "issued", { lodgingDiffers: true, hasTestNote: true }), "finalized", false)[0].differs).toBe(true);
    const legend = renderToStaticMarkup(<MapNoteLegend testNotes={false} />);
    expect(legend).not.toMatch(/teste/i);
    expect(legend).toContain("Com contorno: conferir (valor diferente)");
    for (const text of ["Emitida", "Pendente", "Incluído na hospedagem (nota antiga)", "Aguardando pagamento da conta", "Após o check-out", "Indisponível"]) expect(legend).toContain(text);
    // 2 formas + 10 estados (sem "Teste") + o contorno de "conferir".
    expect((legend.match(/data-state=/g) ?? [])).toHaveLength(13);
    // Fora de produção (ou sem informar), tudo continua como era.
    expect(renderToStaticMarkup(<MapNoteDots notes={stale} stage="finalized" />)).toContain('data-kind="consumption" data-state="test"');
    expect(renderToStaticMarkup(<MapNoteLegend testNotes />)).toContain("nota de teste");
  });

  it("REPRODUZ O ACHADO 2: nota de consumo de teste nunca é desenhada como emitida", () => {
    const old = renderToStaticMarkup(<MapNoteDots notes={marked("pending", "issued", { checkoutPassed: true, testEnvironment: true })} stage="finalized" />);
    expect(old).toContain('data-kind="consumption" data-state="test"');
    expect(old).toContain("Nota de consumo de teste, sem valor fiscal");
    expect(old).not.toContain('data-kind="consumption" data-state="issued"');
    const fresh = mapNoteMarks(marked("pending", "test", { checkoutPassed: true }), "finalized");
    expect(fresh[1]).toMatchObject({ state: "test", label: "Consumo: Teste" });
    expect(fresh[1].tone).not.toBe("success");
    // Estado real com uma nota de teste ao lado: mantém o estado e ganha o contorno de "conferir".
    const both = renderToStaticMarkup(<MapNoteDots notes={marked("pending", "pending", { checkoutPassed: true, hasTestNote: true })} stage="finalized" />);
    expect(both).toContain('data-kind="consumption" data-state="pending" data-attention="true"');
    expect(both).toContain("há nota de teste, sem valor fiscal");
  });

  it("REPRODUZ O ACHADO 7: nota de hospedagem emitida com valor diferente ganha contorno e a frase por extenso", () => {
    const html = renderToStaticMarkup(<MapNoteLines notes={marked("issued", "not_applicable", { checkoutPassed: true, lodgingDiffers: true })} stage="finalized" />);
    expect(html).toContain('data-kind="lodging" data-state="issued" data-attention="true"');
    expect(html).toContain("<span>Nota de hospedagem emitida · valor diferente do valor atual da reserva</span>");
    expect(html).toMatch(/<li data-tone="pending">/);
    expect(mapNoteMarks(marked("issued", "not_applicable", { lodgingDiffers: true }))[0].label).toBe("Hospedagem: Emitida · conferir diferença");
    // A marca só vale para nota emitida.
    expect(mapNoteMarks(marked("cancelled", "not_applicable", { lodgingDiffers: true }))[0].differs).toBe(false);
  });

  it("mostra o mesmo estado da lista e da ficha: antes do check-out, reserva cancelada e os estados novos do consumo", () => {
    const state = (notes: MapNotes, stage?: string) => mapNoteMarks(notes, stage).map(line => line.label);
    // REPRODUZ O ACHADO 14: reserva em andamento não é pendência de nota de hospedagem.
    expect(state(marked("pending", "pending", { checkoutPassed: false }), "hosted")).toEqual(["Hospedagem: Após o check-out", "Consumo: Pendente"]);
    expect(state(marked("pending", "not_applicable", { checkoutPassed: true }), "hosted")).toEqual(["Hospedagem: Pendente", "Consumo: Não se aplica"]);
    // Resposta antiga, sem a marca do check-out: o estágio da barra decide.
    expect(state({ lodging: "pending", consumption: "not_applicable" }, "reserved")[0]).toBe("Hospedagem: Após o check-out");
    expect(state({ lodging: "pending", consumption: "not_applicable" }, "finalized")[0]).toBe("Hospedagem: Pendente");
    expect(state(marked("pending", "awaiting_payment", { checkoutPassed: true }))).toEqual(["Hospedagem: Pendente", "Consumo: Aguardando pagamento da conta"]);
    expect(state(marked("issued", "included_in_lodging"))).toEqual(["Hospedagem: Emitida", "Consumo: Incluído na hospedagem (nota antiga)"]);
    const unknown = mapNoteMarks(marked("issued", "estado_do_futuro"))[1];
    expect(unknown).toMatchObject({ label: "Consumo: A conferir", tone: "neutral" });
  });

  it("REPRODUZ O ACHADO 12: no toque, o primeiro toque na barra abre o resumo e o segundo abre a reserva", () => {
    // Primeiro toque: o resumo desta reserva ainda não estava aberto.
    expect(tapOpensPreviewFirst({ id: "r1", wasOpen: false }, "r1")).toBe(true);
    // Segundo toque na mesma barra: o resumo já estava aberto, então o clique segue para a ficha.
    expect(tapOpensPreviewFirst({ id: "r1", wasOpen: true }, "r1")).toBe(false);
    // Mouse e teclado não têm "primeiro toque": o clique abre a reserva direto.
    expect(tapOpensPreviewFirst(null, "r1")).toBe(false);
    // Toque que começou em outra barra não segura o clique desta.
    expect(tapOpensPreviewFirst({ id: "r2", wasOpen: false }, "r1")).toBe(false);
  });
});
