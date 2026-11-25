import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { OtaBrand } from "./ota-brand";

it("renders the available local OTA artwork and readable names", () => {
  expect(renderToStaticMarkup(createElement(OtaBrand, { channel: "decolar" }))).toContain('src="/gestao/ota/decolar.svg"');
  expect(renderToStaticMarkup(createElement(OtaBrand, { channel: "expedia" }))).toContain('src="/gestao/ota/expedia.svg"');
  expect(renderToStaticMarkup(createElement(OtaBrand, { channel: "booking" }))).toContain("Booking.com");
  const airbnb = renderToStaticMarkup(createElement(OtaBrand, { channel: "airbnb" }));
  expect(airbnb).toContain("Airbnb");
  expect(airbnb).toContain('aria-hidden="true"');
  expect(airbnb).toContain('src="/gestao/ota/airbnb.ico"');
  expect(airbnb).not.toContain("<svg");
});
