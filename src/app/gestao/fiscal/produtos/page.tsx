import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { accountantCatalog, isCatalogRowPending, isServiceChargeRow } from "@/gestao/lib/integrations/fiscal/nfce-accountant-catalog";
import { ACCOUNTANT_CATALOG_VERSION, FISCAL_ENV } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { ButtonLink, Disclosure, FiscalPage, InlineNotice, Stack } from "../_ui";
import { triggerFiscalCollection } from "../fiscal-collection-trigger.server";
import { calendarDay, plural } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import { CatalogSheet } from "./catalog-sheet";
import type { CatalogLine } from "./product-links";
import { ProductLinksPanel } from "./product-links-panel";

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
    accountantNote: product.accountantNote, pending: isCatalogRowPending(product),
    ...(isServiceChargeRow(product) ? { serviceCharge: true } : {}),
  }));
  const issuanceOn = process.env[FISCAL_ENV.nfceIssuanceEnabled] === "true";

  return <FiscalPage title="Produtos"
    lead="Cada produto do frigobar e do bar precisa estar ligado a uma linha da planilha da contabilidade. Sem essa ligação confirmada, a nota de consumo com o produto não sai."
    actions={<ButtonLink href={fiscalSectionHref("issue")}>Ver notas pendentes</ButtonLink>}>
    {!issuanceOn || !canWrite ? <Stack>
      {!issuanceOn ? <InlineNotice title="A emissão da nota de consumo está desligada">
        Você já pode conferir e confirmar os produtos. Quando a emissão for ligada, o que estiver confirmado aqui passa a valer.
      </InlineNotice> : null}
      {!canWrite ? <InlineNotice title="Seu acesso permite consultar">Confirmar, trocar e remover vínculos exige um administrador.</InlineNotice> : null}
    </Stack> : null}
    <ProductLinksPanel catalog={catalog} catalogVersion={ACCOUNTANT_CATALOG_VERSION} canWrite={canWrite} />
    <Disclosure standalone summary={`Planilha da contabilidade · ${plural(catalog.length, "linha")} · versão de ${calendarDay(ACCOUNTANT_CATALOG_VERSION)}`}>
      <CatalogSheet catalog={catalog} />
    </Disclosure>
  </FiscalPage>;
}
