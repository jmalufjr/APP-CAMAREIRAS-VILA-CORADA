import Image from "next/image";
import type { ReactNode } from "react";
import {
  NOTE_KINDS, NOTE_KIND_LABELS, NOTE_STATE_DESCRIPTIONS, NOTE_STATE_LABELS, NOTE_STATE_TONES,
  type NoteKind, type NoteState, type ReservationNotesSummary,
} from "@/gestao/lib/integrations/fiscal/notes-contract";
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
 * Estado que o selo mostra. Reserva cancelada, bloqueio ou manutenção sem nota nenhuma não tem o que emitir:
 * "pendente" viraria cobrança falsa, então aparece como "não se aplica". Qualquer nota que já exista continua visível.
 */
export function displayNoteState(state:NoteState,stage?:ReservationStayStage):NoteState {
  return state==="pending"&&(stage==="canceled"||stage==="blocked"||stage==="maintenance")?"not_applicable":state;
}
/** Frase por extenso do selo, com número e valor quando a leitura trouxe. */
export function noteIndicatorTitle(kind:NoteKind,state:NoteState,notes?:ReservationNotesSummary|null):string {
  const parts=[NOTE_STATE_DESCRIPTIONS[kind][state]];
  if(kind==="lodging"&&notes){
    if(notes.lodging.number&&(state==="issued"||state==="cancelled"))parts.push(`NFS-e ${notes.lodging.number}`);
    if(state==="issued"&&typeof notes.lodging.amountCents==="number")parts.push(brl.format(notes.lodging.amountCents/100));
  }
  if(kind==="consumption"&&notes&&notes.consumption.count>0){
    const {count,issuedCount,amountCents}=notes.consumption;
    parts.push(`${issuedCount} de ${count} conta${count===1?"":"s"} com nota emitida`);
    if(issuedCount>0&&typeof amountCents==="number")parts.push(brl.format(amountCents/100));
  }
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
/** Os dois selos fiscais (Hospedagem e Consumo). Sem leitura (notes ausente) os dois ficam "Indisponível", nunca "sem nota". */
export function ReservationNoteIndicators({notes,stage}:{notes?:ReservationNotesSummary|null;stage?:ReservationStayStage}) {
  return <>{NOTE_KINDS.map(kind=>{
    const state=displayNoteState(notes?notes[kind].state:"unavailable",stage);
    return <ReservationIndicator key={kind} kind={kind} label={NOTE_KIND_LABELS[kind]} value={NOTE_STATE_LABELS[state]} tone={NOTE_STATE_TONES[state]}
      title={noteIndicatorTitle(kind,state,notes)}/>;
  })}</>;
}
export function ReservationIndicators({stage,completed,financialReason,originName,notes}:{stage:ReservationStayStage;completed:boolean;financialReason:string;originName:string|null;notes?:ReservationNotesSummary|null}) {
  const origin=reservationOriginDisplayLabel(originName);
  const logo=/decolar|despegar/i.test(origin)?"decolar":origin==="Airbnb"?"airbnb":origin==="Expedia"?"expedia":null;
  return <div className={styles.group}>
    <ReservationIndicator kind="stay" label="Estadia" value={reservationStayStageLabels[stage]} tone={stage==="canceled"?"danger":stage==="hosted"?"success":"neutral"} title={["canceled","blocked","maintenance"].includes(stage)?"Situação informada pela Stays":"Estágio calculado pelas datas previstas; não confirma check-in ou check-out operacional"}/>
    <ReservationIndicator kind="finance" label="Financeiro" value={completed?"Quitada":"Pendente"} tone={completed?"success":"pending"} title={financialReason}/>
    <ReservationIndicator kind="channel" label="Canal" value={origin}>
      {logo&&<Image src={gestaoPath(`/ota/${logo}.${logo==="airbnb"?"ico":"svg"}`)} alt="" aria-hidden="true" width={logo==="decolar"?54:16} height={16} unoptimized/>}
      {logo!=="decolar"&&<span>{origin}</span>}
    </ReservationIndicator>
    <ReservationNoteIndicators notes={notes} stage={stage}/>
  </div>;
}
