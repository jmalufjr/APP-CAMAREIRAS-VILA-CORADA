import Image from "next/image";
import type { ReactNode } from "react";
import { NOTE_KIND_LABELS, type NoteKind, type ReservationNotesSummary } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  AMOUNT_DIFFERENCE_MARK, TEST_NOTE_MARK, TEST_NOTE_STATE, lodgingNoteDiffers, noteLines, noteStateDescription, noteStateLabel, shownNoteState, testNoteContext,
  type LodgingExpectedAmounts, type ShownNoteState,
} from "@/gestao/components/fiscal/note-state-display";
import { reservationOriginDisplayLabel, reservationStayStageLabels, type ReservationStayStage } from "@/gestao/lib/reservations/reservation-display";
import styles from "./reservation-indicators.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type Kind="stay"|"finance"|"channel"|"fiscal"|"lodging"|"consumption";
const icons:Record<Kind,ReactNode>={
  stay:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></>,
  finance:<><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M15 14h3"/></>,
  channel:<><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18"/></>,
  fiscal:<><path d="M14 3H6v18h12V7zM14 3v5h4M9 12h6M9 16h6"/></>,
  lodging:<><path d="M14 3H6v18h12V7zM14 3v5h4M9 12h6M9 16h6"/></>,
  consumption:<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/></>,
};
const brl=new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});

/**
 * Estado que o selo mostra (a mesma regra do mapa e do painel): reserva cancelada, bloqueio ou manutenção sem nota de
 * hospedagem vira "não se aplica"; nota de hospedagem antes do check-out vira "após o check-out"; consumo pago sem
 * nota continua "pendente" mesmo em reserva cancelada. Nota que já existe continua visível.
 */
export function displayNoteState(state:ShownNoteState,stage?:ReservationStayStage,kind:NoteKind="lodging"):ShownNoteState {
  return shownNoteState(kind,state,{stage});
}
/** Frase por extenso do selo, com número e valor quando a leitura trouxe, a diferença de valor e a marca de teste. */
export function noteIndicatorTitle(kind:NoteKind,state:ShownNoteState,notes?:ReservationNotesSummary|null,marks:{differs?:boolean;testMark?:boolean}={}):string {
  const parts=[noteStateDescription(kind,state)];
  if(kind==="lodging"&&notes){
    if(notes.lodging.number&&(state==="issued"||state==="cancelled"))parts.push(`NFS-e ${notes.lodging.number}`);
    if(state==="issued"&&typeof notes.lodging.amountCents==="number")parts.push(brl.format(notes.lodging.amountCents/100));
    if(marks.differs)parts.push("o valor da nota é diferente do valor atual da reserva: confira");
  }
  // Nota de teste não entra na conta de "contas com nota emitida" nem soma valor.
  if(kind==="consumption"&&state!==TEST_NOTE_STATE&&notes&&notes.consumption.count>0){
    const {count,issuedCount,amountCents}=notes.consumption;
    parts.push(`${issuedCount} de ${count} conta${count===1?"":"s"} com nota emitida`);
    if(issuedCount>0&&typeof amountCents==="number")parts.push(brl.format(amountCents/100));
  }
  if(kind==="consumption"&&marks.testMark)parts.push(TEST_NOTE_MARK);
  return parts.join(" · ");
}

export function ReservationIndicator({kind,label,value,tone="neutral",title,children}:{kind:Kind;label:string;value:string;tone?:"neutral"|"pending"|"success"|"danger";title?:string;children?:ReactNode}) {
  return <div className={styles.indicator} data-tone={tone} title={title??`${label}: ${value}`} aria-label={`${label}: ${value}`}>
    <svg viewBox="0 0 24 24" aria-hidden="true">{icons[kind]}</svg>
    <span className={styles.label}>{label}</span>
    <span className={styles.value}>{children??value}</span>
    <i className={styles.dot} aria-hidden="true"/>
  </div>;
}
/**
 * Os dois selos fiscais (Hospedagem e Consumo). Sem leitura (notes ausente) os dois ficam "Indisponível", nunca "sem nota".
 * checkoutPassed: quando a página sabe se o check-out já passou (vale mais que o estágio). environment: ambiente das
 * notas de consumo lidas. expected: valor atual da reserva, para avisar quando a nota de hospedagem emitida ficou diferente.
 */
export function ReservationNoteIndicators({notes,stage,checkoutPassed,environment,expected}:{notes?:ReservationNotesSummary|null;stage?:ReservationStayStage;
  checkoutPassed?:boolean;environment?:string|null;expected?:LodgingExpectedAmounts|null}) {
  const test=testNoteContext(notes,environment);
  const lines=noteLines({lodging:notes?notes.lodging.state:"unavailable",consumption:notes?notes.consumption.state:"unavailable",
    hasTestNote:test.hasTestNote,lodgingDiffers:lodgingNoteDiffers(notes?.lodging,expected)},{stage,checkoutPassed,testEnvironment:test.testEnvironment});
  return <>{lines.map(line=>{
    const value=noteStateLabel(line.state)+(line.differs?` · ${AMOUNT_DIFFERENCE_MARK}`:"")+(line.testMark?" (há nota de teste)":"");
    return <ReservationIndicator key={line.kind} kind={line.kind} label={NOTE_KIND_LABELS[line.kind]} value={value} tone={line.tone}
      title={noteIndicatorTitle(line.kind,line.state,notes,line)}>
      {line.testMark?<><span>{noteStateLabel(line.state)}</span><em className={styles.testTag}>teste</em></>:undefined}
    </ReservationIndicator>;
  })}</>;
}
export function ReservationIndicators({stage,completed,financialReason,originName,notes,checkoutPassed,environment,expected}:{stage:ReservationStayStage;completed:boolean;financialReason:string;originName:string|null;notes?:ReservationNotesSummary|null;
  checkoutPassed?:boolean;environment?:string|null;expected?:LodgingExpectedAmounts|null}) {
  const origin=reservationOriginDisplayLabel(originName);
  const logo=/decolar|despegar/i.test(origin)?"decolar":origin==="Airbnb"?"airbnb":origin==="Expedia"?"expedia":null;
  return <div className={styles.group}>
    <ReservationIndicator kind="stay" label="Estadia" value={reservationStayStageLabels[stage]} tone={stage==="canceled"?"danger":stage==="hosted"?"success":"neutral"} title={["canceled","blocked","maintenance"].includes(stage)?"Situação informada pela Stays":"Estágio calculado pelas datas previstas; não confirma check-in ou check-out operacional"}/>
    <ReservationIndicator kind="finance" label="Financeiro" value={completed?"Quitada":"Pendente"} tone={completed?"success":"pending"} title={financialReason}/>
    <ReservationIndicator kind="channel" label="Canal" value={origin}>
      {logo&&<Image src={gestaoPath(`/ota/${logo}.${logo==="airbnb"?"ico":"svg"}`)} alt="" aria-hidden="true" width={logo==="decolar"?54:16} height={16} unoptimized/>}
      {logo!=="decolar"&&<span>{origin}</span>}
    </ReservationIndicator>
    <ReservationNoteIndicators notes={notes} stage={stage} checkoutPassed={checkoutPassed} environment={environment} expected={expected}/>
  </div>;
}
