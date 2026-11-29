import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  consumptionFeedback, feedbackForState, normalizeNotePreview, parseConsumerCpf, type ConsumptionAccountPanel,
} from "@/gestao/components/reservations/reservation-notes-model";
import DefaultNoteIssueDialog, {
  AccountChoiceContent, ConsumptionConfirmContent, LodgingConfirmContent, NoteIssueDialog, NotReadyContent, ResultContent, paymentDay,
} from "./note-issue-dialog";

// Valores fictícios: ids sintéticos, CPF e CNPJ de exemplo com dígitos válidos.
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "44444444-4444-4444-8444-444444444444";
const plain = (html: string) => html.replace(/\s/g, " ").replace(/&nbsp;/g, " ");
const nothing = () => undefined;
const EMPTY = { document: "", name: "", email: "" };

const account = (extra: Record<string, unknown> = {}, id = ACCOUNT, label = "Suíte 03"): ConsumptionAccountPanel => ({ accountId: id, label, state: "pending", document: null,
  preview: normalizeNotePreview({ accountId: id, environment: "production", suiteLabel: label, accountVersion: 3, itemsHash: "a".repeat(64),
    items: [{ lineNumber: 1, description: "Suco sintético", quantity: 2, unitPriceCents: 1500, totalCents: 3000, blocks: [] }],
    productsCents: 3000, serviceFeeCents: 300, serviceFeeMode: "excluded", amountCents: 3000, paidCents: 3300, payment: { label: "Pix" }, blocks: [], canIssue: true, ...extra }) });

const lodgingConfirm = (props: Partial<Parameters<typeof LodgingConfirmContent>[0]> = {}) =>
  plain(renderToStaticMarkup(<LodgingConfirmContent amountCents={100000} consumptionOutsideCents={null} recipient={EMPTY} busy={false} onRecipient={nothing} {...props}/>));
const consumptionConfirm = (props: Partial<Parameters<typeof ConsumptionConfirmContent>[0]> = {}) =>
  plain(renderToStaticMarkup(<ConsumptionConfirmContent account={account()} amountCents={3000} test={false} cpfInput="" cpf={parseConsumerCpf("")} busy={false} onCpf={nothing} {...props}/>));

describe("confirmação compartilhada de emissão (painel da reserva e seção Emitir notas)", () => {
  it("é o mesmo componente pelo nome e pela exportação padrão", () => {
    expect(DefaultNoteIssueDialog).toBe(NoteIssueDialog);
  });

  it("abre conferindo os valores da reserva: nada pode ser confirmado antes de reler", () => {
    for (const kind of ["lodging", "consumption"] as const) {
      const html = plain(renderToStaticMarkup(<NoteIssueDialog reference="R1" kind={kind} onDone={nothing}/>));
      expect(html).toContain(kind === "lodging" ? "Emitir nota de hospedagem" : "Emitir nota de consumo");
      expect(html).toContain("Conferindo os valores desta reserva…");
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain(">Fechar<");
      for (const absent of ["Emitir nota agora", "Você vai emitir", "<input"]) expect(html).not.toContain(absent);
    }
  });
});

describe("confirmação da nota de hospedagem", () => {
  it("mostra o valor que vai sair, para quem, e o que a pessoa declara ao confirmar", () => {
    const html = lodgingConfirm();
    expect(html).toContain("Você vai emitir uma nota fiscal de verdade de R$ 1.000,00, sem identificação de quem recebe.");
    for (const text of ["Identificar quem recebe a nota", "(opcional)", "CPF ou CNPJ", "Nome ou razão social", "E-mail",
      "não existe outra nota válida para esta estadia", "A nota não pode ser editada depois de emitida."]) expect(html).toContain(text);
    expect(html).not.toMatch(/tomador/i);
    expect(html).not.toContain('role="alert"');
    const named = lodgingConfirm({ recipient: { document: "11222333000181", name: "Empresa Sintética Ltda", email: "" } });
    expect(named).toContain("Você vai emitir uma nota fiscal de verdade de R$ 1.000,00 para Empresa Sintética Ltda (11.222.333/0001-81).");
    expect(named).toMatch(/<details[^>]*open=""/);
  });

  it("diz quanto de consumo fica fora da nota", () => {
    const outside = lodgingConfirm({ consumptionOutsideCents: 8450 });
    expect(outside).toContain("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva. O consumo do bar e do frigobar com nota própria (R$ 84,50, com a taxa de serviço) fica fora desta nota: "
      + "os produtos saem na nota de consumo de cada conta, que mostra como a taxa de serviço foi tratada.");
    // Nota só de hospedagem que leva algum consumo dentro (lançado ou ajustado à mão): a confirmação diz isso.
    const carried = lodgingConfirm({ carriesConsumption: true, consumptionOutsideCents: 8450 });
    expect(carried).toContain("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva + o consumo que sai nesta nota (lançado ou ajustado à mão na reserva, ou de conta sem nota de consumo).");
    expect(carried).toContain("fica fora desta nota");
    expect(lodgingConfirm({ carriesConsumption: true, consumptionOutsideCents: 0 })).not.toContain("fica fora desta nota");
    expect(lodgingConfirm({ consumptionOutsideCents: 0 })).not.toContain("fica fora desta nota");
    // Enquanto a nota de consumo de verdade não está ligada, a nota de hospedagem leva o consumo junto.
    const total = lodgingConfirm({ includesConsumption: true, consumptionOutsideCents: 8450 });
    expect(total).toContain("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva + consumo da estadia.");
    expect(total).not.toContain("fica fora desta nota");
  });

  it("mostra Hospedagem, Extras e Valor da nota antes de a pessoa confirmar", () => {
    const html = lodgingConfirm({ amountCents: 110000, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false } });
    expect(html).toContain('aria-label="O que compõe o valor da nota"');
    expect(html).toMatch(/<dt>Hospedagem<\/dt><dd>R\$ 950,00<\/dd>.*<dt>Extras<\/dt><dd>R\$ 150,00<\/dd>.*<div data-total="true"><dt>Valor da nota<\/dt><dd>R\$ 1\.100,00<\/dd>/);
    expect(html).toContain("Nota de hospedagem (NFS-e): diárias + extras lançados na reserva.");
    // Consumo lançado à mão: linha própria, e o total continua sendo o valor confirmado.
    const carried = lodgingConfirm({ amountCents: 114000, carriesConsumption: true, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 4000, combined: false } });
    expect(carried).toMatch(/<dt>Consumo que sai nesta nota<\/dt><dd>R\$ 40,00<\/dd>.*<dt>Valor da nota<\/dt><dd>R\$ 1\.140,00<\/dd>/);
    // Valor que mudou na confirmação (a composição lida não soma o valor novo) ou leitura sem composição: só a frase.
    expect(lodgingConfirm({ amountCents: 120000, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false } })).not.toContain("<dl");
    expect(lodgingConfirm()).not.toContain("<dl");
  });

  it("dados de quem recebe pela metade pedem correção em vez de sair sem identificação", () => {
    const html = lodgingConfirm({ recipient: { document: "123", name: "", email: "" } });
    expect(html).toContain("Confira o CPF ou CNPJ, o nome e o e-mail, ou deixe os três em branco.");
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("para quem você informar abaixo");
  });

  it("REPRODUZ O ACHADO 1: quando o valor muda, a confirmação reabre dizendo o valor novo, em destaque", () => {
    const html = lodgingConfirm({ amountCents: 108000, notice: "O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo." });
    expect(html).toMatch(/role="alert"><strong>O valor da nota mudou para R\$ 1\.080,00\. Confira e confirme de novo\.<\/strong>/);
    expect(html).toContain("Você vai emitir uma nota fiscal de verdade de R$ 1.080,00");
    expect(html).not.toContain("R$ 1.000,00");
  });

  it("mostra o motivo quando a nota não saiu e trava os campos durante o envio", () => {
    expect(lodgingConfirm({ error: "A emissão só é permitida depois do check-out." })).toMatch(/data-tone="danger" role="alert">A emissão só é permitida depois do check-out\./);
    expect((lodgingConfirm({ busy: true }).match(/<input[^>]*disabled=""/g) ?? [])).toHaveLength(3);
  });
});

describe("confirmação da nota de consumo", () => {
  it("mostra o valor, a conta, a taxa de serviço fora da nota, o CPF opcional e os itens", () => {
    const html = consumptionConfirm();
    expect(html).toContain("Você vai emitir uma nota fiscal de verdade de R$ 30,00 para consumidor sem CPF na nota.");
    for (const text of ["1 item da conta Suíte 03.", "Taxa de serviço (fora da nota): R$ 3,00.", "CPF na nota", "(opcional)",
      "Só preencha se o hóspede pedir o CPF na nota.", "Itens da nota", "Suco sintético"]) expect(html).toContain(text);
    expect(html).not.toContain("Nota de teste");
    const withCpf = consumptionConfirm({ cpfInput: "529.982.247-25", cpf: parseConsumerCpf("529.982.247-25") });
    expect(withCpf).toContain("para CPF 529.982.247-25.");
  });

  it("item de cortesia fica fora da nota e a confirmação avisa; também mostra quando a conta foi paga e o que a pessoa declara", () => {
    const html = consumptionConfirm({ account: account({ paidAt: "2026-11-20T15:00:00Z",
      courtesyItems: [{ description: "Água sintética", quantity: 1 }, { description: "Café sintético", quantity: 2 }] }) });
    expect(html).toContain("Cortesia (fora da nota): 1 x Água sintética");
    expect(html).toContain("Cortesia (fora da nota): 2 x Café sintético");
    expect(html).toContain("paga em 20/11/2026 (Pix)");
    expect(html).toContain("você declara que este consumo não saiu em outra nota");
    // Conta sem cortesia não ganha a lista; nota de teste não pede a declaração.
    const plainAccount = consumptionConfirm();
    expect(plainAccount).not.toContain("Cortesia");
    expect(consumptionConfirm({ test: true })).not.toContain("você declara que este consumo");
    // O dia do pagamento é o da pousada (UTC-3).
    expect(paymentDay("2026-12-01T02:30:00Z")).toBe("30/11/2026");
    expect(paymentDay(null)).toBeNull();
  });

  it("diz o que entra na nota de consumo e onde saem as diárias e os extras, só com a nota de consumo ligada de verdade", () => {
    const html = consumptionConfirm({ nfceProduction: true });
    expect(html).toContain("Nota de consumo (NFC-e): bar e frigobar do aplicativo. As diárias e os extras lançados na reserva saem na nota de hospedagem.");
    expect(html).not.toMatch(/\bquartos?\b/i);
    // Desligada, em teste ou sem a informação: a confirmação não afirma a regra (o consumo sai na nota de hospedagem).
    for (const props of [{}, { nfceProduction: false }, { nfceProduction: null }, { nfceProduction: false, test: true }, { nfceProduction: true, test: true }])
      expect(consumptionConfirm(props)).not.toContain("bar e frigobar do aplicativo");
  });

  it("CPF inválido avisa e não entra na frase", () => {
    const cpf = parseConsumerCpf("123");
    expect(cpf.ok).toBe(false);
    const html = consumptionConfirm({ cpfInput: "123", cpf });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("para o CPF que você informar abaixo");
    expect(html).toMatch(/role="alert"/);
  });

  it("REPRODUZ O ACHADO 2: no ambiente de teste a confirmação diz que é nota de teste, sem valor fiscal", () => {
    const html = consumptionConfirm({ test: true });
    expect(html).toContain("Você vai emitir uma nota de teste de R$ 30,00");
    expect(html).toContain("Nota de teste — sem valor fiscal");
    expect(html).not.toContain("de verdade");
  });

  it("conta que mudou reabre a confirmação com o aviso e o valor novo", () => {
    const html = consumptionConfirm({ account: account({ amountCents: 4500, productsCents: 4500 }), amountCents: 4500,
      notice: "O valor da nota mudou para R$ 45,00. Confira e confirme de novo." });
    expect(html).toMatch(/role="alert"><strong>O valor da nota mudou para R\$ 45,00\./);
    expect(html).toContain("Você vai emitir uma nota fiscal de verdade de R$ 45,00");
  });

  it("com mais de uma conta, pede a escolha: cada conta recebe a sua nota", () => {
    const html = plain(renderToStaticMarkup(<AccountChoiceContent message="Esta reserva tem mais de uma conta de consumo. Escolha a conta da nota."
      choices={[account(), account({ amountCents: 4500 }, OTHER, "Suíte 03 · conta 2")]} onChoose={nothing}/>));
    expect(html).toContain("Escolha a conta da nota.");
    expect((html.match(/<button/g) ?? [])).toHaveLength(2);
    expect(html).toContain("Suíte 03 · R$ 30,00");
    expect(html).toContain("Suíte 03 · conta 2 · R$ 45,00");
  });
});

describe("quando não há o que emitir e o resultado", () => {
  it("explica por que a nota não pode ser emitida, com o caminho para resolver, e diz que nada foi emitido", () => {
    const html = plain(renderToStaticMarkup(<NotReadyContent message="A nota de consumo ainda não pode ser emitida."
      blocks={[{ code: "PRODUCT_UNMAPPED", message: "Falta vincular o produto Suco sintético." }]}/>));
    expect(html).toContain("A nota de consumo ainda não pode ser emitida.");
    expect(html).toContain("Falta vincular o produto Suco sintético.");
    expect(html).toContain('href="/gestao/fiscal/produtos"');
    expect(html).toContain("Nada foi emitido.");
    expect(html).not.toContain("<button");
  });

  it("mostra o resultado com o tom certo; nota de teste emitida leva o aviso de teste", () => {
    const issued = plain(renderToStaticMarkup(<ResultContent feedback={feedbackForState("lodging", "issued")}/>));
    // Nota de verdade: verde, e a frase diz que ela vale.
    expect(issued).toMatch(/data-tone="success" role="status">Nota de hospedagem emitida\. Nota oficial, com validade fiscal\./);
    expect(issued).not.toContain("Nota de teste");
    const consumptionIssued = plain(renderToStaticMarkup(<ResultContent feedback={consumptionFeedback("issued", { serverMessage: "Nota de consumo nº 12 emitida." })}/>));
    expect(consumptionIssued).toMatch(/data-tone="success" role="status">Nota de consumo nº 12 emitida\. Nota oficial, com validade fiscal\./);
    // Nota de teste aceita: tom de aviso (nunca verde), frase que não diz "emitida" e o aviso de teste.
    const test = plain(renderToStaticMarkup(<ResultContent test feedback={{ tone: "pending", message: "Nota de teste registrada no ambiente de teste. Sem valor fiscal." }}/>));
    expect(test).toMatch(/data-tone="pending" role="status">Nota de teste registrada no ambiente de teste\. Sem valor fiscal\./);
    expect(test).not.toContain('data-tone="success"');
    expect(test).toContain("Nota de teste — sem valor fiscal");
    const refused = plain(renderToStaticMarkup(<ResultContent test feedback={{ tone: "danger", message: "Nota recusada." }}/>));
    expect(refused).toMatch(/data-tone="danger" role="alert">Nota recusada\./);
    expect(refused).not.toContain("Nota de teste — sem valor fiscal");
  });
});
