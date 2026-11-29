import {describe,it,expect} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import type {NoteState,ReservationNotesSummary} from "@/gestao/lib/integrations/fiscal/notes-contract";
import {ReservationIndicators,ReservationNoteIndicators,displayNoteState,noteIndicatorTitle} from "./reservation-indicators";

const notes=(lodging:NoteState,consumption:NoteState,extra:Partial<ReservationNotesSummary["consumption"]>={}):ReservationNotesSummary=>({
  lodging:{state:lodging,...(lodging==="issued"||lodging==="cancelled"?{number:"123",amountCents:150000}:{})},
  consumption:{state:consumption,count:0,issuedCount:0,pendingCount:0,...extra},
});
const plain=(value:string)=>value.replace(/\s/g," ");
const base={stage:"reserved" as const,completed:false,financialReason:"Saldo pendente",originName:"direct"};

describe("unified reservation indicators",()=>{
  it("gives each status the same component and shows lodging and consumption notes as two separate indicators",()=>{
    const html=renderToStaticMarkup(<ReservationIndicators {...base} notes={notes("pending","not_applicable")}/>);
    expect((html.match(/data-tone=/g)??[])).toHaveLength(5);
    for(const text of ["Estadia: Reservada","Financeiro: Pendente","Canal: Direta","Hospedagem: Pendente","Consumo: Não se aplica"])expect(html).toContain(text);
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
    expect(html).toMatch(/data-tone="danger"[^>]*aria-label="Consumo: Rejeitada"/);
    const waiting=renderToStaticMarkup(<ReservationNoteIndicators notes={notes("processing","pending",{count:1,pendingCount:1})}/>);
    expect(waiting).toMatch(/data-tone="pending"[^>]*aria-label="Hospedagem: Em processamento"/);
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
  });
  it("spells out number, amount and how many consumption accounts already have a note in the title",()=>{
    const summary=notes("issued","pending",{count:2,issuedCount:1,pendingCount:1,amountCents:8450});
    expect(plain(noteIndicatorTitle("lodging","issued",summary))).toBe("Nota de hospedagem emitida · NFS-e 123 · R$ 1.500,00");
    expect(plain(noteIndicatorTitle("consumption","pending",summary))).toBe("Há consumo sem nota emitida · 1 de 2 contas com nota emitida · R$ 84,50");
    expect(noteIndicatorTitle("consumption","unavailable")).toBe("Não foi possível consultar a nota de consumo agora");
  });
});
