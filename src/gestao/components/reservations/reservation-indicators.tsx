import Image from "next/image";
import type { ReactNode } from "react";
import { invoiceLabel, type InvoiceSummary } from "@/gestao/lib/integrations/fiscal/invoice";
import { reservationOriginDisplayLabel, reservationStayStageLabels, type ReservationStayStage } from "@/gestao/lib/reservations/reservation-display";
import styles from "./reservation-indicators.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

type Kind="stay"|"finance"|"channel"|"fiscal";
const icons:Record<Kind,ReactNode>={
  stay:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></>,
  finance:<><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18M15 14h3"/></>,
  channel:<><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18"/></>,
  fiscal:<><path d="M14 3H6v18h12V7zM14 3v5h4M9 12h6M9 16h6"/></>,
};
export function ReservationIndicator({kind,label,value,tone="neutral",title,children}:{kind:Kind;label:string;value:string;tone?:"neutral"|"pending"|"success"|"danger";title?:string;children?:ReactNode}) {
  return <div className={styles.indicator} data-tone={tone} title={title??`${label}: ${value}`} aria-label={`${label}: ${value}`}>
    <svg viewBox="0 0 24 24" aria-hidden="true">{icons[kind]}</svg>
    <span className={styles.label}>{label}</span>
    <span className={styles.value}>{children??value}</span>
    <i className={styles.dot} aria-hidden="true"/>
  </div>;
}
export function ReservationIndicators({stage,completed,financialReason,originName,invoice,fiscalAvailable,totalCents}:{stage:ReservationStayStage;completed:boolean;financialReason:string;originName:string|null;invoice?:InvoiceSummary;fiscalAvailable:boolean;totalCents?:number}) {
  const origin=reservationOriginDisplayLabel(originName);
  const fiscal=invoiceLabel(invoice,fiscalAvailable,totalCents);
  const logo=/decolar|despegar/i.test(origin)?"decolar":origin==="Airbnb"?"airbnb":origin==="Expedia"?"expedia":null;
  return <div className={styles.group}>
    <ReservationIndicator kind="stay" label="Estadia" value={reservationStayStageLabels[stage]} tone={stage==="canceled"?"danger":stage==="hosted"?"success":"neutral"} title={["canceled","blocked","maintenance"].includes(stage)?"Situação informada pela Stays":"Estágio calculado pelas datas previstas; não confirma check-in ou check-out operacional"}/>
    <ReservationIndicator kind="finance" label="Financeiro" value={completed?"Quitada":"Pendente"} tone={completed?"success":"pending"} title={financialReason}/>
    <ReservationIndicator kind="channel" label="Canal" value={origin}>
      {logo&&<Image src={gestaoPath(`/ota/${logo}.${logo==="airbnb"?"ico":"svg"}`)} alt="" aria-hidden="true" width={logo==="decolar"?54:16} height={16} unoptimized/>}
      {logo!=="decolar"&&<span>{origin}</span>}
    </ReservationIndicator>
    <ReservationIndicator kind="fiscal" label="Fiscal" value={fiscal} tone={invoice?.status==="cancelled"?"danger":invoice?.status==="issued"&&!fiscal.includes("diferença")?"success":"neutral"}/>
  </div>;
}
