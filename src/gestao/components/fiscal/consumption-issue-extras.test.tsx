import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import styles from "@/gestao/components/reservations/reservation-notes-panel.module.css";
import { PaymentChoiceField } from "./consumption-issue-extras";

const css = readFileSync(path.join(__dirname, "../reservations/reservation-notes-panel.module.css"), "utf8");
/** Classes que um arquivo usa do CSS do painel (styles.x). */
const usedClasses = (file: string) => [...new Set([...readFileSync(path.join(__dirname, file), "utf8").matchAll(/\bstyles\.([A-Za-z]\w*)/g)].map(match => match[1]))];

describe("forma de pagamento na confirmação da nota de consumo", () => {
  it("usa o mesmo desenho do campo de CPF ou CNPJ (rótulo em cima, com espaço)", () => {
    const html = renderToStaticMarkup(<PaymentChoiceField options={[{ method: "pix", label: "PIX" }]} value="" busy={false} onChange={() => undefined}/>);
    expect(html.startsWith(`<div class="${styles.field}">`)).toBe(true);
    expect(html).toContain("Forma de pagamento");
    expect(renderToStaticMarkup(<PaymentChoiceField options={[]} value="" busy={false} onChange={() => undefined}/>)).toBe("");
  });
  it("as peças da confirmação só usam classes que existem no CSS do painel", () => {
    for (const file of ["consumption-issue-extras.tsx", "note-pieces.tsx"])
      for (const name of usedClasses(file)) expect(css, `${file}: .${name}`).toMatch(new RegExp(`\\.${name}(?![\\w-])`));
  });
});
