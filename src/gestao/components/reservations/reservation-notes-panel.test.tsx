import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import {
  ConsumptionAccountCard, ConsumptionNoteCard, IssueConfirmation, LodgingNoteCard, NoteBlockList, NoteCardPlaceholder, NoteItemsTable,
  ReservationNotesPanel,
} from "./reservation-notes-panel";
import {
  normalizeNoteDocument, normalizeNotePreview, normalizeReservationNotesPanel,
  type ConsumptionAccountPanel, type LodgingNotePanel, type ReservationNotesPanelData,
} from "./reservation-notes-model";

// Valores fictícios: ids sintéticos, CNPJ de exemplo com dígitos válidos.
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const DOCUMENT = "22222222-2222-4222-8222-222222222222";
const INVOICE = "33333333-3333-4333-8333-333333333333";
const plain = (html: string) => html.replace(/\s/g, " ").replace(/&nbsp;/g, " ");
const noop = async () => undefined;
const never = async () => false;

const rawPreview = (extra: Record<string, unknown> = {}) => ({ accountId: ACCOUNT, environment: "production", suiteLabel: "Suíte 03",
  items: [
    { lineNumber: 1, description: "Suco sintético", quantity: 2, unitPriceCents: 1500, totalCents: 3000, blocks: [] },
    { lineNumber: 2, description: "Petisco sintético", quantity: 1, unitPriceCents: 5450, totalCents: 5450, blocks: [] },
  ],
  productsCents: 8450, serviceFeeCents: 845, serviceFeeMode: "excluded", amountCents: 8450, paidCents: 9295,
  payment: { label: "Pix" }, paidAt: "2026-11-20T15:00:00-03:00", blocks: [], canIssue: true, ...extra });
const rawDocument = (extra: Record<string, unknown> = {}) => ({ id: DOCUMENT, environment: "production", series: 1, number: 12, accessKey: "2".repeat(44),
  status: "issued", amountCents: 8450, serviceFeeCents: 845, serviceFeeMode: "excluded", consumerIdentified: false, protocol: "123456789012345",
  issuedAt: "2026-11-20T18:00:00Z", ...extra });
const account = (extra: Partial<ConsumptionAccountPanel> = {}): ConsumptionAccountPanel =>
  ({ accountId: ACCOUNT, label: "Suíte 03", state: "pending", preview: normalizeNotePreview(rawPreview()), document: null, ...extra });
const lodging = (extra: Partial<LodgingNotePanel> = {}): LodgingNotePanel => ({ state: "pending", status: null, invoiceId: null, revision: 0, number: null,
  amountCents: 150000, scope: "lodging_only", recipient: { document: "", name: "", email: "" }, description: null, eligible: true, configured: true,
  xmlHref: null, blocks: [], ...extra });
const consumption = (accounts: ConsumptionAccountPanel[], extra: Partial<ReservationNotesPanelData["consumption"]> = {}): ReservationNotesPanelData["consumption"] =>
  ({ state: accounts[0]?.state ?? "not_applicable", environment: "production", accounts, blocks: [], ...extra });

const lodgingCard = (value: LodgingNotePanel, options: { canWrite?: boolean; checkoutPassed?: boolean; busy?: boolean } = {}) =>
  plain(renderToStaticMarkup(<LodgingNoteCard lodging={value} canWrite={options.canWrite ?? true} checkoutPassed={options.checkoutPassed ?? true}
    busy={options.busy ?? false} onIssue={noop} onCheck={noop}/>));
const accountCard = (value: ConsumptionAccountPanel, options: { canWrite?: boolean; test?: boolean; busy?: boolean } = {}) =>
  plain(renderToStaticMarkup(<ConsumptionAccountCard account={value} canWrite={options.canWrite ?? true} test={options.test ?? false}
    busy={options.busy ?? false} onIssue={never} onQuery={noop} onCancel={never}/>));
const consumptionCard = (value: ReservationNotesPanelData["consumption"], lodgingValue: Pick<LodgingNotePanel, "state" | "scope"> = lodging()) =>
  plain(renderToStaticMarkup(<ConsumptionNoteCard consumption={value} lodging={lodgingValue} canWrite busyKey={null} feedback={{}}
    onIssue={never} onQuery={noop} onCancel={never}/>));
const buttonDisabled = (html: string, label: string) => new RegExp(`<button[^>]*disabled=""[^>]*>\\s*${label}`).test(html);

describe("cartão da nota de hospedagem", () => {
  it("pendente: mostra valor, quem recebe a nota e um único botão de emitir", () => {
    const html = lodgingCard(lodging());
    for (const text of ["Nota de hospedagem (NFS-e)", "Pendente", "R$ 1.500,00", "Tomador não identificado", "Emitir nota", "Identificar quem recebe a nota"])
      expect(html).toContain(text);
    expect((html.match(/>Emitir nota</g) ?? [])).toHaveLength(1);
    expect(buttonDisabled(html, "Emitir nota")).toBe(false);
    for (const absent of ["Ver PDF", "Autorizar", "Salvar preparação", "Consultar resultado", "Você vai emitir"]) expect(html).not.toContain(absent);
  });

  it("bloqueia com frase curta antes do check-out e quando a emissão está desligada, com link para resolver", () => {
    const early = lodgingCard(lodging({ eligible: null }), { checkoutPassed: false });
    expect(early).toContain("A nota de hospedagem só pode ser emitida depois do check-out.");
    expect(buttonDisabled(early, "Emitir nota")).toBe(true);
    const disabled = lodgingCard(lodging({ configured: false }));
    expect(disabled).toContain("A emissão de notas de hospedagem está desligada no sistema.");
    expect(disabled).toContain('href="/gestao/fiscal/situacao"');
    expect(buttonDisabled(disabled, "Emitir nota")).toBe(true);
  });

  it("quem só consulta não recebe botão de emitir", () => {
    const html = lodgingCard(lodging(), { canWrite: false });
    expect(html).not.toContain(">Emitir nota<");
    expect(html).toContain("Emitir a nota exige um administrador");
  });

  it("desabilita o botão durante o envio", () => {
    expect(buttonDisabled(lodgingCard(lodging(), { busy: true }), "Emitir nota")).toBe(true);
  });

  it("emitida: oferece o PDF e explica como cancelar, sem oferecer outra emissão", () => {
    const html = lodgingCard(lodging({ state: "issued", status: "issued", invoiceId: INVOICE, revision: 4, number: "321",
      recipient: { document: "11222333000181", name: "Empresa Sintética Ltda", email: "" } }));
    for (const text of ["Emitida", "NFS-e 321", "Ver PDF", "Empresa Sintética Ltda (11.222.333/0001-81)", "Já cancelei no portal — conferir", "não cancela nem emite nada"])
      expect(html).toContain(text);
    expect(html).not.toContain(">Emitir nota<");
    expect(html).not.toContain("Baixar XML");
    expect(lodgingCard(lodging({ state: "issued", status: "issued", invoiceId: INVOICE, number: "321", xmlHref: "/gestao/api/x/xml" }))).toContain("Baixar XML");
  });

  it("em processamento só consulta; rejeitada e cancelada permitem nova emissão", () => {
    const processing = lodgingCard(lodging({ state: "processing", status: "unknown", invoiceId: INVOICE, revision: 3 }));
    expect(processing).toContain("Consultar resultado");
    expect(processing).toContain("não é preciso enviar de novo");
    expect(processing).not.toContain(">Emitir nota<");
    expect(lodgingCard(lodging({ state: "rejected", status: "rejected", invoiceId: INVOICE, revision: 3 }))).toContain(">Emitir nota<");
    const cancelled = lodgingCard(lodging({ state: "cancelled", status: "cancelled", invoiceId: INVOICE, revision: 6, number: "321" }));
    expect(cancelled).toContain("Emitir nova nota");
    expect(cancelled).toContain("Ver PDF da nota cancelada");
  });

  it("leitura que falhou não vira nota inexistente nem libera emissão", () => {
    const html = lodgingCard(lodging({ state: "unavailable", amountCents: null }));
    expect(html).toContain("Indisponível");
    expect(html).toContain("Isso não quer dizer que a nota não existe");
    expect(html).not.toContain(">Emitir nota<");
  });

  it("guarda o detalhe técnico na área Detalhes e não usa jargão na parte principal", () => {
    const html = lodgingCard(lodging({ description: "Serviços de hospedagem da reserva R1.", manageHref: "/gestao/fiscal/emissao?reserva=R1" }));
    expect(html).toMatch(/<details[^>]*><summary>Detalhes<\/summary>.*Serviços de hospedagem da reserva R1\./);
    expect(html).toContain('href="/gestao/fiscal/emissao?reserva=R1"');
    expect(html).not.toMatch(/\b(NSU|cStat|DPS|mTLS|quartos?)\b/i);
  });

  it("diz quanto de consumo fica fora da nota de hospedagem", () => {
    expect(lodgingCard(lodging({ consumptionOutsideCents: 8450 }))).toContain("(R$ 84,50 ficam fora desta nota)");
    expect(lodgingCard(lodging({ consumptionOutsideCents: 0 }))).not.toContain("ficam fora desta nota");
  });

  it("aviso de 'dados mudaram' vindo da rota não trava o botão, porque o painel prepara de novo antes de enviar", () => {
    const html = lodgingCard(lodging({ status: "draft", revision: 2, blocks: [{ code: "TOTAL_CHANGED", message: "Os dados da reserva mudaram depois da preparação." }] }));
    expect(buttonDisabled(html, "Emitir nota")).toBe(false);
    expect(html).not.toContain("Os dados da reserva mudaram");
  });
});

describe("cartão da nota de consumo", () => {
  it("pendente: prévia compacta dos itens, taxa de serviço fora da nota, CPF opcional e botão único", () => {
    const html = accountCard(account());
    for (const text of ["Suíte 03", "Pendente", "Itens que vão na nota", "Suco sintético", "Petisco sintético", "R$ 15,00", "R$ 54,50",
      "Taxa de serviço (fora da nota)", "R$ 8,45", "Valor da nota", "R$ 84,50", "(R$ 92,95)", "CPF na nota", "(opcional)", "Sem CPF na nota", "Pix"])
      expect(html).toContain(text);
    expect((html.match(/>Emitir nota</g) ?? [])).toHaveLength(1);
    expect(buttonDisabled(html, "Emitir nota")).toBe(false);
    for (const absent of ["Ver PDF", "Baixar XML", "Cancelar nota", "Você vai emitir", "Motivo do cancelamento"]) expect(html).not.toContain(absent);
  });

  it("produto sem vínculo bloqueia a nota inteira e aponta para Produtos", () => {
    const blocked = account({ preview: normalizeNotePreview(rawPreview({ canIssue: false, items: [
      { lineNumber: 1, description: "Suco sintético", quantity: 2, unitPriceCents: 1500, totalCents: 3000,
        blocks: [{ code: "PRODUCT_UNMAPPED", message: "Falta vincular o produto Suco sintético.", productId: "p1", href: "/gestao/fiscal/produtos" }] },
    ] })) });
    const html = accountCard(blocked);
    expect(html).toContain("Falta vincular o produto Suco sintético.");
    expect(html).toContain('href="/gestao/fiscal/produtos"');
    expect(html).toContain("Resolver em Produtos");
    expect(html).toContain("Falta resolver este produto");
    expect(buttonDisabled(html, "Emitir nota")).toBe(true);
  });

  it("emitida: Ver PDF, Baixar XML e Cancelar; o detalhe técnico fica em Detalhes", () => {
    const html = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()) }));
    for (const text of ["Emitida", "NFC-e 12", "Ver PDF", "Baixar XML", "Cancelar nota", "Sem CPF na nota"]) expect(html).toContain(text);
    expect(html).not.toContain(">Emitir nota<");
    expect(html).not.toContain("CPF na nota <small>");
    expect(html).not.toContain("<input");
    expect(html).toMatch(/<details[^>]*><summary>Detalhes<\/summary>.*Chave de acesso.*2{44}.*Protocolo/);
    const main = html.replace(/<details[^>]*><summary>Detalhes<\/summary>.*?<\/details>/, "");
    expect(main).not.toContain("2".repeat(44));
    expect(main).not.toMatch(/\b(NSU|cStat|DPS|mTLS|quartos?)\b/i);
  });

  it("quem só consulta vê os arquivos, mas não emite nem cancela", () => {
    const issued = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()) }), { canWrite: false });
    expect(issued).toContain("Ver PDF");
    expect(issued).not.toContain("Cancelar nota");
    const pending = accountCard(account(), { canWrite: false });
    expect(pending).not.toContain(">Emitir nota<");
    expect(pending).not.toContain("CPF na nota <small>");
    expect(pending).toContain("Emitir a nota exige um administrador");
  });

  it("em processamento só consulta o resultado; rejeitada mostra o motivo e permite tentar de novo", () => {
    const processing = accountCard(account({ state: "processing", document: normalizeNoteDocument(rawDocument({ status: "unknown" })) }));
    expect(processing).toContain("Consultar resultado");
    expect(processing).not.toContain(">Emitir nota<");
    expect(processing).not.toContain("Ver PDF");
    const rejected = accountCard(account({ state: "rejected", document: normalizeNoteDocument(rawDocument({ status: "rejected",
      rejectionCode: "999", rejectionMessage: "CPF do consumidor inválido" })) }));
    expect(rejected).toContain("A última tentativa foi recusada e a nota não foi emitida: CPF do consumidor inválido");
    expect(rejected).toContain(">Emitir nota<");
    expect(rejected).toContain("Código da recusa");
  });

  it("cancelada: mostra o motivo, mantém os arquivos e permite emitir outra", () => {
    const html = accountCard(account({ state: "cancelled", document: normalizeNoteDocument(rawDocument({ status: "cancelled",
      cancelledAt: "2026-11-21T12:00:00Z", cancellationReason: "Nota emitida com o CPF errado" })) }));
    for (const text of ["Cancelada", "Motivo: Nota emitida com o CPF errado", "Ver PDF da nota cancelada", "Baixar XML", "Emitir nova nota"]) expect(html).toContain(text);
    expect(html).not.toContain("Cancelar nota");
  });

  it("desabilita as ações durante o envio", () => {
    const html = accountCard(account(), { busy: true });
    expect(buttonDisabled(html, "Emitir nota")).toBe(true);
    expect(html).toMatch(/<input[^>]*disabled=""/);
  });

  it("sem prévia não há emissão: mostra o motivo da rota e pede para atualizar", () => {
    const html = accountCard(account({ preview: null }));
    expect(html).toContain("Não foi possível montar a prévia desta conta agora");
    expect(html).not.toContain(">Emitir nota<");
    const explained = accountCard(account({ preview: null, previewError: "Não foi possível ler a conta de consumo agora." }));
    expect(explained).toContain("Não foi possível ler a conta de consumo agora. Atualize para tentar de novo; nada foi enviado.");
  });

  it("nota recusada que o servidor ainda quer conferir ganha a consulta como ação secundária", () => {
    const rejected = account({ state: "rejected", document: normalizeNoteDocument(rawDocument({ status: "rejected", rejectionMessage: "CPF inválido." })),
      serverActions: { issue: true, query: true } });
    const html = accountCard(rejected);
    expect(html).toContain("Conferir a recusa na SEFAZ");
    expect(html).toContain(">Emitir nota<");
    expect(html).toContain("não foi emitida: CPF inválido. Depois de corrigir");
    expect(accountCard(account({ ...rejected, serverActions: { issue: true, query: false } }))).not.toContain("Conferir a recusa");
  });

  it("o que o servidor nega fica desabilitado", () => {
    expect(buttonDisabled(accountCard(account({ serverActions: { issue: false } })), "Emitir nota")).toBe(true);
    const issued = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()), serverActions: { cancel: false, download: true } }));
    expect(issued).not.toContain("Cancelar nota");
    expect(issued).toContain("Ver PDF");
  });

  it("conta sem consumo diz isso, sem oferecer emissão", () => {
    const html = accountCard(account({ state: "not_applicable", preview: normalizeNotePreview(rawPreview({ items: [], productsCents: 0, amountCents: 0, serviceFeeCents: 0, canIssue: false })) }));
    expect(html).toContain("Esta conta não tem consumo para nota.");
    expect(html).not.toContain(">Emitir nota<");
  });
});

describe("cartão de consumo da reserva", () => {
  it("avisa com clareza quando o ambiente é de teste", () => {
    const html = consumptionCard(consumption([account()], { environment: "homologation" }));
    expect(html).toContain("Nota de teste — sem valor fiscal");
    expect(consumptionCard(consumption([account()]))).not.toContain("Nota de teste");
  });

  it("sem consumo, diz que não há nota a emitir; leitura que falhou não vira 'sem consumo'", () => {
    const empty = consumptionCard(consumption([]));
    expect(empty).toContain("Não se aplica");
    expect(empty).toContain("Não há nota de consumo a emitir");
    const failed = consumptionCard(consumption([], { state: "unavailable" }));
    expect(failed).toContain("Indisponível");
    expect(failed).toContain("Isso não quer dizer que não há consumo");
    expect(failed).not.toContain("Não há nota de consumo a emitir");
  });

  it("mostra uma nota por conta de consumo", () => {
    const second = "44444444-4444-4444-8444-444444444444";
    const html = consumptionCard(consumption([account(), account({ accountId: second, label: "Suíte 03 · segunda conta", state: "issued",
      document: normalizeNoteDocument(rawDocument()) })]));
    expect(html).toContain("Suíte 03 · segunda conta");
    expect((html.match(/>Emitir nota</g) ?? [])).toHaveLength(1);
    expect((html.match(/>Cancelar nota</g) ?? [])).toHaveLength(1);
  });

  it("alerta quando a nota de hospedagem antiga já incluiu o consumo", () => {
    const html = consumptionCard(consumption([account()]), { state: "issued", scope: "total" });
    expect(html).toContain("modelo antigo, com o consumo junto");
    expect(consumptionCard(consumption([account()]), { state: "issued", scope: "lodging_only" })).not.toContain("modelo antigo");
  });

  it("avisa quando há mais contas do que o painel mostra", () => {
    const html = consumptionCard(consumption([account()], { truncated: true }));
    expect(html).toContain("mais contas de consumo do que cabem aqui");
    expect(html).toContain('href="/gestao/fiscal/emitidas"');
    expect(consumptionCard(consumption([account()]))).not.toContain("mais contas de consumo");
  });

  it("mostra os bloqueios gerais da emissão de consumo", () => {
    const html = consumptionCard(consumption([account()], { blocks: [{ code: "ISSUANCE_DISABLED", message: "A emissão de notas de consumo está desligada." }] }));
    expect(html).toContain("A emissão de notas de consumo está desligada.");
    expect(html).toContain("Ver em Situação");
  });
});

describe("peças do painel", () => {
  it("a confirmação em um passo mostra o que será enviado", () => {
    const real = plain(renderToStaticMarkup(<IssueConfirmation amountCents={8450} target="CPF 529.982.247-25"/>));
    expect(real).toContain("Você vai emitir uma nota fiscal de verdade de R$ 84,50 para CPF 529.982.247-25.");
    expect(real).not.toContain("Nota de teste");
    const test = plain(renderToStaticMarkup(<IssueConfirmation amountCents={8450} target="consumidor sem CPF na nota" test/>));
    expect(test).toContain("Você vai emitir uma nota de teste de R$ 84,50 para consumidor sem CPF na nota.");
    expect(test).toContain("Nota de teste — sem valor fiscal");
    expect(test).not.toContain("de verdade");
  });

  it("a tabela de itens tem legenda e cabeçalhos para leitor de tela", () => {
    const html = renderToStaticMarkup(<NoteItemsTable preview={normalizeNotePreview(rawPreview({ serviceFeeMode: "voutro", amountCents: 9295 }))!}/>);
    expect(html).toContain("<caption>Itens que vão na nota</caption>");
    expect((html.match(/scope="col"/g) ?? [])).toHaveLength(4);
    expect(html).toContain("Taxa de serviço (incluída na nota)");
    expect(html).not.toContain("gorjeta");
  });

  it("lista de bloqueios vazia não desenha nada", () => {
    expect(renderToStaticMarkup(<NoteBlockList blocks={[]}/>)).toBe("");
  });

  it("enquanto carrega, mostra o estado que a página já leu, sem nenhuma ação", () => {
    const html = renderToStaticMarkup(<NoteCardPlaceholder kind="consumption" state="pending"/>);
    expect(html).toContain("Pendente");
    expect(html).toContain("Há consumo sem nota emitida");
    expect(html).not.toContain("<button");
  });

  it("o painel abre com os dois cartões e os selos iniciais antes de consultar a rota", () => {
    const html = plain(renderToStaticMarkup(<ReservationNotesPanel reference="R1" checkoutPassed
      initial={{ lodging: { state: "issued", number: "321" }, consumption: { state: "pending", count: 1, issuedCount: 0, pendingCount: 1 } }}/>));
    for (const text of ['id="notas"', "Hospedagem e consumo", "Nota de hospedagem (NFS-e)", "Nota de consumo (NFC-e)", "Emitida", "Pendente", "Atualizar",
      "cada nota só sai depois que você confirma"]) expect(html).toContain(text);
    expect(html).not.toContain(">Emitir nota<");
  });

  it("a resposta inteira da rota vira os dois cartões lado a lado", () => {
    const data = normalizeReservationNotesPanel({ ok: true, canWrite: true, lodging: { state: "pending", revision: 0, amountCents: 150000, eligible: true, configured: true },
      consumption: { environment: "production", accounts: [{ accountId: ACCOUNT, label: "Suíte 03", state: "pending", preview: rawPreview() }] } })!;
    expect(lodgingCard(data.lodging)).toContain(">Emitir nota<");
    expect(consumptionCard(data.consumption, data.lodging)).toContain(">Emitir nota<");
  });
});
