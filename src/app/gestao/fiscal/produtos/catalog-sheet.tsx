import { DataCell, DataRow, DataTable, StatusPill } from "../_ui";
import { money, plural } from "../fiscal-format";
import { SERVICE_CHARGE_LABEL, type CatalogLine } from "./product-links";
import { CatalogCodes } from "./product-links-panel";
import styles from "./produtos.module.css";

/**
 * A planilha da contabilidade por extenso, para conferência: cada linha com o preço de referência, os códigos de
 * imposto e a observação da contabilidade. Fica dentro de um bloco recolhido (ver page.tsx): é aqui, e só aqui,
 * que as siglas dos códigos aparecem abertas.
 */
export function CatalogSheet({ catalog }: { catalog: readonly CatalogLine[] }) {
  const sections = [...new Set(catalog.map(line => line.section))];
  return <div className={styles.sheet}>
    <p>Dados enviados pela contabilidade. O preço é só referência: a nota usa o valor cobrado de verdade na conta do hóspede.</p>
    {sections.map(section => {
      const lines = catalog.filter(line => line.section === section);
      return <div className={styles.sheetGroup} key={section}>
        <div className={styles.groupHead}><h3>{section}</h3><span>{plural(lines.length, "linha")}</span></div>
        <DataTable caption={`Planilha da contabilidade: ${section}`} columns={[{ label: "Linha da planilha" }, { label: "Situação" }, { label: "Códigos de imposto" }, { label: "Observação" }]}>
          {lines.map(line => <DataRow key={line.sourceRow}>
            <DataCell primary><strong>{line.description}</strong><small>{line.unit} · preço de referência {money(line.referencePriceCents)}</small></DataCell>
            <DataCell label="Situação">
              <StatusPill tone={line.pending ? "bad" : "ok"} wrap>{line.pending ? "Aguardando a contabilidade" : line.serviceCharge ? SERVICE_CHARGE_LABEL : "Informado pela contabilidade"}</StatusPill>
            </DataCell>
            <DataCell full><CatalogCodes line={line} /></DataCell>
            <DataCell full><span className={styles.note}>{line.accountantNote || "—"}</span></DataCell>
          </DataRow>)}
        </DataTable>
      </div>;
    })}
  </div>;
}
