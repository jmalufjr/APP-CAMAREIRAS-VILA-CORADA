import type { LodgingReceivable } from "./lodging";

export const mockSnapshot = {
  asOfDate: "2026-07-25",
  receivedInAdvanceCents: 182_000,
} as const;

export const mockReceivables: LodgingReceivable[] = [
  {
    id: "VC-2407",
    guest: "Marina Costa",
    unit: "Suíte Jasmim",
    channel: "direct",
    status: "checked_in",
    checkIn: "2026-07-24",
    checkOut: "2026-07-28",
    totalAmountCents: 320_000,
    installments: [
      { id: "p-1", label: "Sinal", amountCents: 96_000, paidAmountCents: 96_000, dueDate: "2026-06-15", paidAt: "2026-06-15" },
      { id: "p-2", label: "Saldo no check-in", amountCents: 224_000, paidAmountCents: 224_000, dueDate: "2026-07-24", paidAt: "2026-07-24" },
    ],
  },
  {
    id: "VC-2411",
    guest: "Rafael Menezes",
    unit: "Bangalô Sol",
    channel: "web",
    status: "confirmed",
    checkIn: "2026-07-29",
    checkOut: "2026-08-02",
    totalAmountCents: 286_000,
    installments: [
      { id: "p-3", label: "Sinal", amountCents: 86_000, paidAmountCents: 86_000, dueDate: "2026-07-02", paidAt: "2026-07-02" },
      { id: "p-4", label: "Saldo no check-in", amountCents: 200_000, paidAmountCents: 0, dueDate: "2026-07-29" },
    ],
  },
  {
    id: "VC-2398",
    guest: "Clara Almeida",
    unit: "Suíte Maré",
    channel: "ota",
    status: "checked_out",
    checkIn: "2026-07-18",
    checkOut: "2026-07-22",
    totalAmountCents: 248_000,
    installments: [
      { id: "p-5", label: "Repasse OTA", amountCents: 248_000, paidAmountCents: 180_000, dueDate: "2026-07-23", paidAt: "2026-07-23" },
    ],
  },
];
