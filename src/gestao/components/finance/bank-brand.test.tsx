import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BancoDoBrasilBrand, isBancoDoBrasil } from "./bank-brand";

it("associa a identidade BB somente a contas bancárias de código 001", () => {
  expect(isBancoDoBrasil({ kind: "bank", bankCode: "001" })).toBe(true);
  expect(isBancoDoBrasil({ kind: "bank", bankCode: "237" })).toBe(false);
  expect(isBancoDoBrasil({ kind: "cash", bankCode: "001" })).toBe(false);
});

it("usa os arquivos locais do símbolo e da marca completa", () => {
  const symbol = renderToStaticMarkup(createElement(BancoDoBrasilBrand));
  const logo = renderToStaticMarkup(createElement(BancoDoBrasilBrand, { variant: "logo" }));
  expect(symbol).toContain('src="/gestao/banks/banco-do-brasil-symbol.svg"');
  expect(symbol).toContain('aria-hidden="true"');
  expect(logo).toContain('src="/gestao/banks/banco-do-brasil-logo.svg"');
  expect(logo).toContain('alt="Banco do Brasil"');
});
