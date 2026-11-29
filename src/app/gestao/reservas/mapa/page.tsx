import type { Metadata } from "next";
import { ReservationMapView } from "./reservation-map-view";
import { businessDate } from "@/gestao/lib/integrations/stays/stays.server";
import { nfceProductionActive } from "@/gestao/lib/integrations/fiscal/consumption-note-routing";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mapa de reservas · Vila Corada" };

export default function ReservationMapPage() {
  // Com a nota de consumo ligada em produção, o mapa não mostra nenhum sinal de nota de teste (elas ficam só em
  // Fiscal > Notas emitidas > "Notas de teste").
  return <ReservationMapView today={businessDate(new Date())} testNotes={!nfceProductionActive()} />;
}
