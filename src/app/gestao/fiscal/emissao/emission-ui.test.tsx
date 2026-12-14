import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { NoteState, ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { accountChoices } from "./emission-accounts";
import { ConsumptionCell, LodgingCell } from "./emission-cells";
import { EmissionRowActionsView, IssueConfirmation, type IssueDialogProps } from "./emission-row-actions";

// A confirmação de verdade é o componente compartilhado com o painel da reserva (ligado em emission-row.tsx);
// aqui entra uma de mentira, só para ver o que a linha entrega a ela.
function FakeDialog(props: IssueDialogProps) {
  return <div data-testid="confirmacao" data-reference={props.reference} data-kind={props.kind} data-account={props.accountId ?? ""} />;
}
function EmissionRowActions(props: Omit<Parameters<typeof EmissionRowActionsView>[0], "Dialog">) {
  return <EmissionRowActionsView {...props} Dialog={FakeDialog} />;
}

function notes(lodging: string, consumption: string, extra: { lodging?: Record<string, unknown>; consumption?: Record<string, unknown> } = {}): ReservationNotesSummary {
  return {
    lodging: { state: lodging as NoteState, ...extra.lodging },
    consumption: { state: consumption as NoteState, count: 1, issuedCount: 0, pendingCount: 1, hasTestNote: false, ...extra.consumption },
  };
}
const split = { ownNoteCents: 5000, adjustedCents: 0, manualCents: 0, consumptionCents: [5000], accountIds: ["00000000-0000-4000-8000-00000000000a"] };
const GREEN = /data-tone="(success|ok)"/;

describe("células de nota em Emitir notas", () => {
  it("nota de teste aparece como Teste, sem verde e sem a palavra Emitida", () => {
    const html = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "test")} split={split} />);
    expect(html).toContain(">Teste<");
    expect(html).toContain("sem valor fiscal");
    expect(html).not.toMatch(GREEN);
    expect(html).not.toContain("Emitida");
  });

  it("consumo pendente com nota de teste continua pendente e avisa da nota de teste", () => {
    const html = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "pending", { consumption: { hasTestNote: true } })} split={split} />);
    expect(html).toContain("Pendente");
    expect(html).toContain("Já existe nota de teste (sem valor fiscal)");
    expect(html).not.toMatch(GREEN);
  });

  it("os estados combinados para a área usam o nome dos selos da reserva e uma frase que explica", () => {
    const waiting = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "awaiting_payment")} split={split} />);
    expect(waiting).toContain("Aguardando pagamento da conta");
    expect(waiting).toContain("depois que a conta for paga");
    expect(waiting).not.toContain("Pendente");
    const included = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "included_in_lodging")} split={split} />);
    expect(included).toContain("Incluído na hospedagem (nota antiga)");
    expect(included).toContain("já saiu na nota de hospedagem antiga");
    expect(included).not.toMatch(GREEN);
    const none = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "not_applicable")} split={{ ...split, ownNoteCents: 0, accountIds: [] }} />);
    expect(none).toContain("Não se aplica");
    expect(none).not.toContain("Sem consumo");
  });

  it("consumo ajustado à mão ou lançado à mão fica pendente com o motivo, nunca na nota de hospedagem", () => {
    const html = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "pending")} split={{ ...split, adjustedCents: 3000 }} />);
    expect(html).toMatch(/Valor ajustado à mão \(R\$\s30,00\): pendente até os itens fecharem com o valor/);
    expect(html).toContain("Pendente");
    expect(html).not.toContain("sai na nota de hospedagem");
    const manual = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "pending")} split={{ ...split, manualCents: 1500 }} />);
    expect(manual).toMatch(/Consumo lançado sem os produtos \(R\$\s15,00\): lance os produtos pelo aplicativo de consumo, na conta da suíte/);
    const off = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "pending", { consumption: { detail: "A nota de consumo está desligada. Veja em Fiscal > Situação." } })} split={split} />);
    expect(off).toContain("A nota de consumo está desligada. Veja em Fiscal &gt; Situação.");
  });

  it("estado desconhecido ou leitura indisponível nunca vira pendência nem emitida", () => {
    const unknown = renderToStaticMarkup(<ConsumptionCell notes={notes("issued", "estado_novo")} split={split} />);
    expect(unknown).toContain("Indisponível");
    expect(unknown).not.toMatch(/conta sem nota|Emitida/);
    const lodging = renderToStaticMarkup(<LodgingCell notes={notes("estado_novo", "issued")} expectedCents={90000} differenceCents={null} />);
    expect(lodging).toContain("Indisponível");
    expect(lodging).not.toContain("Valor previsto");
  });

  it("nota de hospedagem emitida com valor diferente do da reserva avisa, em tom de atenção", () => {
    const issued = notes("issued", "not_applicable", { lodging: { number: "15", amountCents: 100000, scope: "total" } });
    const same = renderToStaticMarkup(<LodgingCell notes={issued} expectedCents={null} differenceCents={0} />);
    expect(same).toMatch(GREEN);
    expect(same).not.toContain("conferir diferença");
    const differs = renderToStaticMarkup(<LodgingCell notes={issued} expectedCents={null} differenceCents={20000} />);
    expect(differs).toContain("Emitida · conferir diferença");
    expect(differs).toContain('data-tone="warn"');
    expect(differs).not.toMatch(GREEN);
    expect(differs).toMatch(/a reserva hoje vale R\$\s200,00 a mais que a nota/);
    expect(renderToStaticMarkup(<LodgingCell notes={issued} expectedCents={null} differenceCents={-1500} />)).toMatch(/R\$\s15,00 a menos que a nota/);
  });
});

describe("botões da linha: emitir ali mesmo", () => {
  const base = { reference: "RES01", guest: "Pessoa Teste", reservationHref: "/gestao/reservas/RES01#notas", accountIds: split.accountIds };

  it("mostra Emitir hospedagem e Emitir consumo na própria linha, além do atalho para a reserva", () => {
    const html = renderToStaticMarkup(<EmissionRowActions {...base} lodging consumption consumptionIsTest={false} pending />);
    expect(html).toMatch(/<button[^>]*>Emitir hospedagem<\/button>/);
    expect(html).toMatch(/<button[^>]*>Emitir consumo<\/button>/);
    expect(html).toContain('href="/gestao/reservas/RES01#notas"');
    expect(html).not.toContain("Emitir na reserva");
    // Nada é enviado nem aberto antes de alguém clicar.
    expect(html).not.toContain('data-testid="confirmacao"');
  });

  it("em ambiente de teste o botão de consumo diz que é teste", () => {
    const html = renderToStaticMarkup(<EmissionRowActions {...base} lodging={false} consumption consumptionIsTest pending />);
    expect(html).toMatch(/<button[^>]*>Emitir consumo \(teste\)<\/button>/);
    expect(html).not.toContain("Emitir hospedagem");
  });

  it("a confirmação recebe a reserva, o tipo de nota e a conta escolhida", () => {
    const lodging = renderToStaticMarkup(<IssueConfirmation Dialog={FakeDialog} reference="RES01" target={{ kind: "lodging" }} turn={1} onDone={() => {}} />);
    expect(lodging).toContain('data-reference="RES01"');
    expect(lodging).toContain('data-kind="lodging"');
    expect(lodging).toContain('data-account=""');
    const consumption = renderToStaticMarkup(<IssueConfirmation Dialog={FakeDialog} reference="RES01" target={{ kind: "consumption", accountId: split.accountIds[0] }} turn={2} onDone={() => {}} />);
    expect(consumption).toContain('data-kind="consumption"');
    expect(consumption).toContain(`data-account="${split.accountIds[0]}"`);
  });

  it("sem o que emitir sobra só o atalho para a reserva", () => {
    const html = renderToStaticMarkup(<EmissionRowActions {...base} lodging={false} consumption={false} consumptionIsTest={false} pending={false} />);
    expect(html).not.toMatch(/Emitir (hospedagem|consumo)/);
    expect(html).toContain("Ver na reserva");
  });
});

describe("escolha da conta de consumo quando a reserva tem mais de uma", () => {
  const A = "00000000-0000-4000-8000-00000000000a";
  const B = "00000000-0000-4000-8000-00000000000b";
  const account = (accountId: string, extra: Record<string, unknown> = {}) =>
    ({ accountId, suiteLabel: "Suíte 03", state: "pending", preview: { accountId, canIssue: true, amountCents: 4500, blocks: [] }, actions: { issue: true }, ...extra });

  it("só entram as contas que o servidor liberou; contas da mesma suíte são numeradas", () => {
    const result = accountChoices({ ok: true, consumption: { accounts: [
      account(A), account(B),
      account("00000000-0000-4000-8000-00000000000c", { actions: { issue: false }, preview: { canIssue: false, blocks: [{ code: "X", message: "A conta ainda não foi paga." }] } }),
    ] } });
    expect(result.ready).toEqual([
      { accountId: A, label: "Suíte 03", amountCents: 4500 },
      { accountId: B, label: "Suíte 03 · conta 2", amountCents: 4500 },
    ]);
  });

  it("fechado por padrão: sem liberação explícita, id inválido ou prévia bloqueada não viram opção", () => {
    expect(accountChoices({ ok: true, consumption: { accounts: [
      { accountId: A, state: "pending" },
      account("nao-e-um-id"),
      account(B, { actions: { issue: true }, preview: { canIssue: false, blocks: [{ code: "PRODUCT", message: "Produto sem vínculo com a planilha." }] } }),
    ] } })).toEqual({ ready: [], reason: "Produto sem vínculo com a planilha." });
    expect(accountChoices(null)).toEqual({ ready: [], reason: null });
    expect(accountChoices({ ok: true, lodging: {} })).toEqual({ ready: [], reason: null });
  });

  it("devolve a frase do servidor quando o bloqueio é da reserva inteira", () => {
    const result = accountChoices({ ok: true, consumption: { blocks: [{ code: "ISSUANCE_DISABLED", message: "A emissão de notas de consumo ainda não está ligada no sistema." }], accounts: [] } });
    expect(result).toEqual({ ready: [], reason: "A emissão de notas de consumo ainda não está ligada no sistema." });
  });
});

describe("cortesia 100% (sem nota de hospedagem) em Emitir notas", () => {
  const waiver = { reason: "courtesy" as const, note: "Direção", createdBy: "ana", createdAt: "2026-11-05T15:00:00Z" };
  const row = { reference: "QQ09J", guest: "Pessoa Teste", reservationHref: "/gestao/reservas/QQ09J#notas", accountIds: [] };

  it("marcada: 'Não se aplica' com 'Cortesia 100% (sem nota)', quem marcou e quando; sem valor em destaque", () => {
    const html = renderToStaticMarkup(<LodgingCell notes={notes("not_applicable", "not_applicable", { lodging: { detail: "Cortesia 100% (sem nota)", waiver } })}
      expectedCents={0} differenceCents={null} />);
    expect(html).toContain("Não se aplica");
    expect(html).toContain("Cortesia 100% (sem nota)");
    expect(html).toContain("Marcada por ana em 05/11/2026 · Direção");
    expect(html).not.toContain("Pendente");
    expect(html).not.toContain("R$");
  });

  it("marcada, mas a reserva hoje daria nota com valor: avisa para conferir", () => {
    const html = renderToStaticMarkup(<LodgingCell notes={notes("not_applicable", "not_applicable", { lodging: { waiver } })} expectedCents={12000} differenceCents={null} />);
    expect(html).toMatch(/daria uma nota de R\$\s120,00/);
  });

  it("oferece marcar (R$ 0,00) ou desfazer, com confirmação; sem os botões, nenhuma confirmação na tela", () => {
    const mark = renderToStaticMarkup(<EmissionRowActions {...row} lodging consumption={false} consumptionIsTest={false} pending waiver={{ waive: true, unwaive: false }} />);
    expect(mark).toMatch(/<button[^>]*>Marcar como cortesia 100% \(sem nota\)<\/button>/);
    expect(mark).toContain("Emitir hospedagem");
    expect(mark).toContain("A estadia foi cortesia total");
    expect(mark).toContain("Observação (opcional)");
    const undo = renderToStaticMarkup(<EmissionRowActions {...row} lodging={false} consumption={false} consumptionIsTest={false} pending={false} waiver={{ waive: false, unwaive: true }} />);
    expect(undo).toMatch(/<button[^>]*aria-label="Desfazer a cortesia da reserva QQ09J, de Pessoa Teste"[^>]*>Desfazer<\/button>/);
    expect(undo).not.toContain("Marcar como cortesia");
    const none = renderToStaticMarkup(<EmissionRowActions {...row} lodging consumption={false} consumptionIsTest={false} pending />);
    expect(none).not.toContain("cortesia");
    expect(none).not.toContain("Observação (opcional)");
  });
});
