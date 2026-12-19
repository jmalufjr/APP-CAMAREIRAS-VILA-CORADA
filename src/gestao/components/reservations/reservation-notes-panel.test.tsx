import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import {
  ConsumptionAccountCard, ConsumptionCancelSentence, ConsumptionNoteCard, ISSUE_HINT, IssueConfirmation, LodgingCancelContent, LodgingNoteCard, NoteBlockList, NoteCardPlaceholder,
  NoteItemsTable, ReservationNotesPanel,
} from "./reservation-notes-panel";
import { NFCE_ERROR_MESSAGES } from "@/gestao/lib/integrations/fiscal/nfce-errors";
import {
  normalizeNoteDocument, normalizeNotePreview, normalizeReservationNotesPanel,
  type ConsumptionAccountPanel, type LodgingNotePanel, type NoteFeedback, type ReservationNotesPanelData,
} from "./reservation-notes-model";

// Valores fictícios: ids sintéticos, CNPJ de exemplo com dígitos válidos.
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const DOCUMENT = "22222222-2222-4222-8222-222222222222";
const INVOICE = "33333333-3333-4333-8333-333333333333";
const plain = (html: string) => html.replace(/\s/g, " ").replace(/&nbsp;/g, " ");
const noop = async () => undefined;
const never = async () => false;
const open = () => undefined;

const rawPreview = (extra: Record<string, unknown> = {}) => ({ accountId: ACCOUNT, environment: "production", suiteLabel: "Suíte 03",
  items: [
    { lineNumber: 1, description: "Suco sintético", quantity: 2, unitPriceCents: 1500, totalCents: 3000, blocks: [] },
    { lineNumber: 2, description: "Petisco sintético", quantity: 1, unitPriceCents: 5450, totalCents: 5450, blocks: [] },
  ],
  productsCents: 8450, serviceFeeCents: 845, serviceFeeMode: "excluded", amountCents: 8450, paidCents: 9295,
  payment: { label: "Pix" }, paidAt: "2026-11-20T15:00:00-03:00", blocks: [], canIssue: true, accountVersion: 3, itemsHash: "a".repeat(64), ...extra });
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

const lodgingCard = (value: LodgingNotePanel, options: { canWrite?: boolean; checkoutPassed?: boolean; busy?: boolean; stage?: string;
  expected?: { totalCents?: number | null; lodgingOnlyCents?: number | null } | null } = {}) =>
  plain(renderToStaticMarkup(<LodgingNoteCard lodging={value} canWrite={options.canWrite ?? true} checkoutPassed={options.checkoutPassed ?? true}
    stage={options.stage} expected={options.expected} busy={options.busy ?? false} onIssue={open} onCheck={noop} onCancel={never}/>));
const accountCard = (value: ConsumptionAccountPanel, options: { canWrite?: boolean; test?: boolean; busy?: boolean; covered?: boolean; feedback?: NoteFeedback | null } = {}) =>
  plain(renderToStaticMarkup(<ConsumptionAccountCard account={value} canWrite={options.canWrite ?? true} test={options.test ?? false}
    covered={options.covered} busy={options.busy ?? false} feedback={options.feedback} onIssue={open} onQuery={noop} onCancel={never}/>));
const consumptionCard = (value: ReservationNotesPanelData["consumption"], lodgingValue: Pick<LodgingNotePanel, "state" | "scope"> & Partial<Pick<LodgingNotePanel, "status">> = lodging()) =>
  plain(renderToStaticMarkup(<ConsumptionNoteCard consumption={value} lodging={lodgingValue} canWrite busyKey={null} feedback={{}}
    onIssue={open} onQuery={noop} onCancel={never}/>));
const buttonDisabled = (html: string, label: string) => new RegExp(`<button[^>]*disabled=""[^>]*>(?:<svg.*?</svg>)?\\s*${label}`).test(html);
/** O cartão sem a área "Detalhes" e sem as janelas (PDF, confirmação): o que a pessoa vê sem abrir nada. */
const mainOf = (html: string) => html.replace(/<details class="[^"]*_details_[^"]*">.*?<\/details>/g, "").replace(/<dialog.*?<\/dialog>/g, "");
/** A barra de ações do rodapé, sem as janelas que os botões abrem. */
const actionBarOf = (html: string) => (html.match(/<footer class="[^"]*actionBar[^"]*">.*?<\/footer>(?=<\/div>|<\/section>|<dialog)/)?.[0] ?? "").replace(/<dialog.*?<\/dialog>/g, "");
/** Textos dos botões da barra de ações, na ordem em que aparecem. */
const barButtons = (html: string) => [...actionBarOf(html).matchAll(/<button[^>]*>(?:<svg.*?<\/svg>)?([^<]*)<\/button>/g)].map(match => match[1]);

describe("cartão da nota de hospedagem: cortesia 100% (sem nota)", () => {
  const waiver = { reason: "courtesy" as const, note: null, createdBy: "ana", createdAt: "2026-11-05T15:00:00Z" };
  const card = (value: LodgingNotePanel, canWrite = true) => plain(renderToStaticMarkup(<LodgingNoteCard lodging={value} canWrite={canWrite} checkoutPassed
    busy={false} onIssue={open} onCheck={noop} onWaiver={never}/>));

  it("nota de R$ 0,00 sem marcação: oferece marcar (a confirmação só abre no clique)", () => {
    const html = card(lodging({ state: "not_applicable", amountCents: null, canWaive: true, waiver: null,
      blocks: [{ code: "NOT_APPLICABLE", message: "Esta reserva não tem valor para nota de hospedagem." }] }));
    expect(barButtons(html)).toEqual(["Marcar como cortesia 100% (sem nota)"]);
    expect(html).not.toContain("Emitir nota");
    expect(barButtons(card(lodging({ state: "not_applicable", amountCents: null, canWaive: true }), false))).toEqual([]);
  });

  it("marcada: 'Não se aplica' com quem marcou, sem emitir, com Desfazer cortesia", () => {
    const html = card(lodging({ state: "not_applicable", amountCents: 0, waiver, canWaive: false,
      blocks: [{ code: "LODGING_WAIVED", message: "Cortesia 100%: esta reserva não tem nota de hospedagem a emitir. Marcada por ana em 05/11/2026." }] }));
    expect(mainOf(html)).toContain("Não se aplica");
    expect(mainOf(html)).toContain("Marcada por ana em 05/11/2026.");
    expect(barButtons(html)).toEqual(["Desfazer cortesia"]);
    expect(html).not.toContain("Emitir nota");
  });

  it("sem quem trate a cortesia (onWaiver ausente), nada muda no cartão", () => {
    const html = plain(renderToStaticMarkup(<LodgingNoteCard lodging={lodging({ state: "not_applicable", canWaive: true })} canWrite checkoutPassed busy={false} onIssue={open} onCheck={noop}/>));
    expect(html).not.toContain("cortesia");
  });
});

describe("cartão da nota de hospedagem", () => {
  it("pendente: mostra valor, quem recebe a nota e um único botão de emitir", () => {
    const html = lodgingCard(lodging());
    for (const text of ["Nota de hospedagem (NFS-e)", "Pendente", "R$ 1.500,00", "Quem recebe a nota", "A definir ao emitir", "Nome e CPF ou CNPJ obrigatórios; telefone e e-mail, opcionais.", "Emitir nota", ISSUE_HINT])
      expect(html).toContain(text);
    expect(ISSUE_HINT).toBe("Você confere o valor e quem recebe antes de enviar.");
    expect(barButtons(html)).toEqual(["Emitir nota"]);
    expect((html.match(/>Emitir nota</g) ?? [])).toHaveLength(1);
    expect(buttonDisabled(html, "Emitir nota")).toBe(false);
    // O valor e quem recebe a nota são conferidos na confirmação, que relê a reserva: o cartão não tem formulário.
    for (const absent of ["Ver PDF", "Autorizar", "Salvar preparação", "Consultar resultado", "Você vai emitir", "<input", "omador"]) expect(html).not.toContain(absent);
  });

  it("sem o valor calculado não oferece emissão: não haveria o que confirmar", () => {
    const html = lodgingCard(lodging({ amountCents: null }));
    expect(buttonDisabled(html, "Emitir nota")).toBe(true);
    expect(html).toContain("Não foi possível calcular o valor desta nota agora");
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
    for (const text of ["Emitida", "NFS-e 321", "Ver PDF", "Empresa Sintética Ltda (CNPJ **.222.333/0001-**)", "Cancelar nota"])
      expect(html).toContain(text);
    expect(html).not.toContain(">Emitir nota<");
    // "Cancelar nota" abre a confirmação do cancelamento de verdade, no portal nacional, com o valor.
    const cancel = plain(renderToStaticMarkup(<LodgingCancelContent number="321" amountCents={416900}/>));
    expect(cancel).toContain("Cancelar a nota de hospedagem NFS-e 321 de R$");
    expect(cancel).toContain("no portal nacional da nota de serviço?");
    expect(cancel).toContain("O cancelamento é definitivo");
    expect(html).not.toContain("portal nacional");
    // Sem quem cancele (onCancel), o botão não aparece: não sobra mais a opção de só conferir no portal.
    const withoutCancel = plain(renderToStaticMarkup(<LodgingNoteCard lodging={lodging({ state: "issued", status: "issued", invoiceId: INVOICE, number: "321" })}
      canWrite checkoutPassed busy={false} onIssue={open} onCheck={noop}/>));
    expect(withoutCancel).not.toContain("Cancelar nota");expect(withoutCancel).not.toContain("conferir no portal");
    // Nota emitida sem ninguém identificado diz isso, em vez de "a definir".
    expect(lodgingCard(lodging({ state: "issued", status: "issued", invoiceId: INVOICE, number: "321" }))).toContain("<strong>Sem identificação</strong>");
  });

  it("O MESMO CLIENTE NAS DUAS NOTAS: 'Quem recebe a nota' aparece do mesmo jeito nos dois cartões, com o documento em parte e a linha que explica", () => {
    const sameWay = /<span>Quem recebe a nota<\/span><strong>[^<]* \(CPF \*\*\*\.982\.247-\*\*\)<\/strong><small>Documento mostrado em parte, por segurança\.<\/small>/;
    const lodgingHtml = lodgingCard(lodging({ state: "issued", status: "issued", invoiceId: INVOICE, number: "321",
      recipient: { document: "52998224725", name: "Hóspede Sintético", email: "" } }));
    const consumptionHtml = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument({ consumerIdentified: true })),
      consumer: { kind: "cpf", documentMasked: "***.982.247-**", name: "HOSPEDE SINTETICO" } }));
    expect(lodgingHtml).toMatch(sameWay);
    expect(consumptionHtml).toMatch(sameWay);
    // O documento inteiro não aparece em nenhum dos dois cartões de nota já enviada (nem na nota cancelada).
    for (const html of [lodgingHtml, consumptionHtml]) expect(html).not.toMatch(/529\.982\.247-25|52998224725/);
    const cancelled = lodgingCard(lodging({ state: "cancelled", status: "cancelled", invoiceId: INVOICE, number: "321",
      recipient: { document: "52998224725", name: "Hóspede Sintético", email: "" } }));
    expect(cancelled).toContain("Hóspede Sintético (CPF ***.982.247-**)");
    // Antes de enviar, quem está salvo aparece inteiro, para a pessoa conferir; e sem a linha da máscara.
    const draft = lodgingCard(lodging({ state: "pending", status: "draft", invoiceId: INVOICE, revision: 1,
      recipient: { document: "52998224725", name: "Hóspede Sintético", email: "" } }));
    expect(draft).toContain("<strong>Hóspede Sintético (CPF 529.982.247-25)</strong>");
    expect(draft).not.toContain("Documento mostrado em parte");
    // Nota sem ninguém identificado não ganha a linha da máscara.
    expect(accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()) }))).not.toContain("Documento mostrado em parte");
  });

  it("nota de hospedagem emitida mostra 'Emitida em' ao lado do número, igual ao cartão de consumo; sem a data na leitura, só o número", () => {
    const issued = lodging({ state: "issued", status: "issued", invoiceId: INVOICE, number: "321", issuedAt: "2026-11-20T15:00:00-03:00" });
    expect(lodgingCard(issued)).toMatch(/<dt>Número<\/dt><dd>NFS-e 321<\/dd><\/div><div><dt>Emitida em<\/dt><dd>20\/11\/2026, 15:00<\/dd>/);
    expect(lodgingCard(lodging({ ...issued, state: "cancelled", status: "cancelled" }))).toContain("<dt>Emitida em</dt><dd>20/11/2026, 15:00</dd>");
    expect(lodgingCard(lodging({ ...issued, issuedAt: null }))).not.toContain("<dt>Emitida em</dt>");
    // É o que a rota manda: a data dentro de lodging.invoice.
    const data = normalizeReservationNotesPanel({ ok: true, canIssue: true, lodging: { state: "issued", amountCents: 150000,
      invoice: { id: INVOICE, status: "issued", revision: 3, number: "321", amountCents: 150000, scope: "lodging_only", issuedAt: "2026-11-20T15:00:00-03:00" } },
      consumption: { environment: "production", state: "not_applicable", accounts: [] } })!;
    expect(data.lodging.issuedAt).toBe("2026-11-20T15:00:00-03:00");
    expect(lodgingCard(data.lodging)).toContain("<dt>Emitida em</dt><dd>20/11/2026, 15:00</dd>");
  });

  it("REPRODUZ O ACHADO 6: a nota emitida ou cancelada oferece 'Baixar XML' ao administrador, mesmo sem a rota mandar o caminho", () => {
    const issued = lodging({ state: "issued", status: "issued", invoiceId: INVOICE, revision: 4, number: "321" });
    expect(lodgingCard(issued)).toContain("Baixar XML");
    expect(lodgingCard(lodging({ ...issued, state: "cancelled", status: "cancelled" }))).toContain("Baixar XML");
    // Só administrador baixa o XML da nota de hospedagem; e nota que não foi emitida não tem XML.
    expect(lodgingCard(issued, { canWrite: false })).not.toContain("Baixar XML");
    expect(lodgingCard(issued, { canWrite: false })).toContain("Ver PDF");
    expect(lodgingCard(lodging({ state: "processing", status: "unknown", invoiceId: INVOICE }))).not.toContain("Baixar XML");
    expect(lodgingCard(lodging())).not.toContain("Baixar XML");
  });

  it("REPRODUZ O ACHADO 7: avisa quando a nota emitida vale diferente do que a reserva vale hoje", () => {
    const issued = lodging({ state: "issued", status: "issued", invoiceId: INVOICE, number: "321", amountCents: 100000, invoiceAmountCents: 100000 });
    const differs = lodgingCard(issued, { expected: { totalCents: 128450, lodgingOnlyCents: 120000 } });
    expect(differs).toContain("Confira a diferença de valor.");
    expect(differs).toContain("emitida por R$ 1.000,00, mas a reserva hoje daria uma nota de R$ 1.200,00");
    // Nota antiga, com o consumo junto, é comparada com o total da reserva.
    expect(lodgingCard({ ...issued, scope: "total" }, { expected: { totalCents: 128450, lodgingOnlyCents: 120000 } })).toContain("daria uma nota de R$ 1.284,50");
    expect(lodgingCard(issued, { expected: { totalCents: 108450, lodgingOnlyCents: 100000 } })).not.toContain("Confira a diferença");
    // Sem o valor atual (leitura que falhou) não se acusa diferença; nota ainda não emitida não tem o que comparar.
    expect(lodgingCard(issued, { expected: null })).not.toContain("Confira a diferença");
    expect(lodgingCard(lodging({ amountCents: 100000 }), { expected: { totalCents: 128450, lodgingOnlyCents: 120000 } })).not.toContain("Confira a diferença");
  });

  it("mostra o mesmo estado dos selos: antes do check-out não é pendência; reserva cancelada não tem nota a emitir", () => {
    const early = lodgingCard(lodging({ eligible: null }), { checkoutPassed: false, stage: "hosted" });
    expect(early).toContain(">Após o check-out<");
    expect(early).not.toContain(">Pendente<");
    const cancelled = lodgingCard(lodging({ blocks: [{ code: "SOURCE_UNAVAILABLE", message: "Não foi possível conferir os valores desta reserva agora." }] }), { stage: "canceled" });
    expect(cancelled).toContain(">Não se aplica<");
    expect(cancelled).toContain("Reserva cancelada: não há nota de hospedagem a emitir.");
    for (const absent of [">Pendente<", ">Emitir nota<", "Não foi possível conferir os valores"]) expect(cancelled).not.toContain(absent);
    // Nota que já existe continua visível mesmo com a reserva cancelada.
    expect(lodgingCard(lodging({ state: "issued", status: "issued", invoiceId: INVOICE, number: "321" }), { stage: "canceled" })).toContain(">Emitida<");
  });

  it("'não se aplica' vindo da rota mostra a frase dela, sem botão; estado que a tela não conhece fica neutro e sem ação", () => {
    const none = lodgingCard(lodging({ state: "not_applicable", amountCents: null, blocks: [{ code: "RESERVATION_CANCELLED", message: "Reserva cancelada: não há nota de hospedagem a emitir." }] }));
    expect(none).toContain(">Não se aplica<");
    expect(none).toContain("Reserva cancelada: não há nota de hospedagem a emitir.");
    expect(none).not.toContain(">Emitir nota<");
    const unknown = lodgingCard(lodging({ state: "estado_do_futuro" }));
    expect(unknown).toContain('data-tone="neutral"');
    expect(unknown).toContain(">A conferir<");
    expect(unknown).not.toContain(">Emitir nota<");
  });

  it("em processamento só consulta; rejeitada e cancelada permitem nova emissão", () => {
    const processing = lodgingCard(lodging({ state: "processing", status: "unknown", invoiceId: INVOICE, revision: 3 }));
    expect(processing).toContain("Consultar resultado");
    expect(processing).toContain("não é preciso enviar de novo");
    expect(processing).not.toContain(">Emitir nota<");
    // "Aguardando resposta" é o único caso em que a consulta aparece em destaque (botão cheio), fora da barra de ações.
    expect(processing).toContain(">Aguardando resposta<");
    expect(processing).toMatch(/<div class="[^"]*awaiting[^"]*" role="note">.*<button type="button" class="[^"]*_button_[^"]*"[^>]*>.*Consultar resultado<\/button>/);
    expect(actionBarOf(processing)).not.toContain("Consultar resultado");
    expect(lodgingCard(lodging({ state: "rejected", status: "rejected", invoiceId: INVOICE, revision: 3 }))).toContain(">Emitir nota<");
    const cancelled = lodgingCard(lodging({ state: "cancelled", status: "cancelled", invoiceId: INVOICE, revision: 6, number: "321" }));
    expect(cancelled).toContain("Emitir nova nota");
    // A barra continua na mesma ordem; o XML do cancelamento fica em "Detalhes".
    expect(barButtons(cancelled)).toEqual(["Emitir nova nota", "Ver PDF", "Baixar XML"]);
    expect(cancelled).toContain("Nota cancelada. Documento disponível apenas para consulta do histórico.");
    expect(cancelled).toMatch(/<summary>Detalhes<\/summary>.*Baixar XML do cancelamento/);
    expect(mainOf(cancelled)).not.toContain("Baixar XML do cancelamento");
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

  it("rascunho gravado com o consumo junto, mas que hoje sai sem o consumo do aplicativo, não diz que leva o consumo da estadia", () => {
    // O cartão não pode dizer "leva o consumo" enquanto o valor, as linhas e o cartão de consumo mostram que ele fica fora.
    const html = lodgingCard(lodging({ scope: "total", status: "draft", invoiceId: INVOICE, revision: 2, amountCents: 110000, consumptionOutsideCents: 8450,
      breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false } }));
    expect(html).toContain("O consumo da reserva (R$ 84,50) fica fora desta nota e sai na nota de consumo");
    expect(html).not.toContain("consumo da estadia");
    expect(html).toMatch(/<dt>Hospedagem<\/dt><dd>R\$ 950,00<\/dd>.*<dt>Extras<\/dt><dd>R\$ 150,00<\/dd>.*<dt>Valor da nota<\/dt><dd>R\$ 1\.100,00<\/dd>/);
    // A nota que já saiu com o consumo junto continua dizendo que levou tudo, como nota antiga.
    expect(lodgingCard(lodging({ scope: "total", state: "issued", status: "issued", invoiceId: INVOICE, number: "321", consumptionOutsideCents: 0 })))
      .toContain("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva + consumo da estadia (nota antiga).");
  });

  it("diz quanto de consumo fica fora da nota de hospedagem", () => {
    expect(lodgingCard(lodging({ consumptionOutsideCents: 8450 }))).toContain("O consumo da reserva (R$ 84,50) fica fora desta nota e sai na nota de consumo");
    expect(lodgingCard(lodging({ consumptionOutsideCents: 0 }))).not.toContain("fica fora desta nota");
    // Rascunho antigo de scope "total" (não enviado): a nota que vai sair é só diárias + extras.
    expect(lodgingCard(lodging({ scope: "total" }))).not.toContain("consumo da estadia");
  });

  it("diz o que entra na nota de hospedagem e mostra Hospedagem, Extras e Valor da nota", () => {
    const html = lodgingCard(lodging({ amountCents: 110000, consumptionOutsideCents: 8450,
      breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false } }));
    expect(html).toContain("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva.");
    // O valor em destaque e, depois, as três linhas, nesta ordem, antes de "quem recebe a nota".
    expect(html).toMatch(/<span>Valor da nota<\/span><strong>R\$ 1\.100,00<\/strong>.*<dt>Hospedagem<\/dt><dd>R\$ 950,00<\/dd>.*<dt>Extras<\/dt><dd>R\$ 150,00<\/dd>.*<dt>Valor da nota<\/dt><dd>R\$ 1\.100,00<\/dd>.*<span>Quem recebe a nota<\/span>/);
    // Só nota ANTIGA, já emitida, tem consumo dentro: a linha e a frase dizem que é nota antiga.
    const carried = lodgingCard(lodging({ amountCents: 114000, includesConsumption: true, state: "issued", status: "issued", invoiceId: INVOICE, number: "321",
      breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 4000, combined: false } }));
    expect(carried).toMatch(/<dt>Consumo dentro desta nota \(nota antiga\)<\/dt><dd>R\$ 40,00<\/dd>/);
    expect(carried).toContain("Esta é uma nota antiga, que saiu com consumo dentro (R$ 40,00).");
    expect(carried).not.toContain("Também entra aqui");
    // Sem a composição (leitura antiga ou que não fecha), o cartão mostra só o valor da nota, como antes.
    const bare = lodgingCard(lodging());
    expect(bare).toContain("<span>Valor da nota</span><strong>R$ 1.500,00</strong>");
    expect(bare).not.toContain("<dl");
    expect(bare).not.toContain("<dt>Hospedagem</dt>");
    expect(bare).not.toContain("<dt>Extras</dt>");
    expect(lodgingCard(lodging({ amountCents: 110000, breakdown: { lodgingCents: 95000, extrasCents: 1, consumptionCents: 0, combined: false } }))).not.toContain("<dt>Extras</dt>");
    expect(html).not.toMatch(/\bquartos?\b/i);
  });

  it("nota de hospedagem emitida diz, em verde, que é oficial e tem validade fiscal; antes de emitir, não", () => {
    const issued = lodgingCard(lodging({ state: "issued", status: "issued", invoiceId: INVOICE, revision: 4, number: "321" }));
    expect(issued).toMatch(/<p class="[^"]*official[^"]*" role="note"><i aria-hidden="true"><\/i>Nota oficial, com validade fiscal<\/p>/);
    for (const value of [lodging(), lodging({ state: "processing", status: "submitting", invoiceId: INVOICE }), lodging({ state: "rejected", status: "rejected", invoiceId: INVOICE }),
      lodging({ state: "cancelled", status: "cancelled", invoiceId: INVOICE, number: "321" }), lodging({ state: "unavailable", amountCents: null })])
      expect(lodgingCard(value)).not.toContain("Nota oficial");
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
      "Taxa de serviço (fora da nota)", "R$ 8,45", "Valor da nota", "R$ 84,50", "(R$ 92,95)", "Pago com Pix · 20/11/2026, 15:00", "A definir ao emitir", ISSUE_HINT])
      expect(html).toContain(text);
    // O mesmo desenho da nota de hospedagem: valor em destaque e, depois, as linhas (itens, taxa de serviço, valor da nota).
    expect(html).toMatch(/<span>Valor da nota<\/span><strong>R\$ 84,50<\/strong>.*<dt>Itens \(2\)<\/dt><dd>R\$ 84,50<\/dd>.*<dt>Taxa de serviço \(fora da nota\)<\/dt><dd>R\$ 8,45<\/dd>.*<div data-total="true"><dt>Valor da nota<\/dt><dd>R\$ 84,50<\/dd>.*<span>Quem recebe a nota<\/span>/);
    expect(barButtons(html)).toEqual(["Emitir nota de consumo"]);
    expect((html.match(/>Emitir nota de consumo</g) ?? [])).toHaveLength(1);
    expect(buttonDisabled(html, "Emitir nota")).toBe(false);
    // O CPF é pedido na confirmação, junto do valor relido: o cartão não tem campo.
    for (const absent of ["Ver PDF", "Baixar XML", "Cancelar nota", "Você vai emitir", "Motivo do cancelamento", "<input"]) expect(html).not.toContain(absent);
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
    for (const text of ["Emitida", "NFC-e 12", "Ver PDF", "Baixar XML", "Cancelar nota", "<strong>Sem identificação</strong>"]) expect(html).toContain(text);
    expect(html).not.toContain(">Emitir nota de consumo<");
    // A barra de ações tem sempre a mesma ordem, com o cancelamento separado à direita e discreto.
    expect(barButtons(html)).toEqual(["Ver PDF", "Baixar XML", "Cancelar nota"]);
    expect(actionBarOf(html)).toMatch(/<div class="[^"]*barEnd[^"]*"><button type="button" class="[^"]*dangerQuiet[^"]*">Cancelar nota<\/button><\/div>/);
    expect((actionBarOf(html).match(/<svg/g) ?? [])).toHaveLength(2);
    // Com CPF ou CNPJ na nota, o cartão diz que ela saiu identificada (o número fica só no arquivo da nota).
    expect(accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument({ consumerIdentified: true })) }))).toContain("<strong>Com CPF ou CNPJ na nota</strong>");
    // Quando a rota traz quem recebeu, o cartão mostra o nome e o documento mascarado (nunca o número inteiro).
    const identified = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument({ consumerIdentified: true })),
      consumer: { kind: "cnpj", documentMasked: "**.222.333/0001-**", name: "EMPRESA SINTETICA DE TESTES LTDA" } }));
    expect(identified).toContain("<strong>EMPRESA SINTETICA DE TESTES LTDA (CNPJ **.222.333/0001-**)</strong>");
    expect(identified).not.toContain("Com CPF ou CNPJ na nota");
    expect(accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument({ consumerIdentified: true })),
      consumer: { kind: "cpf", documentMasked: "***.982.247-**", name: null } }))).toContain("<strong>CPF ***.982.247-**</strong>");
    expect(html).not.toContain("CPF na nota <small>");
    expect(html).not.toContain("<input");
    expect(html).toMatch(/<details[^>]*><summary>Detalhes<\/summary>.*Série e número.*Chave de acesso.*2{44}/);
    const main = mainOf(html);
    expect(main).not.toContain("2".repeat(44));
    expect(main).not.toMatch(/\b(NSU|cStat|DPS|mTLS|quartos?)\b/i);
  });

  it("'Detalhes' sem palavra de sistema e sem repetir o bloco verde: nada de 'Ambiente: Produção'; protocolo e data aparecem uma vez só", () => {
    const html = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()) }));
    const details = html.match(/<details class="[^"]*_details_[^"]*">.*?<\/details>/)?.[0] ?? "";
    expect(details).toContain("<summary>Detalhes</summary>");
    for (const absent of ["Ambiente", "Produção", "<dt>Protocolo</dt>", "<dt>Emitida em</dt>", "<dt>Tipo</dt>"]) expect(details).not.toContain(absent);
    // O protocolo e a data continuam à vista, no bloco de identificação, uma vez cada.
    expect((html.match(/<dt>Protocolo<\/dt>/g) ?? [])).toHaveLength(1);
    expect((html.match(/<dt>Emitida em<\/dt>/g) ?? [])).toHaveLength(1);
    expect((html.match(/123456789012345/g) ?? [])).toHaveLength(1);
    // Nota de teste: o bloco de fora não mostra protocolo nem data, então eles ficam em "Detalhes", com o tipo dito em palavras simples.
    const test = accountCard(account({ state: "test", document: normalizeNoteDocument(rawDocument({ environment: "homologation" })) }), { test: true });
    const testDetails = test.match(/<details class="[^"]*_details_[^"]*">.*?<\/details>/)?.[0] ?? "";
    expect(testDetails).toContain("<dt>Tipo</dt><dd>Nota de teste (sem valor fiscal)</dd>");
    expect(testDetails).toContain("<dt>Protocolo</dt>");
    expect(testDetails).toContain("<dt>Emitida em</dt>");
    expect(testDetails).not.toMatch(/Ambiente|Produção|Homologa/);
  });

  it("cancelar a nota de consumo pede confirmação, com o número, o valor e o aviso de que é definitivo", () => {
    const sentence = plain(renderToStaticMarkup(<ConsumptionCancelSentence number="12" amountCents={8450}/>));
    expect(sentence).toContain("Você vai cancelar a NFC-e 12 de R$ 84,50. O cancelamento é definitivo e fica registrado na SEFAZ.");
    // A janela só é montada depois do clique: o cartão fechado não traz o motivo nem o botão de confirmar.
    const html = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()) }));
    for (const absent of ["Motivo do cancelamento", "Cancelar a nota<", "Você vai cancelar"]) expect(html).not.toContain(absent);
  });

  it("nota de consumo de verdade emitida: 'Nota oficial, com validade fiscal', com o protocolo da SEFAZ e a data e hora", () => {
    const html = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()) }));
    expect(html).toContain(">Emitida<");
    expect(html).toMatch(/<p class="[^"]*official[^"]*" role="note"><i aria-hidden="true"><\/i>Nota oficial, com validade fiscal<\/p>/);
    // Fora de "Detalhes": é o que a pessoa vê sem abrir nada. Número, data e hora e protocolo, junto do aviso de que a nota vale.
    const main = mainOf(html);
    expect(main).toMatch(/data-official="true"><p class="[^"]*official[^"]*" role="note">.*<dt>Número<\/dt><dd>NFC-e 12<\/dd>.*<dt>Emitida em<\/dt><dd>20\/11\/2026, 15:00<\/dd>.*<dt>Protocolo<\/dt><dd[^>]*>123456789012345<\/dd>/);
    for (const absent of ["Nota de teste", "sem valor fiscal", ">Teste<", 'data-test="true"']) expect(html).not.toContain(absent);
    // Sem protocolo nem data na leitura, o cartão continua afirmando que a nota vale e não inventa a linha.
    const bare = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument({ protocol: null, issuedAt: null })) }));
    expect(bare).toContain("Nota oficial, com validade fiscal");
    expect(mainOf(bare)).toContain("<dt>Número</dt><dd>NFC-e 12</dd>");
    for (const absent of ["<dt>Emitida em</dt>", "<dt>Protocolo</dt>"]) expect(mainOf(bare)).not.toContain(absent);
    // Nota que ainda não vale (pendente, sem confirmação, recusada, cancelada) nunca é chamada de oficial.
    for (const value of [account(), account({ state: "processing", document: normalizeNoteDocument(rawDocument({ status: "unknown" })) }),
      account({ state: "rejected", document: normalizeNoteDocument(rawDocument({ status: "rejected" })) }),
      account({ state: "cancelled", document: normalizeNoteDocument(rawDocument({ status: "cancelled" })) })])
      expect(accountCard(value)).not.toContain("Nota oficial");
  });

  it("nota de teste nunca é chamada de oficial nem mostra autorização da SEFAZ fora de Detalhes", () => {
    const html = accountCard(account({ state: "test", document: normalizeNoteDocument(rawDocument({ environment: "homologation" })) }), { test: true });
    expect(html).toContain("Nota de teste — sem valor fiscal");
    expect(html).not.toContain("Nota oficial");
    expect(html).not.toContain('data-official="true"');
    // O número aparece; protocolo e data de uma nota de teste ficam só em "Detalhes".
    expect(mainOf(html)).toContain("<dt>Número</dt><dd>NFC-e 12</dd>");
    for (const absent of ["<dt>Emitida em</dt>", "<dt>Protocolo</dt>"]) expect(mainOf(html)).not.toContain(absent);
  });

  it("quem só consulta vê os arquivos, mas não emite nem cancela", () => {
    const issued = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()) }), { canWrite: false });
    expect(issued).toContain("Ver PDF");
    expect(issued).not.toContain("Cancelar nota");
    const pending = accountCard(account(), { canWrite: false });
    expect(pending).not.toContain(">Emitir nota de consumo<");
    expect(pending).not.toContain("CPF na nota <small>");
    expect(pending).toContain("Emitir a nota exige um administrador");
  });

  it("em processamento só consulta o resultado; rejeitada mostra o motivo e permite tentar de novo", () => {
    const processing = accountCard(account({ state: "processing", document: normalizeNoteDocument(rawDocument({ status: "unknown" })) }));
    expect(processing).toContain("Consultar resultado");
    expect(processing).not.toContain(">Emitir nota de consumo<");
    expect(processing).not.toContain("Ver PDF");
    // Aguardando resposta: a consulta ganha destaque (botão cheio) e fica fora da barra de ações e de "Detalhes".
    expect(processing).toContain(">Aguardando resposta<");
    expect(mainOf(processing)).toMatch(/<div class="[^"]*awaiting[^"]*" role="note">.*<button type="button" class="[^"]*_button_[^"]*"[^>]*>.*Consultar resultado<\/button>/);
    expect(actionBarOf(processing)).not.toContain("Consultar resultado");
    expect(actionBarOf(processing)).toContain("Aguardando a resposta da nota.");
    const rejected = accountCard(account({ state: "rejected", document: normalizeNoteDocument(rawDocument({ status: "rejected",
      rejectionCode: "999", rejectionMessage: "CPF do consumidor inválido" })) }));
    expect(rejected).toContain("A última tentativa foi recusada e a nota não foi emitida: CPF do consumidor inválido");
    expect(rejected).toContain(">Emitir nota de consumo<");
    expect(rejected).toContain("Código da recusa");
  });

  it("cancelada: mostra o motivo, mantém os arquivos e permite emitir outra", () => {
    const html = accountCard(account({ state: "cancelled", document: normalizeNoteDocument(rawDocument({ status: "cancelled",
      cancelledAt: "2026-11-21T12:00:00Z", cancellationReason: "Nota emitida com o CPF errado" })) }));
    for (const text of ["Cancelada", "Motivo: Nota emitida com o CPF errado", "Baixar XML", "Emitir nova nota de consumo"]) expect(html).toContain(text);
    expect(html).not.toContain("Cancelar nota");
    expect(barButtons(html)).toEqual(["Emitir nova nota de consumo", "Ver PDF", "Baixar XML"]);
    // Os dados que continuam no cartão são os da nota cancelada, e o cartão diz isso.
    expect(mainOf(html)).toMatch(/Nota cancelada<\/p><dl[^>]*><div><dt>Número<\/dt><dd>NFC-e 12<\/dd>/);
    expect(html).toMatch(/<summary>Detalhes<\/summary>.*Baixar XML do cancelamento/);
    expect(mainOf(html)).not.toContain("Baixar XML do cancelamento");
  });

  it("desabilita as ações durante o envio", () => {
    const html = accountCard(account(), { busy: true });
    expect(buttonDisabled(html, "Emitir nota")).toBe(true);
    const issued = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()) }), { busy: true });
    expect(buttonDisabled(issued, "Cancelar nota")).toBe(true);
  });

  it("REPRODUZ O ACHADO 2: nota emitida no ambiente de teste aparece como 'Teste', nunca como 'Emitida' em verde", () => {
    const data = normalizeReservationNotesPanel({ ok: true, lodging: { state: "pending", amountCents: 150000 }, consumption: { environment: "homologation", state: "issued",
      accounts: [{ accountId: ACCOUNT, label: "Suíte 03", state: "issued", preview: rawPreview({ environment: "homologation" }), document: rawDocument({ environment: "homologation" }) }] } })!;
    const html = accountCard(data.consumption.accounts[0], { test: true });
    expect(html).toContain(">Teste<");
    expect(html).toContain('data-test="true"');
    expect(html).toContain("Nota de teste — sem valor fiscal");
    expect(html).not.toContain(">Emitida<");
    expect(html).not.toContain('data-tone="success"');
    const card = consumptionCard(data.consumption, data.lodging);
    expect(card).not.toContain(">Emitida<");
    // O estado "test" vindo pronto da rota tem o mesmo tratamento.
    expect(accountCard(account({ state: "test", document: normalizeNoteDocument(rawDocument({ environment: "homologation" })) }))).toContain(">Teste<");
  });

  it("REPRODUZ O ACHADO 4: conta ainda não paga aparece como 'Aguardando pagamento da conta', sem botão de emitir", () => {
    const html = accountCard(account({ state: "awaiting_payment", preview: normalizeNotePreview(rawPreview({ canIssue: false,
      blocks: [{ code: "ACCOUNT_NOT_PAID", message: "A conta ainda não foi paga." }] })) }));
    expect(html).toContain(">Aguardando pagamento da conta<");
    expect(html).toContain("A conta ainda não foi paga.");
    for (const absent of [">Pendente<", ">Emitir nota de consumo<", "Emitir nova nota de consumo"]) expect(html).not.toContain(absent);
    expect(accountCard(account({ state: "awaiting_payment" }))).toContain("A nota de consumo só pode ser emitida depois do pagamento.");
  });

  it("só nota de hospedagem ANTIGA segura o consumo ('Incluído na hospedagem (nota antiga)', sem emissão); o ajustado à mão fica pendente com o motivo e o caminho", () => {
    const old = accountCard(account({ state: "included_in_lodging", preview: normalizeNotePreview(rawPreview({ canIssue: false,
      blocks: [{ code: "INCLUDED_IN_LODGING", message: "Incluído na hospedagem (nota antiga): este consumo já saiu na nota de hospedagem nº 42." }] })) }));
    expect(old).toContain(">Incluído na hospedagem (nota antiga)<");
    expect((old.match(/este consumo já saiu na nota de hospedagem nº 42\./g) ?? [])).toHaveLength(1);
    expect(old).not.toMatch(/>Emitir nota/);
    const plainIncluded = accountCard(account({ state: "included_in_lodging" }));
    expect(plainIncluded).toContain("Incluído na hospedagem (nota antiga). Este consumo já saiu na nota de hospedagem; não há nota de consumo a emitir.");
    expect(plainIncluded).not.toMatch(/>Emitir nota/);
    // Valor ajustado à mão: Pendente, a frase do motivo uma vez só, o link para corrigir e o botão desabilitado.
    const adjusted = accountCard(account({ state: "pending", routeMessage: "O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens.",
      routeHref: "/gestao/reservas/R1", serverActions: { issue: false },
      preview: normalizeNotePreview(rawPreview({ canIssue: false, blocks: [{ code: "LOCAL_ADJUSTMENT", message: "O valor foi ajustado à mão e não bate com os produtos. Desfaça o ajuste ou corrija os itens. Os itens desta conta foram corrigidos na reserva." }] })) }));
    expect(adjusted).toContain(">Pendente<");
    expect((adjusted.match(/O valor foi ajustado à mão e não bate com os produtos/g) ?? [])).toHaveLength(1);
    expect(adjusted).toContain('href="/gestao/reservas/R1#consumos"');
    expect(buttonDisabled(adjusted, "Emitir nota de consumo")).toBe(true);
    expect(adjusted).not.toContain("sai na nota de hospedagem");
    // Consumo lançado à mão sem os produtos: Pendente, com a instrução do aplicativo de consumo e o caminho para o lançamento.
    const manual = accountCard(account({ state: "pending", source: "manual", label: "Consumo lançado à mão: Vinho", serverActions: { issue: false },
      routeMessage: "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio.",
      routeHref: "/gestao/reservas/R1",
      preview: normalizeNotePreview(rawPreview({ source: "manual", items: [], canIssue: false, manualItemsRequired: true,
        blocks: [{ code: "MANUAL_ITEMS_REQUIRED", message: "Consumo lançado sem os produtos. Para emitir a nota de consumo, edite este consumo e escolha os produtos do cardápio." }] })) }));
    expect(manual).toContain(">Pendente<");
    expect((manual.match(/edite este consumo e escolha os produtos do cardápio/g) ?? [])).toHaveLength(1);
    expect(manual).toContain("Ver o lançamento à mão na reserva");
    expect(manual).not.toContain("Informar produtos");
    expect(buttonDisabled(manual, "Emitir nota de consumo")).toBe(true);
  });

  it("no ambiente de teste, consumo pendente ou de nota antiga ainda pode receber nota de TESTE, só se o servidor liberar", () => {
    const included = (environment: string, actions: { issue?: boolean }) => account({ state: "included_in_lodging",
      preview: normalizeNotePreview(rawPreview({ environment })), serverActions: actions });
    const pendingTest = accountCard(account({ state: "pending", routeMessage: "A nota de consumo está em teste", routeHref: "/gestao/fiscal/situacao",
      preview: normalizeNotePreview(rawPreview({ environment: "homologation" })), serverActions: { issue: true } }), { test: true });
    expect(pendingTest).toContain(">Emitir nota de teste<");
    expect(pendingTest).toContain("Ver em Fiscal &gt; Situação");
    const test = accountCard(included("homologation", { issue: true }), { test: true });
    expect(test).toContain(">Incluído na hospedagem (nota antiga)<");
    expect(test).toContain(">Emitir nota de teste<");
    expect(buttonDisabled(test, "Emitir nota de teste")).toBe(false);
    expect(test).toContain("Nota de teste: ela não tem valor fiscal e não muda a nota de hospedagem.");
    // Em produção, ou sem a liberação explícita do servidor, não existe botão.
    for (const html of [accountCard(included("production", { issue: true })), accountCard(included("homologation", {})), accountCard(included("homologation", { issue: false }))])
      expect(html).not.toMatch(/>Emitir nota/);
    expect(accountCard(included("homologation", { issue: true }), { canWrite: false })).not.toMatch(/>Emitir nota/);
  });

  it("REPRODUZ O ACHADO 11: conta que mudou depois da nota emitida mostra o aviso mesmo com o estado 'Emitida'", () => {
    const html = accountCard(account({ state: "issued", document: normalizeNoteDocument(rawDocument()), preview: normalizeNotePreview(rawPreview({ canIssue: false,
      blocks: [{ code: "ACCOUNT_CHANGED", message: "A conta mudou depois que a nota foi emitida." }] })) }));
    expect(html).toContain(">Emitida<");
    expect(html).toContain("<strong>Atenção:</strong> A conta mudou depois que a nota foi emitida.");
  });

  it("REPRODUZ O ACHADO 32: nota emitida ganha 'Consultar resultado' quando o servidor pede (cancelamento sem resposta)", () => {
    const issued = account({ state: "issued", document: normalizeNoteDocument(rawDocument()), serverActions: { query: true, cancel: true, download: true } });
    const html = accountCard(issued);
    expect(html).toContain("Consultar resultado</button>");
    expect(html).toContain("Não emite nem cancela nada");
    // Fica dentro de "Detalhes", sem destaque: a barra de ações continua só com PDF, XML e cancelar.
    expect(mainOf(html)).not.toContain("Consultar resultado");
    expect(html).toMatch(/<summary>Detalhes<\/summary>.*<button type="button" class="[^"]*ghost[^"]*"[^>]*>.*Consultar resultado<\/button>/);
    expect(barButtons(html)).toEqual(["Ver PDF", "Baixar XML", "Cancelar nota"]);
    expect(accountCard(account({ ...issued, serverActions: { query: false, cancel: true } }))).not.toContain("Consultar resultado");
    expect(accountCard(issued, { canWrite: false })).not.toContain("Consultar resultado");
  });

  it("O CASO DO CANCELAMENTO SEM RESPOSTA: a frase manda usar 'Consultar resultado', e o botão está à vista junto dela, fora de 'Detalhes'", () => {
    // O dono cancela a nota, a SEFAZ não responde: a rota devolve CANCEL_UNCERTAIN e a nota continua emitida.
    const issued = account({ state: "issued", document: normalizeNoteDocument(rawDocument()), serverActions: { query: true, cancel: true, download: true } });
    const feedback = { tone: "danger" as const, message: NFCE_ERROR_MESSAGES.CANCEL_UNCERTAIN };
    const html = accountCard(issued, { feedback });
    const main = mainOf(html);
    expect(main).toContain("Não foi possível confirmar o cancelamento. A nota continua como emitida; use \"Consultar resultado\" para conferir.".replace(/"/g, "&quot;"));
    // O botão com esse nome aparece sem abrir nada, em destaque, logo depois da frase e antes de "Detalhes".
    expect(main).toMatch(/data-tone="danger"[^>]*>.*use &quot;Consultar resultado&quot; para conferir\..*<div class="[^"]*awaiting[^"]*" role="note"><p>A consulta só confere a situação desta nota na SEFAZ\. Não emite nem cancela nada\.<\/p><button type="button" class="[^"]*_button_[^"]*"[^>]*>.*Consultar resultado<\/button>/);
    expect(html.indexOf("Consultar resultado</button>")).toBeLessThan(html.indexOf("<summary>Detalhes</summary>"));
    // Um botão só: ele sai de "Detalhes" enquanto está em destaque. A barra de ações continua igual.
    expect((html.match(/Consultar resultado<\/button>/g) ?? [])).toHaveLength(1);
    expect(barButtons(html)).toEqual(["Ver PDF", "Baixar XML", "Cancelar nota"]);
    // Vale para qualquer frase de aviso (a nota ficou sem confirmação) e desabilita durante a consulta.
    expect(mainOf(accountCard(issued, { feedback: { tone: "pending", message: NFCE_ERROR_MESSAGES.NFCE_UNCERTAIN } }))).toContain("Consultar resultado</button>");
    expect(buttonDisabled(accountCard(issued, { feedback, busy: true }), "Consultando…")).toBe(true);
    // Ação que deu certo, ou nenhuma ação: o botão continua guardado em "Detalhes".
    expect(mainOf(accountCard(issued, { feedback: { tone: "success", message: "Nota de consumo nº 12 emitida." } }))).not.toContain("Consultar resultado</button>");
    expect(mainOf(accountCard(issued))).not.toContain("Consultar resultado");
    // Sem a consulta liberada (quem só consulta, ou o servidor não oferece) a frase aparece, mas não há botão a mostrar.
    expect(accountCard(issued, { feedback, canWrite: false })).not.toContain("Consultar resultado</button>");
    expect(accountCard(account({ ...issued, serverActions: { query: false, cancel: true } }), { feedback })).not.toContain("Consultar resultado</button>");
  });

  it("nota recusada: a frase da recusa não manda consultar, então 'Conferir a recusa na SEFAZ' continua em 'Detalhes'; emitir de novo continua na barra", () => {
    const rejected = account({ state: "rejected", document: normalizeNoteDocument(rawDocument({ status: "rejected", rejectionMessage: "Rejeição sintética." })),
      serverActions: { issue: true, query: true } });
    const html = accountCard(rejected, { feedback: { tone: "danger", message: "A nota foi recusada: Rejeição sintética." } });
    expect(mainOf(html)).not.toContain("Conferir a recusa na SEFAZ");
    expect((html.match(/Conferir a recusa na SEFAZ<\/button>/g) ?? [])).toHaveLength(1);
    expect(barButtons(html)).toEqual(["Emitir nota de consumo"]);
    // Frase de erro que não fala em consultar (ex.: falha de rede ao cancelar sem incerteza) também deixa o botão guardado.
    const issued = account({ state: "issued", document: normalizeNoteDocument(rawDocument()), serverActions: { query: true, cancel: true, download: true } });
    expect(mainOf(accountCard(issued, { feedback: { tone: "danger", message: "Não foi possível cancelar agora. Nada mudou." } }))).not.toContain("Consultar resultado</button>");
    // "Consulte de novo em alguns minutos" também pede a consulta.
    expect(mainOf(accountCard(issued, { feedback: { tone: "pending", message: NFCE_ERROR_MESSAGES.QUERY_PENDING } }))).toContain("Consultar resultado</button>");
  });

  it("sem prévia não há emissão: mostra o motivo da rota e pede para atualizar", () => {
    const html = accountCard(account({ preview: null }));
    expect(html).toContain("Não foi possível montar a prévia desta conta agora");
    expect(html).not.toContain(">Emitir nota de consumo<");
    const explained = accountCard(account({ preview: null, previewError: "Não foi possível ler a conta de consumo agora." }));
    expect(explained).toContain("Não foi possível ler a conta de consumo agora. Atualize para tentar de novo; nada foi enviado.");
  });

  it("nota recusada que o servidor ainda quer conferir ganha a consulta como ação secundária", () => {
    const rejected = account({ state: "rejected", document: normalizeNoteDocument(rawDocument({ status: "rejected", rejectionMessage: "CPF inválido." })),
      serverActions: { issue: true, query: true } });
    const html = accountCard(rejected);
    expect(html).toContain("Conferir a recusa na SEFAZ");
    expect(mainOf(html)).not.toContain("Conferir a recusa na SEFAZ");
    expect(html).toContain(">Emitir nota de consumo<");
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
    expect(html).not.toContain(">Emitir nota de consumo<");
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
    expect(empty).toContain("Sem consumo nesta reserva");
    expect(empty).toContain("Não há nota de consumo a emitir");
    // O cartão vazio termina igual aos outros: com a barra de ações, dizendo que não há o que fazer.
    expect(actionBarOf(empty)).toContain("Nenhuma ação para esta nota agora.");
    expect(empty).not.toContain("<button");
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
    expect((html.match(/>Emitir nota de consumo</g) ?? [])).toHaveLength(1);
    expect((html.match(/>Cancelar nota</g) ?? [])).toHaveLength(1);
    // Com mais de uma conta, cada uma mostra a sua situação e tem a sua barra de ações; a frase do que entra na nota aparece uma vez.
    expect(html).toContain(">Emitida<");
    expect((html.match(/<footer/g) ?? []).filter(Boolean).length).toBeGreaterThanOrEqual(2);
    expect((html.match(/Cada conta de consumo paga recebe a sua própria nota\./g) ?? [])).toHaveLength(1);
  });

  it("alerta quando a nota de hospedagem antiga já incluiu o consumo", () => {
    const html = consumptionCard(consumption([account()]), { state: "issued", scope: "total" });
    // REPRODUZ O ACHADO 28: não é só um aviso — a nota de consumo fica bloqueada para não cobrar imposto duas vezes.
    expect(html).toContain(">Incluído na hospedagem (nota antiga)<");
    expect(html).toContain("o consumo desta reserva já saiu na nota de hospedagem.");
    expect(html).toContain("Se essa nota de hospedagem for cancelada, o consumo volta a ficar pendente e a nota de consumo pode ser emitida.");
    expect(html).not.toContain(">Emitir nota de consumo<");
    // Nota de hospedagem ainda em envio com o consumo junto também bloqueia; cancelada ou só de hospedagem, não.
    expect(consumptionCard(consumption([account()]), { state: "processing", status: "unknown", scope: "total" })).not.toContain(">Emitir nota de consumo<");
    expect(consumptionCard(consumption([account()]), { state: "cancelled", status: "cancelled", scope: "total" })).toContain(">Emitir nota de consumo<");
    const separate = consumptionCard(consumption([account()]), { state: "issued", scope: "lodging_only" });
    expect(separate).toContain(">Emitir nota de consumo<");
    expect(separate).not.toContain("já saiu na nota de hospedagem");
    // No ambiente de teste a nota de consumo sai só como teste e não mexe na nota de hospedagem.
    expect(consumptionCard(consumption([account()], { environment: "homologation" }), { state: "issued", scope: "total" })).toContain(">Emitir nota de consumo<");
  });

  it("com estado real e uma nota de teste ao lado, avisa que a nota de teste não conta como emitida", () => {
    const html = consumptionCard(consumption([account()], { hasTestNote: true }));
    expect(html).toContain(">Pendente<");
    expect(html).toContain("Há nota de teste para este consumo.");
    expect(html).toContain("não conta como nota emitida");
    expect(consumptionCard(consumption([account()]))).not.toContain("Há nota de teste para este consumo.");
    const read = normalizeReservationNotesPanel({ ok: true, lodging: { state: "pending" }, consumption: { environment: "production", hasTestNote: true, accounts: [] } })!;
    expect(read.consumption.hasTestNote).toBe(true);
  });

  it("O CASO DO DONO: nota de verdade emitida, com nota de teste antiga na mesma conta, não mostra nenhum sinal de teste", () => {
    // É o que a rota devolve em produção: o estado real, a nota de produção no cartão e hasTestNote=false.
    const data = normalizeReservationNotesPanel({ ok: true, canIssue: true, lodging: { state: "pending", amountCents: 150000 },
      consumption: { environment: "production", testMode: false, nfceProduction: true, state: "issued", hasTestNote: false,
        accounts: [{ accountId: ACCOUNT, suiteLabel: "Suíte 03", state: "issued", hasTestNote: false, preview: rawPreview({ canIssue: false }), document: rawDocument(),
          actions: { issue: false, query: true, cancel: true, download: true } }] } })!;
    const html = consumptionCard(data.consumption, data.lodging);
    expect(html).toContain(">Emitida<");
    expect(html).toContain("Nota oficial, com validade fiscal");
    expect(mainOf(html)).toMatch(/<dt>Protocolo<\/dt><dd[^>]*>123456789012345<\/dd>/);
    // Uma conta só: a situação aparece uma vez, no selo grande do cabeçalho do cartão.
    expect((html.match(/>Emitida</g) ?? [])).toHaveLength(1);
    expect(html).toMatch(/data-size="large"[^>]*><i aria-hidden="true"><\/i>Emitida</);
    for (const absent of ["Há nota de teste", "Nota de teste", ">Teste<", "TESTE", 'data-test="true"', "sem valor fiscal", "não conta como nota emitida"])
      expect(html).not.toContain(absent);
    // "Teste" só aparece em "Detalhes > Tipo" quando a própria nota é de teste; a nota de verdade não ganha linha de ambiente.
    expect(html).not.toMatch(/<dt>Ambiente<\/dt>|<dt>Tipo<\/dt>|Produção/);
  });

  it("diz o que entra na nota de consumo (todo o consumo); desligada ou em teste, diz que o consumo fica pendente", () => {
    const html = consumptionCard(consumption([account()], { nfceProduction: true }));
    expect(html).toContain("Nota de consumo (NFC-e): todo o consumo do bar e do frigobar. Cada conta de consumo paga recebe a sua própria nota.");
    expect(html).not.toContain("fica pendente");
    // Nota de consumo DESLIGADA ou em teste: o consumo fica pendente, com o motivo e o caminho; nunca vai para a nota de hospedagem.
    const off = consumptionCard(consumption([account({ state: "pending", routeMessage: "A nota de consumo está desligada", routeHref: "/gestao/fiscal/situacao",
      serverActions: { issue: false }, preview: normalizeNotePreview(rawPreview({ canIssue: false, blocks: [{ code: "ISSUANCE_DISABLED", message: "A nota de consumo está desligada. O consumo fica pendente até ela ser ligada no servidor." }] })) })],
    { nfceProduction: false }));
    expect(off).toContain("Enquanto ela não está ligada de verdade, o consumo fica pendente.");
    expect(off).toContain("A nota de consumo está desligada.");
    expect(off).toContain("Ver em Fiscal &gt; Situação");
    expect(off).toContain(">Pendente<");
    expect(off).not.toContain("sai na nota de hospedagem");
    for (const extra of [{ environment: "homologation" as const, nfceProduction: false }, { nfceProduction: null }, {}])
      expect(consumptionCard(consumption([account()], extra))).not.toContain("sai na nota de hospedagem");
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
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/aria-hidden="true"><span data-shape="amount">/);
    // Leitura que falhou: o cartão diz isso no lugar do desenho de "carregando", e continua sem nenhuma ação.
    const failed = renderToStaticMarkup(<NoteCardPlaceholder kind="lodging" state="issued" error/>);
    expect(failed).toContain("Não foi possível carregar esta nota");
    expect(failed).toContain("Última situação lida: Nota de hospedagem emitida.");
    expect(failed).toContain('aria-busy="false"');
    expect(failed).not.toContain("data-shape");
    expect(failed).not.toContain("<button");
  });

  it("o painel abre com os dois cartões e os selos iniciais antes de consultar a rota", () => {
    const html = plain(renderToStaticMarkup(<ReservationNotesPanel reference="R1" checkoutPassed
      initial={{ lodging: { state: "issued", number: "321" }, consumption: { state: "pending", count: 1, issuedCount: 0, pendingCount: 1, hasTestNote: false } }}/>));
    for (const text of ['id="notas"', "Hospedagem e consumo", "Nota de hospedagem (NFS-e)", "Nota de consumo (NFC-e)", "Emitida", "Pendente", "Atualizar",
      "cada nota só sai depois que você confirma"]) expect(html).toContain(text);
    // A regra das duas notas vale sempre; sem saber se a nota de consumo está ligada, o cabeçalho não diz nada sobre isso.
    expect(html).toContain("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva. Nota de consumo (NFC-e): todo o consumo do bar e do frigobar. Nada é emitido sozinho");
    expect(html).not.toContain("ainda não está ligada");
    expect(html).not.toMatch(/>Emitir nota( de consumo)?</);
    // A confirmação só existe depois do clique.
    expect(html).not.toContain("Emitir nota de hospedagem");
  });

  it("o cabeçalho do painel só afirma a regra das duas notas com a nota de consumo ligada de verdade", () => {
    const header = (nfceProduction?: boolean | null) => plain(renderToStaticMarkup(<ReservationNotesPanel reference="R1" checkoutPassed nfceProduction={nfceProduction}
      initial={{ lodging: { state: "pending" }, consumption: { state: "pending", count: 1, issuedCount: 0, pendingCount: 1, hasTestNote: false } }}/>));
    // Produção ligada (o que a página da reserva já leu): a regra aparece desde o primeiro desenho, sem trocar de texto depois.
    const rule = "Nota de hospedagem (NFS-e): diárias + extras lançados na reserva. Nota de consumo (NFC-e): todo o consumo do bar e do frigobar.";
    expect(header(true)).toContain(`${rule} Nada é emitido sozinho`);
    // Desligada ou em teste: a mesma regra, e o aviso de que o consumo fica pendente (nunca vai para a nota de hospedagem).
    expect(header(false)).toContain(`${rule} A nota de consumo de verdade ainda não está ligada: o consumo fica pendente até ela ser ligada e não entra na nota de hospedagem.`);
    for (const value of [null, undefined]) {
      const html = header(value);
      expect(html).toContain(`${rule} Nada é emitido sozinho`);
      expect(html).not.toContain("ainda não está ligada");
    }
  });

  it("ENCAIXE COM A ROTA: antes do check-out a rota manda 'não se aplica' e o cartão mostra o mesmo nome do selo do topo", () => {
    // É o que getReservationNotesPanel devolve para uma estadia em andamento: not_applicable, eligible=false e o aviso do check-out.
    const fromRoute = lodging({ state: "not_applicable", eligible: false,
      blocks: [{ code: "CHECKOUT_REQUIRED", message: "A nota de hospedagem só pode ser emitida depois do check-out." }] });
    const early = lodgingCard(fromRoute, { checkoutPassed: false, stage: "hosted" });
    expect(early).toContain(">Após o check-out<");
    expect(early).not.toContain(">Não se aplica<");
    expect(early).not.toContain(">Pendente<");
    expect(early).toContain("A nota de hospedagem só pode ser emitida depois do check-out.");
    expect(early).not.toContain(">Emitir nota<");
    // Reserva cancelada continua 'Não se aplica', também no cartão.
    const cancelled = lodgingCard(lodging({ state: "not_applicable", eligible: false, amountCents: null,
      blocks: [{ code: "NOT_APPLICABLE", message: "Reserva cancelada: não há nota de hospedagem a emitir." }] }), { checkoutPassed: false, stage: "canceled" });
    expect(cancelled).toContain(">Não se aplica<");
    expect(cancelled).toContain("Reserva cancelada: não há nota de hospedagem a emitir.");
    expect(cancelled).not.toContain(">Emitir nota<");
  });

  it("os selos iniciais do painel seguem a mesma regra dos selos do topo", () => {
    const initial = { lodging: { state: "pending" as const }, consumption: { state: "issued" as const, count: 1, issuedCount: 1, pendingCount: 0, hasTestNote: false } };
    // Leitura antiga, que ainda não informava hasTestNote: quem decide é o ambiente lido.
    const legacy = { lodging: initial.lodging, consumption: { state: "issued", count: 1, issuedCount: 1, pendingCount: 0 } } as unknown as typeof initial;
    const early = plain(renderToStaticMarkup(<ReservationNotesPanel reference="R1" checkoutPassed={false} stage="hosted" environment="homologation" initial={legacy}/>));
    expect(early).toContain(">Após o check-out<");
    expect(early).toContain(">Teste<");
    expect(early).not.toContain(">Emitida<");
    const cancelled = plain(renderToStaticMarkup(<ReservationNotesPanel reference="R1" checkoutPassed stage="canceled" environment="production" initial={initial}/>));
    expect(cancelled).toContain(">Não se aplica<");
    expect(cancelled).toContain(">Emitida<");
  });

  it("a resposta inteira da rota vira os dois cartões lado a lado", () => {
    const data = normalizeReservationNotesPanel({ ok: true, canWrite: true, lodging: { state: "pending", revision: 0, amountCents: 150000, eligible: true, configured: true },
      consumption: { environment: "production", accounts: [{ accountId: ACCOUNT, label: "Suíte 03", state: "pending", preview: rawPreview() }] } })!;
    expect(lodgingCard(data.lodging)).toContain(">Emitir nota<");
    expect(consumptionCard(data.consumption, data.lodging)).toContain(">Emitir nota de consumo<");
  });
});

describe("os dois cartões ficam alinhados mesmo com aviso da reserva no consumo", () => {
  it("o aviso fica dentro da primeira folha, depois do valor e de quem recebe, como no cartão de hospedagem", () => {
    const html = consumptionCard(consumption([account()], { blocks: [{ code: "SOURCE_UNAVAILABLE", message: "AVISO-DA-RESERVA" }] }));
    // Entre o cabeçalho do cartão e a primeira folha não há nada: a folha começa na mesma altura da folha da hospedagem.
    expect(html).toMatch(/<\/header><section class="[^"]*sheet[^"]*"/);
    const at = html.indexOf("AVISO-DA-RESERVA");
    expect(at).toBeGreaterThan(html.indexOf("Valor da nota"));
    expect(at).toBeGreaterThan(html.indexOf("Quem recebe a nota"));
    // Só uma vez, mesmo com duas contas.
    const two = consumptionCard(consumption([account(), account({ accountId: "55555555-5555-4555-8555-555555555555", label: "Suíte 04" })],
      { blocks: [{ code: "SOURCE_UNAVAILABLE", message: "AVISO-DA-RESERVA" }] }));
    expect(two.split("AVISO-DA-RESERVA").length).toBe(2);
    // Sem conta nenhuma, o aviso também fica dentro da folha.
    expect(consumptionCard(consumption([], { blocks: [{ code: "SOURCE_UNAVAILABLE", message: "AVISO-DA-RESERVA" }] }))).toMatch(/<\/header><div class="[^"]*sheet[^"]*">.*AVISO-DA-RESERVA/);
  });
});

describe("notas de hospedagem canceladas antes da nota de agora", () => {
  it("o PDF de cada nota cancelada continua no cartão, mesmo depois de uma nota nova", () => {
    const html = lodgingCard(lodging({ state: "issued", status: "issued", invoiceId: INVOICE, number: "330", cancelledNotes: [{ number: "316", cancelledAt: "2026-12-19T17:47:09Z" }] }));
    expect(html).toContain("PDF da NFS-e 316 (cancelada)");
    expect(lodgingCard(lodging({ state: "pending", status: "draft", invoiceId: INVOICE, cancelledNotes: [{ number: "316", cancelledAt: null }] }))).toContain("PDF da NFS-e 316 (cancelada)");
    // Sem a linha da nota, ou com arquivos indisponíveis, não há de onde abrir o PDF.
    expect(lodgingCard(lodging({ cancelledNotes: [{ number: "316", cancelledAt: null }] }))).not.toContain("PDF da NFS-e 316");
    expect(lodgingCard(lodging({ invoiceId: INVOICE, filesAvailable: false, cancelledNotes: [{ number: "316", cancelledAt: null }] }))).not.toContain("PDF da NFS-e 316");
  });
});
