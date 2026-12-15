import {describe,it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import type {NoteState,ReservationNotesSummary} from "@/gestao/lib/integrations/fiscal/notes-contract";
import {ReservationIndicators,ReservationNoteIndicators,displayNoteState,noteIndicatorTitle} from "./reservation-indicators";

const notes=(lodging:NoteState,consumption:NoteState,extra:Partial<ReservationNotesSummary["consumption"]>={}):ReservationNotesSummary=>({
  lodging:{state:lodging,...(lodging==="issued"||lodging==="cancelled"?{number:"123",amountCents:150000}:{})},
  consumption:{state:consumption,count:0,issuedCount:0,pendingCount:0,hasTestNote:false,...extra},
});
const plain=(value:string)=>value.replace(/\s/g," ");
const base={stage:"reserved" as const,completed:false,financialReason:"Saldo pendente",originName:"direct"};

describe("unified reservation indicators",()=>{
  it("gives each status the same component and shows lodging and consumption notes as two separate indicators",()=>{
    const html=renderToStaticMarkup(<ReservationIndicators {...base} notes={notes("pending","not_applicable")}/>);
    expect((html.match(/data-tone=/g)??[])).toHaveLength(5);
    for(const text of ["Estadia: Reservada","Financeiro: Pendente","Canal: Direta","Hospedagem: Após o check-out","Consumo: Não se aplica"])expect(html).toContain(text);
    expect(html).not.toContain("Fiscal:");
    expect(html).not.toContain("reservationStatus");
  });
  it("shows a reservation without a Stays partner as direct under the property's confirmed rule",()=>{
    const html=renderToStaticMarkup(<ReservationIndicators {...base} originName={null} notes={notes("pending","pending")}/>);
    expect(html).toContain("Canal: Direta");
  });
  it("never presents a failed read as a missing note",()=>{
    const missing=renderToStaticMarkup(<ReservationIndicators {...base}/>);
    expect(missing).toContain("Hospedagem: Indisponível");
    expect(missing).toContain("Consumo: Indisponível");
    expect(missing).not.toContain("Hospedagem: Pendente");
    expect(missing).not.toContain("Não se aplica");
    const partial=renderToStaticMarkup(<ReservationNoteIndicators notes={notes("issued","unavailable")}/>);
    expect(partial).toContain("Hospedagem: Emitida");
    expect(partial).toContain("Consumo: Indisponível");
  });
  it("uses the tone of each state",()=>{
    const html=renderToStaticMarkup(<ReservationNoteIndicators notes={notes("issued","rejected",{count:1,pendingCount:1})}/>);
    expect(html).toMatch(/data-tone="success"[^>]*aria-label="Hospedagem: Emitida"/);
    expect(html).toMatch(/data-tone="danger"[^>]*aria-label="Consumo: Recusada"/);
    const waiting=renderToStaticMarkup(<ReservationNoteIndicators notes={notes("processing","pending",{count:1,pendingCount:1})}/>);
    expect(waiting).toMatch(/data-tone="pending"[^>]*aria-label="Hospedagem: Aguardando resposta"/);
    expect(waiting).toMatch(/data-tone="pending"[^>]*aria-label="Consumo: Pendente"/);
  });
  it("does not ask for a note on a cancelled reservation, a block or a maintenance, but keeps any existing note visible",()=>{
    for(const stage of ["canceled","blocked","maintenance"] as const){
      expect(displayNoteState("pending",stage)).toBe("not_applicable");
      expect(displayNoteState("issued",stage)).toBe("issued");
      expect(displayNoteState("unavailable",stage)).toBe("unavailable");
    }
    expect(displayNoteState("pending","finalized")).toBe("pending");
    const html=renderToStaticMarkup(<ReservationIndicators {...base} stage="canceled" notes={notes("pending","not_applicable")}/>);
    expect(html).toContain("Hospedagem: Não se aplica");
    // Consumo pago e sem nota continua pendente mesmo com a reserva cancelada: "não se aplica" só quando não há consumo.
    expect(displayNoteState("pending","canceled","consumption")).toBe("pending");
    expect(displayNoteState("pending","blocked","consumption")).toBe("not_applicable");
    const withConsumption=renderToStaticMarkup(<ReservationIndicators {...base} stage="canceled" notes={notes("pending","pending",{count:1,pendingCount:1})}/>);
    expect(withConsumption).toContain("Hospedagem: Não se aplica");
    expect(withConsumption).toContain("Consumo: Pendente");
  });
  it("REPRODUZ O ACHADO 14: reserva futura ou em andamento não aparece com 'Hospedagem: Pendente' em âmbar",()=>{
    for(const stage of ["reserved","hosted"] as const){
      const html=renderToStaticMarkup(<ReservationNoteIndicators stage={stage} notes={notes("pending","not_applicable")}/>);
      expect(html).toMatch(/data-tone="neutral"[^>]*aria-label="Hospedagem: Após o check-out"/);
      expect(html).not.toContain("Hospedagem: Pendente");
    }
    // Quando a página sabe se o check-out passou, isso vale mais que o estágio (o dia do check-out ainda é "hospedado").
    const passed=renderToStaticMarkup(<ReservationNoteIndicators stage="hosted" checkoutPassed notes={notes("pending","not_applicable")}/>);
    expect(passed).toMatch(/data-tone="pending"[^>]*aria-label="Hospedagem: Pendente"/);
    const waiting=renderToStaticMarkup(<ReservationNoteIndicators stage="finalized" checkoutPassed={false} notes={notes("pending","not_applicable")}/>);
    expect(waiting).toContain("Hospedagem: Após o check-out");
    expect(renderToStaticMarkup(<ReservationNoteIndicators stage="finalized" notes={notes("pending","not_applicable")}/>)).toContain("Hospedagem: Pendente");
    // Nota que já existe continua visível antes do check-out.
    expect(renderToStaticMarkup(<ReservationNoteIndicators stage="hosted" checkoutPassed={false} notes={notes("issued","not_applicable")}/>)).toContain("Hospedagem: Emitida");
  });
  it("REPRODUZ O ACHADO 2: nota de consumo de teste nunca aparece como 'Consumo: Emitida' em verde",()=>{
    // Servidor que ainda não separa teste de emitida: o ambiente lido decide.
    const legacy={lodging:{state:"pending"},consumption:{state:"issued",count:1,issuedCount:1,pendingCount:0,amountCents:8450}} as unknown as ReservationNotesSummary;
    const old=renderToStaticMarkup(<ReservationNoteIndicators environment="homologation" notes={legacy}/>);
    expect(old).toMatch(/data-tone="neutral"[^>]*aria-label="Consumo: Teste"/);
    expect(old).toContain("Nota de consumo de teste, sem valor fiscal");
    expect(old).not.toContain("Consumo: Emitida");
    expect(old).not.toMatch(/data-tone="success"[^>]*aria-label="Consumo/);
    // Servidor novo: o estado já vem "test".
    const fresh=renderToStaticMarkup(<ReservationNoteIndicators environment="production" notes={{lodging:{state:"pending"},
      consumption:{state:"test" as NoteState,count:1,issuedCount:0,pendingCount:0,hasTestNote:true} as ReservationNotesSummary["consumption"]}}/>);
    expect(fresh).toContain('aria-label="Consumo: Teste"');
    expect(fresh).not.toMatch(/data-tone="success"[^>]*aria-label="Consumo/);
    // Em produção, nota emitida de verdade continua verde.
    const real=renderToStaticMarkup(<ReservationNoteIndicators environment="production" notes={notes("pending","issued",{count:1,issuedCount:1})}/>);
    expect(real).toMatch(/data-tone="success"[^>]*aria-label="Consumo: Emitida"/);
  });
  it("marca 'teste' ao lado do estado real quando existe nota de teste para o consumo",()=>{
    const summary={lodging:{state:"pending" as const},
      consumption:{state:"pending" as const,count:1,issuedCount:0,pendingCount:1,hasTestNote:true} as ReservationNotesSummary["consumption"]};
    const html=renderToStaticMarkup(<ReservationNoteIndicators environment="production" checkoutPassed notes={summary}/>);
    expect(html).toContain('aria-label="Consumo: Pendente (há nota de teste)"');
    expect(html).toMatch(/<span>Pendente<\/span><em[^>]*>teste<\/em>/);
    expect(html).toContain("há nota de teste, sem valor fiscal");
  });
  it("REPRODUZ O ACHADO 7: nota de hospedagem emitida com valor diferente do valor atual da reserva pede conferência",()=>{
    const summary:ReservationNotesSummary={lodging:{state:"issued",number:"123",amountCents:100000,scope:"lodging_only"},consumption:{state:"not_applicable",count:0,issuedCount:0,pendingCount:0,hasTestNote:false}};
    const differs=renderToStaticMarkup(<ReservationNoteIndicators notes={summary} expected={{totalCents:128450,lodgingOnlyCents:120000}}/>);
    expect(differs).toMatch(/data-tone="pending"[^>]*aria-label="Hospedagem: Emitida · conferir diferença"/);
    expect(differs).toContain("o valor da nota é diferente do valor atual da reserva: confira");
    const same=renderToStaticMarkup(<ReservationNoteIndicators notes={summary} expected={{totalCents:108450,lodgingOnlyCents:100000}}/>);
    expect(same).toMatch(/data-tone="success"[^>]*aria-label="Hospedagem: Emitida"/);
    // Nota antiga (com o consumo junto) é comparada com o total; sem o valor atual, não se acusa diferença.
    const old:ReservationNotesSummary={...summary,lodging:{...summary.lodging,scope:"total"}};
    expect(renderToStaticMarkup(<ReservationNoteIndicators notes={old} expected={{totalCents:100000,lodgingOnlyCents:91550}}/>)).not.toContain("conferir diferença");
    expect(renderToStaticMarkup(<ReservationNoteIndicators notes={summary} expected={null}/>)).not.toContain("conferir diferença");
    expect(renderToStaticMarkup(<ReservationNoteIndicators notes={summary}/>)).not.toContain("conferir diferença");
  });
  it("mostra os estados novos do consumo com o rótulo combinado e nunca em verde; estado desconhecido fica neutro",()=>{
    const consumption=(state:string)=>renderToStaticMarkup(<ReservationNoteIndicators checkoutPassed notes={{lodging:{state:"pending"},
      consumption:{state:state as NoteState,count:1,issuedCount:0,pendingCount:0,hasTestNote:false}}}/>);
    expect(consumption("awaiting_payment")).toContain('aria-label="Consumo: Aguardando pagamento da conta"');
    expect(consumption("included_in_lodging")).toContain('aria-label="Consumo: Incluído na hospedagem (nota antiga)"');
    expect(consumption("estado_do_futuro")).toMatch(/data-tone="neutral"[^>]*aria-label="Consumo: A conferir"/);
    for(const state of ["awaiting_payment","included_in_lodging","test","estado_do_futuro"])expect(consumption(state)).not.toMatch(/data-tone="success"[^>]*aria-label="Consumo/);
  });
  it("spells out number, amount and how many consumption accounts already have a note in the title",()=>{
    const summary=notes("issued","pending",{count:2,issuedCount:1,pendingCount:1,amountCents:8450});
    expect(plain(noteIndicatorTitle("lodging","issued",summary))).toBe("Nota de hospedagem emitida · NFS-e 123 · R$ 1.500,00");
    expect(plain(noteIndicatorTitle("consumption","pending",summary))).toBe("Há consumo sem nota emitida · 1 de 2 contas com nota emitida · R$ 84,50");
    expect(noteIndicatorTitle("consumption","unavailable")).toBe("Não foi possível consultar a nota de consumo agora");
  });
});

describe("selos de recebimento e extrato",()=>{
  it("sem as props novas nada muda",()=>{
    const html=renderToStaticMarkup(<ReservationIndicators {...base} notes={notes("pending","pending")}/>);
    expect(html).not.toContain("Recebimento:");
    expect(html).not.toContain("Extrato:");
  });
  it("mostra completo, parcial e sem recebimento com o tom de cada um",()=>{
    const full=renderToStaticMarkup(<ReservationIndicators {...base} receipt="full" statement={{coverage:"all"}}/>);
    expect(full).toMatch(/data-tone="success"[^>]*aria-label="Recebimento: Completo"/);
    expect(full).toMatch(/data-tone="success"[^>]*aria-label="Extrato: Com extrato"/);
    const partial=renderToStaticMarkup(<ReservationIndicators {...base} receipt="partial" statement={{coverage:"some",missingCodes:["REC-7"]}}/>);
    expect(partial).toMatch(/data-tone="pending"[^>]*aria-label="Recebimento: Parcial"/);
    expect(partial).toMatch(/data-tone="pending"[^>]*title="[^"]*REC-7[^"]*"[^>]*aria-label="Extrato: Parte sem extrato \(1\)\. [^"]*REC-7[^"]*"/);
    expect(partial).toContain("Parte sem extrato (1)<");
    const none=renderToStaticMarkup(<ReservationIndicators {...base} receipt="none" statement={{coverage:"no_receipt"}}/>);
    expect(none).toMatch(/data-tone="pending"[^>]*aria-label="Recebimento: Sem recebimento"/);
    expect(none).not.toContain("Extrato:");
  });
  it("reserva cancelada sem recebimento não fica como pendência",()=>{
    const html=renderToStaticMarkup(<ReservationIndicators {...base} stage="canceled" receipt="none" statement={{coverage:"no_receipt"}}/>);
    expect(html).toMatch(/data-tone="neutral"[^>]*aria-label="Recebimento: Sem recebimento"/);
  });
  it("dinheiro e leitura indisponível nunca aparecem como sem extrato",()=>{
    const cash=renderToStaticMarkup(<ReservationIndicators {...base} receipt="full" statement={{coverage:"cash"}}/>);
    expect(cash).toMatch(/data-tone="neutral"[^>]*aria-label="Extrato: Dinheiro \(sem extrato\)"/);
    const failed=renderToStaticMarkup(<ReservationIndicators {...base} receipt="partial" statement={{coverage:null}}/>);
    expect(failed).toMatch(/data-tone="neutral"[^>]*aria-label="Extrato: Indisponível"/);
    const unknown=renderToStaticMarkup(<ReservationIndicators {...base} receipt="unknown"/>);
    expect(unknown).toMatch(/data-tone="neutral"[^>]*aria-label="Recebimento: Indisponível"/);
  });
});
