import type { Metadata } from "next";
import { accountantCatalog, getAccountantCatalogSummary, type AccountantCatalogProduct } from "@/gestao/lib/integrations/fiscal/nfce-accountant-catalog";
import styles from "./products.module.css";

export const metadata: Metadata = { title: "Produtos para NFC-e · Vila Corada" };

const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const code = (value: string | null) => value ?? "A definir";

function ProductRow({ product }: { product: AccountantCatalogProduct }) {
  return <article className={styles.product} data-pending={product.clarificationPending}>
    <div className={styles.identity}>
      <div><h3>{product.description}</h3><span>{product.unit} · Preço de referência {money(product.referencePriceCents)}</span></div>
      <span className={styles.status}>{product.clarificationPending ? "Conferir" : "Informado pela contabilidade"}</span>
    </div>
    <dl className={styles.codes}>
      <div><dt>NCM</dt><dd>{code(product.ncm)}</dd></div>
      <div><dt>CEST</dt><dd>{code(product.cest)}</dd></div>
      <div><dt>CFOP</dt><dd>{code(product.cfop)}</dd></div>
      <div><dt>ICMS</dt><dd>{product.icmsOrigin && product.csosn ? `${product.icmsOrigin} · CSOSN ${product.csosn}` : "A definir"}</dd></div>
      <div><dt>PIS / COFINS</dt><dd>{product.pisCst && product.cofinsCst ? `${product.pisCst} / ${product.cofinsCst}` : "A definir"}</dd></div>
    </dl>
    <details className={styles.note}><summary>Observação contábil</summary><p>{product.accountantNote}</p>
      <small>Origem: linha {product.sourceRow} da planilha. Essa linha não é um ID de produto.</small></details>
  </article>;
}

export default function FiscalProductsPage() {
  const summary = getAccountantCatalogSummary();
  const sections = [
    { label: "Frigobar", products: accountantCatalog.filter(product => product.section === "Frigobar") },
    { label: "Bar da piscina", products: accountantCatalog.filter(product => product.section === "Bar da piscina") },
  ];
  return <main className={styles.page}>
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>Fiscal · NFC-e</p><h1>Produtos para emissão</h1>
        <p>Dados recebidos da contabilidade para preparar o cadastro fiscal de frigobar e bar.</p></div>
      <div className={styles.notReady}>Emissão de NFC-e ainda não habilitada</div>
    </header>
    <div className={styles.summary} aria-label="Situação do catálogo">
      <div><strong>{summary.total}</strong><span>Produtos na planilha</span></div>
      <div><strong>{summary.filled}</strong><span>Com códigos informados</span></div>
      <div data-pending="true"><strong>{summary.pending}</strong><span>Com classificação pendente</span></div>
    </div>
    <p className={styles.context}>Estes são os dados da planilha, não um cadastro pronto para emitir. O preço é apenas referência; a NFC-e deverá usar o valor efetivo da comanda. Falta vincular cada item ao <code>product_id</code> da API de consumos e concluir as ressalvas fiscais.</p>
    {sections.map(section => <section className={styles.section} key={section.label} aria-label={section.label}>
      <div className={styles.sectionHeading}><h2>{section.label}</h2><span>{section.products.length} produtos</span></div>
      <div className={styles.products}>{section.products.map(product => <ProductRow key={product.sourceRow} product={product} />)}</div>
    </section>)}
  </main>;
}
