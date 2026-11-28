import type { Metadata } from "next";
import { ReservationMapView } from "./reservation-map-view";
import { businessDate } from "@/gestao/lib/integrations/stays/stays.server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Mapa de reservas · Vila Corada" };

export default function ReservationMapPage() {
  return <ReservationMapView today={businessDate(new Date())} />;
}
