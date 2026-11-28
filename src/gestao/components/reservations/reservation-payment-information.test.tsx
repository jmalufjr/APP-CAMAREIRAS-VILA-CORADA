import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { ReservationReceivable } from "@/gestao/lib/finance/reservation-receivables";
import { ReservationPaymentInformation } from "./reservation-payment-information";

it("presents Stays notices as information, without cash or transaction actions", () => {
  const item = { id: "synthetic", source: "stays", status: "settled", platformStatus: "confirmed", grossCents: 10000, paymentMethod: "pix", platformEventDate: null } as ReservationReceivable;
  const html = renderToStaticMarkup(createElement(ReservationPaymentInformation, { receivables: [item], available: true }));
  expect(html).toContain("Somente informação");
  expect(html).toContain("Não quitam a reserva");
  expect(html).toContain("Stays");
  expect(html).not.toMatch(/<button|<form|Lançamentos de pagamento|Nova entrada/);
});
