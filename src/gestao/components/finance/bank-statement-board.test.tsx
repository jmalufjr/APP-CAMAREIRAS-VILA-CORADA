import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { BankEntry, BankSummary, ReceiptCandidate } from "@/gestao/lib/finance/bank-statements.server";
import { creditProgress, entryPickState, receiptPickState, selectionPlan } from "./bank-reconciliation-view";
import { ClassifyDialog, RefundDialog, SelectionBar } from "./bank-statement-actions";
import { PairSummary, cablePath, receiptOption } from "./bank-pair-link";
import { BankStatementBoard } from "./bank-statement-board";
import { BankEntryRow, ListStatus, ReceiptRow, ScrollList } from "./bank-statement-lists";
import { Meter, StatusTabs } from "./bank-statement-progress";

const noop = () => {};
const entry = (over: Partial<BankEntry> = {}): BankEntry => ({
  id: "e1", postedOn: "2026-08-10", amountCents: 15_000, description: "Pix - Recebido · 10/08 12345678901 MARIA DA SILVA",
  documentNumber: null, bankType: null, matchedAt: null, situation: "open", payerName: "MARIA DA SILVA",
  categoryCode: null, categoryLabel: null, categoryNote: null, reservationReference: null, differenceCents: 0, groupSize: 0, receipts: [], refunds: [], refundOf: null, ...over });
const candidate = (over: Partial<ReceiptCandidate> = {}): ReceiptCandidate => ({
  id: "r1", code: "REC-0001", date: "2026-08-09", amountCents: 15_000, description: "Sinal", status: "unmatched", method: "pix",
  matched: false, bankState: "without", reservations: [{ reference: "AB12C", externalId: "x", guestName: "Maria da Silva", listingName: "Suíte 3", cents: 15_000 }],
  reservationCount: 1, guestName: "Maria da Silva", batch: null, amountDeltaCents: 0, dayDistance: 1, suggestion: true, ...over });
const line = (count: number, cents: number) => ({ count, cents });
const summary: BankSummary = {
  credits: { open: line(5, 50_000), matched: line(12, 300_000), classified: line(3, 50_000), total: line(20, 400_000) },
  debits: { open: line(3, -30_000), classified: line(1, -10_000), total: line(4, -40_000) },
  receiptsWithoutBank: line(7, 90_000), cashReceipts: line(2, 20_000), months: ["2026-08"] };

describe("linhas da conciliação", () => {
  it("crédito em aberto: pagador em destaque, descrição menor e caixa de marcar", () => {
    const html = renderToStaticMarkup(<ul><BankEntryRow entry={entry()} pick={entryPickState("credit", entry(), [], 0)} selectable readOnly={false} busy={false}
      onToggle={noop} onUndo={noop} onReclassify={noop} onUnclassify={noop}/></ul>);
    expect(html).toContain("MARIA DA SILVA</strong>");
    expect(html).toContain("Pendente");
    expect(html).toContain("+R$ 150,00");
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain("Desfazer");
  });
  it("crédito conciliado: entradas ligadas, diferença aceita e Desfazer, sem caixa de marcar", () => {
    const matched = entry({ situation: "matched", matchedAt: "2026-08-11T10:00:00Z", differenceCents: -500, groupSize: 2,
      receipts: [{ id: "r1", code: "REC-0001", amountCents: 15_500 }] });
    const html = renderToStaticMarkup(<ul><BankEntryRow entry={matched} pick={entryPickState("credit", matched, [], 0)} selectable readOnly={false} busy={false}
      onToggle={noop} onUndo={noop} onReclassify={noop} onUnclassify={noop}/></ul>);
    expect(html).toContain("REC-0001");
    expect(html).toContain("receiptId=r1");
    expect(html).toContain("diferença aceita de −R$ 5,00");
    expect(html).toContain("junto com outra entrada do banco");
    expect(html).toContain("Desfazer");
    expect(html).not.toContain('type="checkbox"');
  });
  it("classificada: categoria, Mudar e Tirar classificação; somente leitura não tem ação", () => {
    const classified = entry({ situation: "classified", categoryCode: "rendimento", categoryLabel: "Rendimento", categoryNote: "CDB", payerName: null });
    const render = (readOnly: boolean) => renderToStaticMarkup(<ul><BankEntryRow entry={classified} pick={entryPickState("credit", classified, [], 0)}
      selectable={!readOnly} readOnly={readOnly} busy={false} onToggle={noop} onUndo={noop} onReclassify={noop} onUnclassify={noop}/></ul>);
    expect(render(false)).toContain("Rendimento");
    expect(render(false)).toContain("Tirar classificação");
    expect(render(false)).toContain("CDB");
    expect(render(true)).not.toContain("<button");
    expect(render(true)).not.toContain('type="checkbox"');
  });
  it("a conciliar com categoria: mostra as duas etiquetas, a observação e pode ser marcada", () => {
    const pending = entry({ situation: "open", categoryCode: "consumo_hospede", categoryLabel: "Consumo de hóspede", categoryNote: "Pago na saída", reservationReference: "AB12C" });
    const html = renderToStaticMarkup(<ul><BankEntryRow entry={pending} pick={entryPickState("credit", pending, [], 0)}
      selectable readOnly={false} busy={false} onToggle={noop} onUndo={noop} onReclassify={noop} onUnclassify={noop}/></ul>);
    for (const text of ["Pendente", "Consumo de hóspede", "Reserva AB12C", "Pago na saída", 'type="checkbox"', "Mudar"]) expect(html).toContain(text);
  });
  it("entrada do sistema: código, forma, hóspede, reserva e Sugestão; travada explica o motivo", () => {
    const html = renderToStaticMarkup(<ul><ReceiptRow candidate={candidate()} pick={receiptPickState(candidate(), 1, [])} readOnly={false} busy={false} onToggle={noop}/></ul>);
    for (const text of ["REC-0001", "Sugestão", "Pix", "Maria da Silva", "Reserva AB12C", "Mesmo valor · 1 dia de distância"]) expect(html).toContain(text);
    const blocked = renderToStaticMarkup(<ul><ReceiptRow candidate={candidate({ id: "r2" })} pick={receiptPickState(candidate({ id: "r2" }), 2, [candidate()])}
      readOnly={false} busy={false} describedBy="system-rule" onToggle={noop}/></ul>);
    expect(blocked).toContain("disabled");
    expect(blocked).toContain('aria-describedby="system-rule"');
    expect(blocked).toContain("só uma entrada do sistema");
  });
  it("toda transação abre em outra aba, com a reserva junto", () => {
    const bank = renderToStaticMarkup(<ul><BankEntryRow entry={entry({ id: "e9", reservationReference: "AB12C" })} pick={entryPickState("credit", entry({ id: "e9" }), [], 0)}
      selectable readOnly busy={false} onToggle={noop} onUndo={noop} onReclassify={noop} onUnclassify={noop}/></ul>);
    for (const text of ["/reservas/AB12C", 'target="_blank"']) expect(bank).toContain(text);
    // Movimento do banco sem par não existe em Transações; o conciliado abre a entrada do sistema.
    expect(bank).not.toContain("/financeiro/transacoes");
    const matched = renderToStaticMarkup(<ul><BankEntryRow entry={entry({ id: "e7", situation: "matched", receipts: [{ id: "r7", code: "REC-7", amountCents: 100 }] })} pick={entryPickState("credit", entry({ id: "e7" }), [], 0)}
      selectable readOnly busy={false} onToggle={noop} onUndo={noop} onReclassify={noop} onUnclassify={noop}/></ul>);
    for (const text of ["receiptId=r7", "Abrir transação"]) expect(matched).toContain(text);
    const free = renderToStaticMarkup(<ul><BankEntryRow entry={entry({ id: "e8", reservationReference: "AB12C, AB13D/Suite 3" })} pick={entryPickState("credit", entry({ id: "e8" }), [], 0)}
      selectable readOnly busy={false} onToggle={noop} onUndo={noop} onReclassify={noop} onUnclassify={noop}/></ul>);
    expect([...free.matchAll(/reservas\/([^"]+)"/g)].map(match => match[1])).toEqual(["AB12C", "AB13D"]);
    const system = renderToStaticMarkup(<ul><ReceiptRow candidate={candidate({ id: "r9" })} pick={receiptPickState(candidate({ id: "r9" }), 0, [])} readOnly={false} busy={false} onToggle={noop}/></ul>);
    for (const text of ["receiptId=r9", "Abrir transação", "/reservas/AB12C", 'target="_blank"']) expect(system).toContain(text);
    // O link fica fora do rótulo da caixa: abrir não marca a linha.
    expect(system.slice(0, system.indexOf("</label>"))).not.toContain("<a ");
  });
  it("estados da lista e rolagem", () => {
    expect(renderToStaticMarkup(<ListStatus loading failed={false} empty loadingText="Carregando o extrato…" emptyContent="vazio" onRetry={noop}/>)).toContain('role="status"');
    expect(renderToStaticMarkup(<ListStatus loading={false} failed empty loadingText="x" emptyContent="vazio" onRetry={noop}/>)).toContain("Tentar de novo");
    expect(renderToStaticMarkup(<ListStatus loading={false} failed={false} empty loadingText="x" emptyContent="vazio" onRetry={noop}/>)).toContain("vazio");
    expect(renderToStaticMarkup(<ListStatus loading failed={false} empty={false} loadingText="x" emptyContent="vazio" onRetry={noop}/>)).toBe("");
    const list = (over: object) => renderToStaticMarkup(<ScrollList label="Entradas do banco" shown={50} count={120} noun={{ one: "entrada", many: "entradas" }}
      hasMore loadingMore={false} moreFailed={false} onMore={noop} {...over}><ul/></ScrollList>);
    expect(list({})).toContain("50 de 120 entradas · role para ver mais");
    expect(list({})).toContain("Carregando mais");
    expect(list({ moreFailed: true })).toContain("Tentar de novo");
    const whole = list({ shown: 120, hasMore: false });
    expect(whole).toContain("120 entradas");
    expect(whole).not.toMatch(/role para ver mais|Carregando mais/);
  });
});

describe("barra de seleção", () => {
  const bar = (entries: BankEntry[], receipts: ReceiptCandidate[], direction: "credit" | "debit" = "credit") =>
    renderToStaticMarkup(<SelectionBar direction={direction} plan={selectionPlan(direction, entries, receipts)} entries={entries} receipts={receipts} busy={false}
      onMatch={noop} onClassify={noop} onClear={noop} onDropEntry={noop} onDropReceipt={noop}/>);
  it("valores fecham: Conciliar", () => {
    const html = bar([entry()], [candidate()]);
    expect(html).toContain(">Conciliar</button>");
    expect(html).toContain("Limpar seleção");
    expect(html).not.toContain("Classificar");
  });
  it("diferença dentro do limite: botão diz o valor", () => {
    expect(bar([entry({ amountCents: 14_500 })], [candidate()])).toContain("Conciliar com diferença de R$ 5,00");
  });
  it("fora do limite: sem botão de conciliar, com explicação", () => {
    const html = bar([entry({ amountCents: 20_000 })], [candidate({ amountCents: 31_000 })]);
    expect(html).not.toContain(">Conciliar");
    expect(html).toContain("O máximo aceito aqui é R$ 100,00");
  });
  it("só banco: Classificar; saídas: Classificar em lote", () => {
    expect(bar([entry()], [])).toContain("Classificar 1 entrada do banco");
    expect(bar([entry()], [])).not.toContain("crédito");
    expect(bar([entry({ id: "a", amountCents: -100 }), entry({ id: "b", amountCents: -200 })], [], "debit")).toContain("Classificar 2 saídas");
  });
});

describe("par automático na barra", () => {
  const bar = (over: object) => renderToStaticMarkup(<SelectionBar direction="credit" plan={selectionPlan("credit", [entry()], [])} entries={[entry()]} receipts={[]} busy={false} pane="bank" onShowPane={noop}
    onMatch={noop} onClassify={noop} onClear={noop} onDropEntry={noop} onDropReceipt={noop} {...over}/>);
  it("procurando: diz o que procura e ainda não oferece a busca", () => {
    const html = bar({ link: { side: "bank", outcome: null, optionIds: [] } });
    expect(html).toContain('data-state="seeking"');
    expect(html).toContain("Procurando R$ 150,00 em “No sistema”");
    expect(html).not.toContain('type="search"');
  });
  it("sem par certo: busca e possíveis ficam na própria barra, com a diferença de valor", () => {
    const html = bar({ link: { side: "bank", outcome: "none", optionIds: ["r1"] }, onChoose: noop,
      finder: { side: "system", query: "", onQuery: noop, loading: false, failed: false, options: [receiptOption(candidate({ amountCents: 15_600 })), receiptOption(candidate({ id: "r2" }))] } });
    for (const text of ["Nenhuma pendente de R$ 150,00", 'type="search"', "Maria da Silva", "+R$ 6,00", "mesmo valor"]) expect(html).toContain(text);
    expect(html).not.toContain(">Conciliar</button>");
  });
  it("par encontrado: os dois lados à vista e só falta confirmar", () => {
    const html = bar({ plan: selectionPlan("credit", [entry()], [candidate()]), receipts: [candidate()], link: { side: "bank", outcome: "paired", optionIds: ["r1"] } });
    for (const text of ['data-state="linked"', "MARIA DA SILVA", "REC-0001", "Encontramos o par", ">Conciliar</button>"]) expect(html).toContain(text);
    expect(renderToStaticMarkup(<PairSummary plan={selectionPlan("credit", [entry({ amountCents: 14_500 })], [candidate()])} link={null} entries={[entry()]} receipts={[candidate()]}/>)).toContain("−R$ 5,00");
  });
  it("cabo: linha reta na mesma altura, com curva quando as linhas estão em alturas diferentes", () => {
    expect(cablePath(0, 10, 40, 10)).toBe("M0 10H20Q20 10 20 10V10Q20 10 20 10H40");
    expect(cablePath(0, 10, 40, 110)).toBe("M0 10H17Q20 10 20 13V107Q20 110 23 110H40");
  });
});

describe("devolução descontada", () => {
  const refund = { id: "d1", postedOn: "2026-08-10", amountCents: -5_000, payerName: "MARIA DA SILVA", description: "Pix - Enviado", likely: true };
  it("barra oferece descontar e, depois, mostra o que foi devolvido", () => {
    const bar = (refunds: typeof refund[]) => renderToStaticMarkup(<SelectionBar direction="credit" plan={selectionPlan("credit", [entry({ amountCents: 20_000 })], [candidate()], refunds)}
      entries={[entry({ amountCents: 20_000 })]} receipts={[candidate()]} refunds={refunds} busy={false} onMatch={noop} onDeduct={noop} onClassify={noop} onClear={noop} onDropEntry={noop} onDropReceipt={noop}/>);
    expect(bar([])).toContain("Descontar devolução</button>");
    expect(bar([refund])).not.toContain("Descontar devolução</button>");
    expect(bar([refund])).toContain("−R$ 50,00");
    expect(bar([refund])).toContain(">Conciliar</button>");
  });
  it("janela: lista, carregando e nenhuma encontrada", () => {
    const dialog = (candidates: typeof refund[], loading = false) => renderToStaticMarkup(<RefundDialog candidates={candidates} loading={loading} failed={false} picked={candidates} onToggle={noop} onRetry={noop} onClose={noop}/>);
    expect(dialog([refund])).toContain("mesma pessoa que pagou");
    expect(dialog([], true)).toContain("Procurando as devoluções");
    expect(dialog([])).toContain("Devolução a hóspede");
  });
  it("linhas: a entrada diz o que foi descontado; a saída descontada não muda de classificação", () => {
    const row = (value: BankEntry) => renderToStaticMarkup(<ul><BankEntryRow entry={value} pick={entryPickState(value.amountCents > 0 ? "credit" : "debit", value, [], 0)} selectable readOnly={false} busy={false}
      onToggle={noop} onUndo={noop} onReclassify={noop} onUnclassify={noop}/></ul>);
    expect(row(entry({ situation: "matched", refunds: [refund] }))).toContain("já descontada a devolução de");
    const out = row(entry({ amountCents: -5_000, situation: "classified", categoryCode: "devolucao_hospede", categoryLabel: "Devolução a hóspede", refundOf: { ...refund, amountCents: 20_000 } }));
    expect(out).toContain("Descontada da entrada de R$ 200,00");
    expect(out).not.toContain("Tirar classificação");
  });
});

describe("tela estreita e diálogo de classificar", () => {
  it("a barra leva ao outro lado quando só um aparece", () => {
    const plan = selectionPlan("credit", [entry()], []);
    const at = (pane: "bank" | "system") => renderToStaticMarkup(<SelectionBar direction="credit" plan={plan} entries={[entry()]} receipts={[]} busy={false} pane={pane} onShowPane={noop}
      onMatch={noop} onClassify={noop} onClear={noop} onDropEntry={noop} onDropReceipt={noop}/>);
    expect(at("bank")).toContain("Ver entradas do sistema");
    expect(at("bank")).toContain("em “No sistema”");
    expect(at("bank")).not.toMatch(/à direita|à esquerda/);
    expect(at("system")).toContain("Voltar ao banco");
  });
  it("entrada em dinheiro aparece sem caixa de marcar", () => {
    const cash = candidate({ id: "r3", bankState: "cash", method: "cash" });
    const html = renderToStaticMarkup(<ul><ReceiptRow candidate={cash} pick={receiptPickState(cash, 1, [])} readOnly={false} busy={false} describedBy="system-rule" onToggle={noop}/></ul>);
    expect(html).not.toContain("<input");
  });
  it("categorias ainda chegando: avisa que está carregando, sem dizer que não há nenhuma", () => {
    const html = renderToStaticMarkup(<ClassifyDialog direction="debit" entries={[entry({ amountCents: -100 })]} categories={[]} categoriesFailed={false} categoriesLoading
      busy={false} error="" onSubmit={noop} onClose={noop}/>);
    expect(html).toContain("Carregando categorias");
    expect(html).not.toContain("Nenhuma categoria cadastrada");
  });
});

describe("topo e tela", () => {
  it("situação de um lado: quantidade e valor em cada botão, com o ativo marcado", () => {
    const html = renderToStaticMarkup(<StatusTabs label="Situação no banco" active="open" loading={false} onPick={noop}
      tabs={[{ value: "open", label: "Pendentes", count: 5, cents: -50_000, tone: "todo" }, { value: "all", label: "Todas", count: null, cents: null, tone: "info" }]}/>);
    for (const text of ["Pendentes", "<b>5</b>", "R$ 500,00".replace(" ", "\u00a0"), "<b>…</b>"]) expect(html.replace(/R\$ /g, "R$\u00a0")).toContain(text);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<Meter bar={creditProgress(summary.credits)} label="Entradas"/>)).toContain('aria-valuenow="75"');
  });
  it("tela inteira monta: duas colunas, abas, busca e importação recolhida", () => {
    const html = renderToStaticMarkup(<BankStatementBoard accounts={[{ id: "11111111-1111-4111-8111-111111111111", name: "Conta", bankName: "Banco", active: true, kind: "bank" }]}/>);
    for (const text of ["No banco", "No sistema", "Entradas", "Saídas", "Importar extrato", "Todos os meses", "Buscar no banco por nome ou valor", "Buscar hóspede, reserva ou valor", "Pendentes", "Conciliadas"]) expect(html).toContain(text);
    expect(html).not.toContain("Somente leitura");
  });
  it("todas as contas na lista; conta sem extrato mostra só o lado do sistema", () => {
    const bank = { id: "11111111-1111-4111-8111-111111111111", name: "Principal", bankName: "Banco", active: true, kind: "bank" as const };
    const card = { id: "22222222-2222-4222-8222-222222222222", name: "Cartão de crédito", bankName: null, active: true, kind: "card" as const };
    const main = renderToStaticMarkup(<BankStatementBoard accounts={[card, bank]}/>);
    for (const text of ["Principal", "Cartão de crédito", "Com extrato do banco", "Sem extrato", "Importar extrato"]) expect(main).toContain(text);
    const other = renderToStaticMarkup(<BankStatementBoard accounts={[bank, card]} initial={{ accountId: card.id, direction: "debit", situation: "open", month: "", search: "", systemSearch: "", pane: "bank" }}/>);
    for (const text of ["não tem extrato do banco", "No sistema"]) expect(other).toContain(text);
    for (const text of ["Importar extrato", "Saídas", 'id="bank-pane-title"']) expect(other).not.toContain(text);
  });
  it("somente leitura avisa; sem conta, orienta a cadastrar", () => {
    expect(renderToStaticMarkup(<BankStatementBoard readOnly accounts={[{ id: "11111111-1111-4111-8111-111111111111", name: "Conta", bankName: null, active: true, kind: "bank" }]}/>)).toContain("Somente leitura");
    expect(renderToStaticMarkup(<BankStatementBoard accounts={[]}/>)).toContain("Cadastre uma conta bancária");
  });
});
