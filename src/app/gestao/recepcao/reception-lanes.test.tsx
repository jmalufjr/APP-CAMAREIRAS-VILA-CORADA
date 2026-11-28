import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReceptionLanes } from "./reception-lanes";

it("keeps all three reception lists available with one mobile tab selected", () => {
  const html = renderToStaticMarkup(createElement(ReceptionLanes, {
    arrivals: createElement("section", null, "Lista de chegadas"),
    departures: createElement("section", null, "Lista de saídas"),
    house: createElement("section", null, "Lista na casa"),
    arrivalCount: 2, departureCount: 1, houseCount: 3,
  }));
  expect(html).toContain('role="tablist"');
  expect(html.match(/role="tab"/g)).toHaveLength(3);
  expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
  expect(html).toContain('aria-controls="reception-panel-departures"');
  expect(html).toContain('id="reception-panel-departures"');
  expect(html).toContain("Lista de chegadas");
  expect(html).toContain("Lista de saídas");
  expect(html).toContain("Lista na casa");
});
