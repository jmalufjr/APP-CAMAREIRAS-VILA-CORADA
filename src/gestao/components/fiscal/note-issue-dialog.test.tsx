import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  consumptionFeedback, feedbackForState, normalizeNotePreview, type ConsumptionAccountPanel,
} from "@/gestao/components/reservations/reservation-notes-model";
import DefaultNoteIssueDialog, {
  AccountChoiceContent, ConsumptionConfirmContent, LodgingConfirmContent, LookupCard, NoteIssueDialog, NotReadyContent, RecipientFields, ResultContent, lodgingContentSentences, paymentDay,
} from "./note-issue-dialog";
import { CONSUMPTION_PHONE_NOTE, EMPTY_IDENTITY, LOOKUP_UNAVAILABLE_MESSAGE, checkIdentity, normalizeTaxIdLookup, type NoteIdentity, type TaxIdLookupState } from "./note-recipient";

// Valores fictícios: ids sintéticos, CPF e CNPJ de exemplo com dígitos válidos, nomes inventados.
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER = "44444444-4444-4444-8444-444444444444";
const CPF = "52998224725";
const CNPJ = "11222333000181";
const plain = (html: string) => html.replace(/\s/g, " ").replace(/&nbsp;/g, " ");
const nothing = () => undefined;
const identity = (extra: Partial<NoteIdentity> = {}): NoteIdentity => ({ ...EMPTY_IDENTITY, ...extra });
const COMPANY = identity({ document: "11.222.333/0001-81", name: "Empresa Sintética Ltda" });
const done = (digits: string, extra: Record<string, unknown> = {}): TaxIdLookupState =>
  ({ status: "done", digits, result: normalizeTaxIdLookup({ ok: true, kind: digits.length === 11 ? "cpf" : "cnpj", valid: true, message: "Dados encontrados. Confira.", ...extra }, digits)! });

const account = (extra: Record<string, unknown> = {}, id = ACCOUNT, label = "Suíte 03"): ConsumptionAccountPanel => ({ accountId: id, label, state: "pending", document: null,
  preview: normalizeNotePreview({ accountId: id, environment: "production", suiteLabel: label, accountVersion: 3, itemsHash: "a".repeat(64),
    items: [{ lineNumber: 1, description: "Suco sintético", quantity: 2, unitPriceCents: 1500, totalCents: 3000, blocks: [] }],
    productsCents: 3000, serviceFeeCents: 300, serviceFeeMode: "excluded", amountCents: 3000, paidCents: 3300, payment: { label: "Pix" }, blocks: [], canIssue: true, ...extra }) });

const lodgingConfirm = (props: Partial<Parameters<typeof LodgingConfirmContent>[0]> = {}) =>
  plain(renderToStaticMarkup(<LodgingConfirmContent amountCents={100000} consumptionOutsideCents={null} identity={EMPTY_IDENTITY} busy={false} onIdentity={nothing} {...props}/>));
const consumptionConfirm = (props: Partial<Parameters<typeof ConsumptionConfirmContent>[0]> = {}) =>
  plain(renderToStaticMarkup(<ConsumptionConfirmContent account={account()} amountCents={3000} test={false} identity={EMPTY_IDENTITY} busy={false} onIdentity={nothing} {...props}/>));
const fields = (kind: "lodging" | "consumption", value: NoteIdentity, lookup?: TaxIdLookupState, busy = false) =>
  plain(renderToStaticMarkup(<RecipientFields kind={kind} identity={value} check={checkIdentity(kind, value)} lookup={lookup} busy={busy} onIdentity={nothing}/>));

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

describe("campo único 'CPF ou CNPJ na nota', igual nas duas notas", () => {
  it("em branco: CPF/CNPJ, nome, telefone e e-mail sempre à vista; fora de uma reserva, a nota sai sem identificação", () => {
    for (const kind of ["lodging", "consumption"] as const) {
      const html = fields(kind, EMPTY_IDENTITY);
      expect(html).toContain("Quem recebe a nota");
      expect(html).toMatch(/CPF ou CNPJ na nota <small>\(opcional\)<\/small>/);
      expect(html).toContain("Em branco, a nota sai sem identificação.");
      expect((html.match(/<input/g) ?? [])).toHaveLength(4);
      expect(html).toContain("Nome na nota");
      expect(html).toMatch(/Telefone <small>\(opcional\)<\/small>/);
      expect(html).toMatch(/E-mail <small>\(opcional\)<\/small>/);
      expect(html).toContain('inputMode="numeric"');
      expect(html).toContain('aria-invalid="false"');
      expect(html).not.toContain('role="alert"');
      expect(html).not.toMatch(/tomador/i);
    }
  });

  it("nome, telefone e e-mail editáveis nas duas notas; na de consumo, o aviso de que o telefone não é impresso", () => {
    const lodging = fields("lodging", { ...COMPANY, phone: "(21) 99999-0000" });
    expect(lodging).toContain('value="11.222.333/0001-81"');
    expect(lodging).toMatch(/<label[^>]*>Nome na nota<\/label><input[^>]*maxLength="150"[^>]*value="Empresa Sintética Ltda"/);
    expect(lodging).toMatch(/<input[^>]*type="tel"[^>]*value="\(21\) 99999-0000"/);
    expect(lodging).toMatch(/E-mail <small>\(opcional\)<\/small>/);
    expect(lodging).not.toContain(CONSUMPTION_PHONE_NOTE);
    expect((lodging.match(/<input/g) ?? [])).toHaveLength(4);
    const consumption = fields("consumption", identity({ document: "529.982.247-25" }));
    expect(consumption).toMatch(/Nome na nota <small>\(opcional\)<\/small>/);
    expect(consumption).toContain('maxLength="60"');
    expect(consumption).toMatch(/E-mail <small>\(opcional\)<\/small>/);
    expect(consumption).toContain(CONSUMPTION_PHONE_NOTE);
    expect((consumption.match(/<input/g) ?? [])).toHaveLength(4);
    expect(consumption).not.toContain('role="alert"');
    // Telefone torto vira erro no próprio campo.
    const phone = fields("lodging", { ...COMPANY, phone: "123" });
    expect(phone).toMatch(/role="alert">Confira o telefone com DDD/);
  });

  it("número incompleto avisa sem acusar erro; número inválido mostra um erro simples; o nome continua à vista, sem erro", () => {
    const typing = fields("consumption", identity({ document: "529.982" }));
    expect(typing).toContain("Faltam números: CPF tem 11 e CNPJ tem 14.");
    expect(typing).not.toContain('role="alert"');
    expect(typing).toContain('aria-invalid="false"');
    expect(typing).toContain("Nome na nota");
    const wrong = fields("lodging", identity({ document: "529.982.247-26" }));
    expect(wrong).toMatch(/role="alert">CPF inválido\. Confira os números\. Se for CNPJ, continue digitando\./);
    expect(wrong).toContain('aria-invalid="true"');
    expect((wrong.match(/role="alert"/g) ?? [])).toHaveLength(1);
    expect(fields("lodging", identity({ document: "11.222.333/0001-82" }))).toMatch(/role="alert">CNPJ inválido\. Confira os números\./);
  });

  it("nota de hospedagem com CPF ou CNPJ pede o nome; enquanto a consulta busca, a falta do nome ainda não é erro", () => {
    const missing = fields("lodging", identity({ document: "11.222.333/0001-81" }));
    expect(missing).toMatch(/role="alert">Informe o nome de quem recebe a nota\./);
    const searching = fields("lodging", identity({ document: "11.222.333/0001-81" }), { status: "loading", digits: CNPJ });
    expect(searching).toContain("Buscando os dados…");
    expect(searching).toContain('placeholder="Buscando o nome…"');
    expect(searching).not.toContain('role="alert"');
    // Na nota de consumo com CPF o nome é opcional: nunca vira erro. Com CNPJ, o nome da empresa é obrigatório.
    expect(fields("consumption", identity({ document: "529.982.247-25" }))).not.toContain('role="alert"');
    const company = fields("consumption", identity({ document: "11.222.333/0001-81" }));
    expect(company).toMatch(/role="alert">Com CNPJ, escreva o nome da empresa\. Ou apague o CNPJ\./);
    expect(company).toMatch(/<label[^>]*>Nome na nota<\/label>/);
    expect(company).not.toMatch(/Nome na nota <small>/);
  });

  it("trava os campos durante o envio", () => {
    expect((fields("lodging", COMPANY, undefined, true).match(/<input[^>]*disabled=""/g) ?? [])).toHaveLength(4);
    expect((fields("consumption", EMPTY_IDENTITY, undefined, true).match(/<input[^>]*disabled=""/g) ?? [])).toHaveLength(4);
  });

  it("O CASO DO ACOMPANHANTE: com CPF o nome do titular nunca entra sozinho; o cartão diz 'CPF válido.' e oferece o botão com o nome", () => {
    const guest = done(CPF, { name: "Titular Sintético", source: "reserva", message: "CPF válido. Confira o nome." });
    for (const kind of ["consumption", "lodging"] as const) {
      const html = fields(kind, identity({ document: "529.982.247-25" }), guest);
      expect(html).toMatch(/<label[^>]*>Nome na nota[^<]*(<small>\(opcional\)<\/small>)?<\/label><input[^>]*value=""/);
      expect(html).toContain("<p>CPF válido.</p>");
      expect(html).toContain(">Usar o nome do hóspede (Titular Sintético)</button>");
      // Nunca em verde, nunca com o nome em destaque como se fosse o dono do CPF.
      expect(html).not.toContain('data-tone="ok"');
      expect(html).not.toContain("<strong>Titular Sintético</strong>");
      expect(html).not.toContain("<dd>Titular Sintético</dd>");
      // Depois de usar a sugestão, o botão some e o nome está no campo.
      const used = fields(kind, identity({ document: "529.982.247-25", name: "Titular Sintético", nameFromLookup: true }), guest);
      expect(used).toContain('value="Titular Sintético"');
      expect(used).not.toContain("Usar o nome do hóspede");
    }
    // Nota de consumo: o nome é opcional, então não há erro; nota de hospedagem: o nome continua obrigatório.
    expect(fields("consumption", identity({ document: "529.982.247-25" }), guest)).not.toContain('role="alert"');
    expect(fields("lodging", identity({ document: "529.982.247-25" }), guest)).toMatch(/role="alert">Informe o nome de quem recebe a nota\./);
  });

  it("na nota de consumo com CPF as frases da consulta não mandam preencher o nome; com CNPJ, e na de hospedagem, continuam pedindo", () => {
    const cpfDown: TaxIdLookupState = { status: "unavailable", digits: CPF, message: LOOKUP_UNAVAILABLE_MESSAGE };
    const consumption = fields("consumption", identity({ document: "529.982.247-25" }), cpfDown);
    expect(consumption).toContain("Não foi possível buscar os dados agora. Confira o nome, se quiser incluir.");
    expect(consumption).not.toContain("Preencha o nome");
    const cnpjDown: TaxIdLookupState = { status: "unavailable", digits: CNPJ, message: LOOKUP_UNAVAILABLE_MESSAGE };
    expect(fields("consumption", identity({ document: "11.222.333/0001-81" }), cnpjDown)).toContain("Não foi possível buscar os dados agora. Preencha o nome e siga.");
    expect(fields("lodging", identity({ document: "11.222.333/0001-81" }), cnpjDown)).toContain("Não foi possível buscar os dados agora. Preencha o nome e siga.");
  });

  it("razão social que não coube em 60 letras: a nota de consumo avisa abaixo do campo; nome com 1 letra é erro antes do clique", () => {
    const cut = fields("consumption", identity({ document: "11.222.333/0001-81", name: "E".repeat(60), nameFromLookup: true, nameCut: true }));
    expect(cut).toMatch(/aria-describedby="[^"]*-name-cut"/);
    expect(cut).toContain("Na nota de consumo cabem 60 letras; ajuste o nome se precisar.");
    expect(fields("consumption", identity({ document: "11.222.333/0001-81", name: "Empresa Sintética Ltda", nameFromLookup: true }))).not.toContain("cabem 60 letras");
    // A nota de hospedagem aceita 150 letras: nunca mostra o aviso.
    expect(fields("lodging", identity({ document: "11.222.333/0001-81", name: "E".repeat(60), nameCut: true }))).not.toContain("cabem 60 letras");
    const short = fields("consumption", identity({ document: "529.982.247-25", name: "J" }));
    expect(short).toMatch(/role="alert">Confira o nome do cliente: escreva pelo menos 2 letras, ou deixe o nome em branco\./);
    expect(short).toMatch(/<input[^>]*maxLength="60"[^>]*aria-invalid="true"/);
  });

  it("nota de consumo com CNPJ avisa, antes do envio, em uma frase curta; com CPF e na nota de hospedagem não há aviso", () => {
    const html = fields("consumption", COMPANY);
    expect(html).toMatch(/role="note">Nota de consumo para empresa: se a SEFAZ recusar, emita sem CNPJ\.<\/p>/);
    expect(html).not.toContain('role="alert"');
    // A confirmação mostra o mesmo aviso.
    expect(consumptionConfirm({ identity: COMPANY })).toContain("Nota de consumo para empresa: se a SEFAZ recusar, emita sem CNPJ.");
    expect(fields("consumption", identity({ document: "529.982.247-25" }))).not.toContain("Nota de consumo para empresa");
    expect(fields("lodging", COMPANY)).not.toContain("Nota de consumo para empresa");
    // CNPJ ainda pela metade ou inválido: o aviso espera o número valer.
    expect(fields("consumption", identity({ document: "11.222.333/0001" }))).not.toContain("Nota de consumo para empresa");
    expect(fields("consumption", identity({ document: "11.222.333/0001-82" }))).not.toContain("Nota de consumo para empresa");
  });
});

describe("cartãozinho com o resultado da consulta", () => {
  const card = (state: TaxIdLookupState) => plain(renderToStaticMarkup(<LookupCard lookup={state}/>));

  it("CNPJ ativo: razão social, nome fantasia, cidade e a situação em verde", () => {
    const html = card(done(CNPJ, { name: "Empresa Sintética Ltda", tradeName: "Sintética", registrationStatus: "ATIVA", registrationOk: true,
      city: "Cidade Exemplo", state: "CE", source: "receita", message: "Dados da Receita. Confira." }));
    expect(html).toContain('data-tone="ok"');
    expect(html).toContain("<strong>Empresa Sintética Ltda</strong>");
    expect(html).toContain("<dt>Nome fantasia</dt><dd>Sintética</dd>");
    expect(html).toContain("<dt>Cidade</dt><dd>Cidade Exemplo/CE</dd>");
    expect(html).toMatch(/data-ok="true"><i aria-hidden="true"><\/i>Situação: Ativa/);
    expect(html).toContain("Dados da Receita. Confira.");
    expect(html).toContain('role="status"');
  });

  it("CNPJ que não está ativo: alerta em amarelo, sem travar", () => {
    const html = card(done(CNPJ, { name: "Empresa Sintética Ltda", registrationStatus: "BAIXADA", registrationOk: false, message: "Atenção: este CNPJ não está ativo na Receita." }));
    expect(html).toContain('data-tone="warn"');
    expect(html).toMatch(/data-ok="false"><i aria-hidden="true"><\/i>Situação: Baixada/);
    expect(html).toContain("Atenção: este CNPJ não está ativo na Receita.");
  });

  it("CPF: o cartão diz 'CPF válido.' em tom neutro; o hóspede da reserva só aparece no botão de sugestão", () => {
    // O que a rota devolve para QUALQUER CPF válido: o titular da reserva, com a frase "CPF válido. Confira o nome."
    const guest = done(CPF, { name: "Titular Sintético", source: "reserva", message: "CPF válido. Confira o nome." });
    const html = card(guest);
    expect(html).toContain('data-tone="muted"');
    expect(html).not.toContain('data-tone="ok"');
    expect(html).not.toContain("<strong>");
    expect(html).toContain("<p>CPF válido.</p>");
    expect(html).not.toContain("Titular Sintético");
    // Sem ter onde aplicar (cartão solto), não há botão.
    expect(html).not.toContain("<button");
    // Com o campo do nome vazio ou com outro nome, oferece o botão; com o nome sugerido já no campo, não.
    const offered = (currentName: string, kind: "lodging" | "consumption" = "consumption", busy = false) =>
      plain(renderToStaticMarkup(<LookupCard lookup={guest} kind={kind} currentName={currentName} busy={busy} onUseName={nothing}/>));
    expect(offered("")).toMatch(/<button type="button" class="[^"]*">Usar o nome do hóspede \(Titular Sintético\)<\/button>/);
    expect(offered("Acompanhante Sintético")).toContain("Usar o nome do hóspede (Titular Sintético)");
    expect(offered("Titular Sintético")).not.toContain("<button");
    expect(offered(" Titular Sintético ", "lodging")).not.toContain("<button");
    expect(offered("", "consumption", true)).toMatch(/<button[^>]*disabled=""[^>]*>Usar o nome do hóspede/);
    // Razão social da Receita nunca vira sugestão com botão.
    expect(plain(renderToStaticMarkup(<LookupCard lookup={done(CNPJ, { name: "Empresa Sintética Ltda", source: "receita" })} kind="consumption" onUseName={nothing}/>))).not.toContain("<button");
  });

  it("CPF sem nome: só a frase; consulta fora do ar mostra a frase e pronto", () => {
    const bare = card(done(CPF, { message: "CPF válido. Confira o nome." }));
    expect(bare).toContain('data-tone="muted"');
    expect(bare).not.toContain("<strong>");
    const down = card({ status: "unavailable", digits: CNPJ, message: LOOKUP_UNAVAILABLE_MESSAGE });
    expect(down).toContain("Não foi possível buscar os dados agora. Preencha o nome e siga.");
    expect(down).toContain('data-tone="muted"');
    expect(card({ status: "idle" })).toBe("");
  });
});

describe("confirmação da nota de hospedagem", () => {
  it("mostra o valor que vai sair, para quem, e o que a pessoa declara ao confirmar", () => {
    const html = lodgingConfirm();
    expect(html).toContain("Você vai emitir uma nota fiscal de verdade de R$ 1.000,00, sem identificação.");
    for (const text of ["Quem recebe a nota", "CPF ou CNPJ na nota", "(opcional)", "Em branco, a nota sai sem identificação.",
      "não existe outra nota válida para esta estadia", "A nota não pode ser editada depois de emitida."]) expect(html).toContain(text);
    expect(html).not.toMatch(/tomador/i);
    expect(html).not.toContain('role="alert"');
    // A frase principal leva o nome e o documento, dizendo se é CPF ou CNPJ.
    expect(lodgingConfirm({ identity: COMPANY })).toContain("Você vai emitir uma nota fiscal de verdade de R$ 1.000,00 para Empresa Sintética Ltda (CNPJ 11.222.333/0001-81).");
    expect(lodgingConfirm({ identity: identity({ document: "529.982.247-25", name: "Hóspede Sintético" }) })).toContain("para Hóspede Sintético (CPF 529.982.247-25).");
  });

  it("o resultado da consulta aparece junto do campo, e a consulta fora do ar não trava: fica o nome para digitar", () => {
    const found = lodgingConfirm({ identity: COMPANY, lookup: done(CNPJ, { name: "Empresa Sintética Ltda", registrationStatus: "ATIVA", registrationOk: true, city: "Cidade Exemplo", state: "CE" }) });
    expect(found).toContain("Situação: Ativa");
    expect(found).toContain("Cidade Exemplo/CE");
    const down = lodgingConfirm({ identity: identity({ document: "11.222.333/0001-81" }), lookup: { status: "unavailable", digits: CNPJ, message: LOOKUP_UNAVAILABLE_MESSAGE } });
    expect(down).toContain("Não foi possível buscar os dados agora. Preencha o nome e siga.");
    expect(down).toContain("Nome na nota");
    expect(down).toContain("Informe o nome de quem recebe a nota.");
  });

  it("número que a consulta recusa vira erro no campo e sai da frase", () => {
    const html = lodgingConfirm({ identity: COMPANY, lookup: done(CNPJ, { valid: false, message: "CNPJ inválido. Confira os números." }) });
    expect(html).toMatch(/role="alert">CNPJ inválido\. Confira os números\./);
    expect(html).toContain("para quem você informar abaixo");
    expect((html.match(/role="alert"/g) ?? [])).toHaveLength(1);
  });

  it("diz quanto de consumo fica fora da nota", () => {
    // Duas frases curtas, cada uma no seu parágrafo: o que entra e o que fica de fora.
    const outside = lodgingConfirm({ consumptionOutsideCents: 8450 });
    expect(outside).toMatch(/<p class="[^"]*">Entra nesta nota: diárias e extras lançados na reserva\.<\/p><p class="[^"]*">Fica de fora: o consumo da reserva \(R\$ 84,50, com a taxa de serviço\), que sai na nota de consumo\.<\/p>/);
    expect(lodgingConfirm({ consumptionOutsideCents: 0 })).not.toContain("Fica de fora");
    // A nota que vai sair agora NUNCA leva consumo: as marcas antigas (consumo junto, consumo lançado à mão) não mudam as frases.
    for (const props of [{ carriesConsumption: true, consumptionOutsideCents: 8450 }, { includesConsumption: true, consumptionOutsideCents: 8450 }]) {
      const html = lodgingConfirm(props);
      expect(html).toContain("Entra nesta nota: diárias e extras lançados na reserva.");
      expect(html).toContain("Fica de fora: o consumo da reserva (R$ 84,50, com a taxa de serviço)");
      expect(html).not.toMatch(/consumo da estadia|consumo que sai nesta nota|consumo sem nota própria/);
    }
    // Frases curtas e sem jargão: nenhuma passa de 110 letras, e a frase comprida de antes não volta.
    for (const input of [{ includesConsumption: false, carriesConsumption: false, consumptionOutsideCents: 8450 }, { includesConsumption: false, carriesConsumption: true, consumptionOutsideCents: 1234567 },
      { includesConsumption: true, carriesConsumption: false, consumptionOutsideCents: null }]) {
      for (const sentence of lodgingContentSentences(input)) {
        expect(sentence.length, sentence).toBeLessThanOrEqual(110);
        expect(sentence).not.toMatch(/nota própria \(R\$|como a taxa de serviço foi tratada|quarto|scope|NFS-e|NFC-e/);
      }
    }
  });

  it("mostra Hospedagem, Extras e Valor da nota antes de a pessoa confirmar", () => {
    const html = lodgingConfirm({ amountCents: 110000, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false } });
    expect(html).toContain('aria-label="O que compõe o valor da nota"');
    expect(html).toMatch(/<dt>Hospedagem<\/dt><dd>R\$ 950,00<\/dd>.*<dt>Extras<\/dt><dd>R\$ 150,00<\/dd>.*<div data-total="true"><dt>Valor da nota<\/dt><dd>R\$ 1\.100,00<\/dd>/);
    expect(html).toContain("Entra nesta nota: diárias e extras lançados na reserva.");
    // Composição com consumo dentro só existe em nota ANTIGA: a linha diz isso, e o total continua sendo o valor.
    const carried = lodgingConfirm({ amountCents: 114000, carriesConsumption: true, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 4000, combined: false } });
    expect(carried).toMatch(/<dt>Consumo dentro desta nota \(nota antiga\)<\/dt><dd>R\$ 40,00<\/dd>.*<dt>Valor da nota<\/dt><dd>R\$ 1\.140,00<\/dd>/);
    expect(carried).not.toContain("Consumo que sai nesta nota");
    // Valor que mudou na confirmação (a composição lida não soma o valor novo) ou leitura sem composição: só a frase.
    expect(lodgingConfirm({ amountCents: 120000, breakdown: { lodgingCents: 95000, extrasCents: 15000, consumptionCents: 0, combined: false } })).not.toContain("<dl");
    expect(lodgingConfirm()).not.toContain("<dl");
  });

  it("número pela metade pede correção em vez de sair sem identificação", () => {
    const html = lodgingConfirm({ identity: identity({ document: "123" }) });
    expect(html).toContain("Faltam números: CPF tem 11 e CNPJ tem 14.");
    expect(html).toContain("para quem você informar abaixo");
    expect(html).not.toContain("sem identificação.");
  });

  it("REPRODUZ O ACHADO 1: quando o valor muda, a confirmação reabre dizendo o valor novo, em destaque", () => {
    const html = lodgingConfirm({ amountCents: 108000, notice: "O valor da nota mudou para R$ 1.080,00. Confira e confirme de novo." });
    expect(html).toMatch(/role="alert"><strong>O valor da nota mudou para R\$ 1\.080,00\. Confira e confirme de novo\.<\/strong>/);
    expect(html).toContain("Você vai emitir uma nota fiscal de verdade de R$ 1.080,00");
    expect(html).not.toContain("R$ 1.000,00");
  });

  it("mostra o motivo quando a nota não saiu e trava os campos durante o envio", () => {
    expect(lodgingConfirm({ error: "A emissão só é permitida depois do check-out." })).toMatch(/data-tone="danger" role="alert">A emissão só é permitida depois do check-out\./);
    expect((lodgingConfirm({ busy: true, identity: COMPANY }).match(/<input[^>]*disabled=""/g) ?? [])).toHaveLength(4);
  });
});

describe("confirmação da nota de consumo", () => {
  it("mostra o valor, a conta, a taxa de serviço fora da nota, o CPF ou CNPJ opcional e os itens", () => {
    const html = consumptionConfirm();
    expect(html).toContain("Você vai emitir uma nota fiscal de verdade de R$ 30,00, sem identificação.");
    for (const text of ["1 item da conta Suíte 03.", "<dt>Itens (1)</dt><dd>R$ 30,00</dd>", "<dt>Taxa de serviço (fora da nota)</dt><dd>R$ 3,00</dd>",
      "CPF ou CNPJ na nota", "(opcional)", "Em branco, a nota sai sem identificação.", "Itens da nota", "Suco sintético"]) expect(html).toContain(text);
    expect(html).not.toContain("Nota de teste");
    expect(consumptionConfirm({ identity: identity({ document: "529.982.247-25" }) })).toContain("para CPF 529.982.247-25.");
    // A nota de consumo também aceita CNPJ, com o nome que vai na nota.
    expect(consumptionConfirm({ identity: COMPANY })).toContain("Você vai emitir uma nota fiscal de verdade de R$ 30,00 para Empresa Sintética Ltda (CNPJ 11.222.333/0001-81).");
    expect(consumptionConfirm({ identity: identity({ document: "11.222.333/0001-81" }) })).toContain("para CNPJ 11.222.333/0001-81.");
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
    expect(html).toContain("Nota de consumo (NFC-e): todo o consumo do bar e do frigobar. As diárias e os extras lançados na reserva saem na nota de hospedagem.");
    expect(html).not.toMatch(/\bquartos?\b/i);
    // Desligada, em teste ou sem a informação: a confirmação (que aí só emite nota de teste) não repete a regra.
    for (const props of [{}, { nfceProduction: false }, { nfceProduction: null }, { nfceProduction: false, test: true }, { nfceProduction: true, test: true }])
      expect(consumptionConfirm(props)).not.toContain("todo o consumo do bar");
  });

  it("CPF inválido avisa e não entra na frase", () => {
    const html = consumptionConfirm({ identity: identity({ document: "529.982.247-26" }) });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain("para quem você informar abaixo");
    expect(html).toMatch(/role="alert">CPF inválido/);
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

describe("forma de pagamento na confirmação da nota de consumo", () => {
  it("fica logo abaixo de quem recebe a nota, antes da declaração e dos itens", () => {
    const html = consumptionConfirm({ payment: <p>CAMPO-DA-FORMA-DE-PAGAMENTO</p> });
    const at = html.indexOf("CAMPO-DA-FORMA-DE-PAGAMENTO");
    expect(at).toBeGreaterThan(html.indexOf("Quem recebe a nota"));
    expect(at).toBeLessThan(html.indexOf("Ao confirmar, você declara"));
    expect(at).toBeLessThan(html.indexOf("Itens da nota"));
    expect(consumptionConfirm()).not.toContain("CAMPO-DA-FORMA-DE-PAGAMENTO");
  });
});

describe("switch \"Só passaporte\" na confirmação", () => {
  const guest = { name: "Guest Synthetic", email: null, cpf: null, foreignDocument: true };
  const render = (foreignGuest: boolean) => plain(renderToStaticMarkup(<RecipientFields kind="lodging" identity={EMPTY_IDENTITY}
    check={checkIdentity("lodging", EMPTY_IDENTITY, null, guest, foreignGuest)} busy={false} onIdentity={nothing} guest={guest}
    foreignGuest={foreignGuest} onForeignGuest={nothing}/>));
  it("desligado: CPF ou CNPJ e nome aparecem sem \"(opcional)\" (obrigatórios); telefone e e-mail, opcionais; o switch abaixo", () => {
    const html = render(false);
    expect(html).toContain("CPF ou CNPJ na nota");
    expect(html).not.toMatch(/CPF ou CNPJ na nota <small>/);
    expect(html).toMatch(/<label[^>]*>Nome na nota<\/label>/);
    expect((html.match(/\(opcional\)/g) ?? [])).toHaveLength(2);
    expect(html).toContain('role="switch"');
    expect(html).not.toContain("checked");
  });
  it("ligado: some o campo e fica o aviso de que a nota sai sem dados", () => {
    const html = render(true);
    expect(html).not.toContain("CPF ou CNPJ na nota");
    expect(html).toContain("checked");
    expect(html).toContain("A nota sai sem os dados do hóspede");
  });
  it("sem onForeignGuest (fora de uma reserva) o switch não aparece", () => {
    const html = plain(renderToStaticMarkup(<RecipientFields kind="lodging" identity={EMPTY_IDENTITY} check={checkIdentity("lodging", EMPTY_IDENTITY)} busy={false} onIdentity={nothing}/>));
    expect(html).not.toContain('role="switch"');
    expect(html).toContain("(opcional)");
  });
});
