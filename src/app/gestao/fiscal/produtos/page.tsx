import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { accountantCatalog } from "@/gestao/lib/integrations/fiscal/nfce-accountant-catalog";
import { ACCOUNTANT_CATALOG_VERSION, FISCAL_ENV } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { calendarDay, money, plural } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import { Notice, PageHeader } from "../fiscal-ui";
import styles from "../fiscal.module.css";
import type { CatalogLine } from "./product-links";
import { CatalogCodes, ProductLinksPanel } from "./product-links-panel";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Produtos na nota · Vila Corada" };

export default async function FiscalProductsPage() {
  triggerFiscalCollection();
  const canWrite = await canStartFiscalSync(getBoundSessionIdentity((await cookies()).getAll()));
  const catalog: CatalogLine[] = accountantCatalog.map(product => ({
    sourceRow: product.sourceRow, section: product.section, description: product.description, unit: product.unit,
    referencePriceCents: product.referencePriceCents, ncm: product.ncm, cest: product.cest, cfop: product.cfop,
    icmsOrigin: product.icmsOrigin, csosn: product.csosn, pisCst: product.pisCst, cofinsCst: product.cofinsCst,
    accountantNote: product.accountantNote, pending: product.clarificationPending || !product.ncm || !product.cfop,
  }));
  const sections = [...new Set(catalog.map(line => line.section))];
  const issuanceOn = process.env[FISCAL_ENV.nfceIssuanceEnabled] === "true";
  return <div className={styles.page}>
    <PageHeader eyebrow="Fiscal · Produtos" title="Produtos na nota de consumo"
      lead="Cada produto do frigobar e do bar precisa estar ligado a uma linha da planilha da contabilidade, que traz os códigos de imposto usados na nota. Sem essa ligação confirmada, a nota de consumo com o produto não sai.">
      <Link className={styles.buttonSecondary} href={fiscalSectionHref("issue")}>Ver notas pendentes</Link>
    </PageHeader>
    {!issuanceOn ? <Notice title="A emissão da nota de consumo está desligada">Você já pode conferir e confirmar os produtos. Quando a emissão for ligada, o que estiver confirmado aqui passa a valer.</Notice> : null}
    <ProductLinksPanel catalog={catalog} catalogVersion={ACCOUNTANT_CATALOG_VERSION} canWrite={canWrite} />
    <details className={`${styles.details} ${styles.detailsStandalone}`}>
      <summary>Planilha da contabilidade · {plural(catalog.length, "linha")} · versão de {calendarDay(ACCOUNTANT_CATALOG_VERSION)}</summary>
      <div className={styles.detailsBody}>
        <p>Dados enviados pela contabilidade. O preço é só referência: a nota usa o valor cobrado de verdade na conta do hóspede.</p>
        {sections.map(section => <div className={styles.productGroup} key={section}>
          <h3>{section} <small>{plural(catalog.filter(line => line.section === section).length, "linha")}</small></h3>
          <ul className={styles.productList}>{catalog.filter(line => line.section === section).map(line => <li className={styles.product} key={line.sourceRow}
            data-state={line.pending ? "blocked" : "approved"} data-catalog="true">
            <div className={styles.productName}><strong>{line.description}</strong><span>{line.unit} · preço de referência {money(line.referencePriceCents)}</span></div>
            <div className={styles.productMatch}><span>{line.pending ? "Aguardando a contabilidade" : "Informado pela contabilidade"}</span>
              <CatalogCodes line={line} /><span className={styles.catalogNote}>{line.accountantNote}</span></div>
          </li>)}</ul>
        </div>)}
      </div>
    </details>
  </div>;
}
