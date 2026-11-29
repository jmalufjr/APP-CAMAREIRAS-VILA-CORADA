import type { ReactNode } from "react";
import { gestaoPath } from "@/gestao/lib/base-path";
import { buildSiegPeriodCoverage } from "@/gestao/lib/integrations/fiscal/coverage-periods";
import type { DfeDocumentSummary, DfeSource } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { PURCHASE_ENTRY_PATH, type PurchaseCoupon } from "@/gestao/lib/integrations/fiscal/purchase-coupons";
import {
  ActionBar, ButtonLink, DataCell, DataRow, DataTable, Disclosure, EmptyState, InlineNotice, Pagination, StatusPill, TextLink,
} from "../_ui";
import { DocumentPreview } from "../document-preview";
import type { ArchiveList, ArchiveModel, ArchiveRole, ReceivedServiceNoteList } from "../fiscal-data.server";
import { calendarDay, count, dateOnly, maskTaxDocument, money, monthKey, monthLabel } from "../fiscal-format";
import { fiscalSectionHref } from "../fiscal-sections";
import styles from "./received.module.css";
import {
  ALL_MONTHS, ARCHIVE_MODEL_LABELS, ARCHIVE_ROLE_LABELS, COVERAGE_LABELS, RECEIVED_FILTERS, dfeStatus, periodPhrase, shiftMonth,
  type ReceivedFilter, type ReceivedLink, type ReceivedPeriod,
} from "./received-view";

/**
 * As listas de cada aba de "Notas recebidas", desenhadas com o kit: tabela (que vira cartão no celular), estado
 * vazio, avisos e páginas. Nada aqui busca dados: cada lista recebe o resultado pronto de page.tsx.
 */

export const COUPON_EXPLANATION = "A SEFAZ não envia cupons (NFC-e) de compras automaticamente. Aqui aparecem os cupons lançados em Compras.";
const READ_FAILED = "As notas guardadas não puderam ser lidas. Isso não significa que elas não existam; atualize a página em instantes.";
const NOT_CONNECTED = "Esta consulta ainda não foi ligada neste endereço do sistema. Avise quem cuida do sistema.";

/** O que toda lista precisa saber do que está escolhido na página. */
export type ListContext = {
  period: ReceivedPeriod;
  search: string;
  /** Endereço desta aba mantendo período e busca, com o que for passado por cima. */
  link: (extra?: Partial<ReceivedLink>) => string;
  now: Date;
};

function supplierDocument(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 14 || digits.length === 11 ? maskTaxDocument(digits) : null;
}

/** Célula do fornecedor: nome em destaque e, embaixo, o documento com o miolo escondido. */
function SupplierCell({ name, document, detail }: { name: string; document?: string | null; detail?: string }) {
  const masked = supplierDocument(document);
  return <DataCell label="Fornecedor" primary>
    <strong>{name}</strong>
    {masked ? <small>{masked}</small> : detail ? <small>{detail}</small> : null}
  </DataCell>;
}

function Notices({ children }: { children: ReactNode }) {
  return <div className={styles.cardNotice}>{children}</div>;
}

/** Saídas do estado vazio de um mês: voltar um mês ou abrir todos. */
function monthExits(context: ListContext): ReactNode {
  if (context.period.mode !== "month") return null;
  const previous = shiftMonth(context.period.month, -1);
  return <>
    <ButtonLink variant="secondary" href={context.link({ mes: previous })}>Ver {monthLabel(previous)}</ButtonLink>
    <ButtonLink href={context.link({ mes: ALL_MONTHS })}>Ver todos os meses</ButtonLink>
  </>;
}

// ---------------------------------------------------------------------------------------------------------------
// Compras (NF-e) e fretes (CT-e), buscados direto na SEFAZ
// ---------------------------------------------------------------------------------------------------------------

export type DfeListData = {
  tab: DfeSource;
  available: boolean;
  documents: DfeDocumentSummary[];
  total: number;
  page: number;
  pageCount: number;
  /** Valor das notas válidas da seleção; null quando a seleção inteira não está à mão (todos os meses). */
  amountCents: number | null;
  /** Quando o mês tem mais notas do que a leitura alcança: quantas foram consideradas. Senão, null. */
  truncatedAt: number | null;
  /** Quantas notas em cada chip; null em todos os meses. */
  filterCounts: Record<ReceivedFilter, number> | null;
};

const DFE_NOUN: Record<DfeSource, { one: string; many: string; caption: string }> = {
  nfe: { one: "nota de compra", many: "notas de compra", caption: "Notas de compra" },
  cte: { one: "nota de frete", many: "notas de frete", caption: "Notas de frete" },
};

export function DfeList({ data, filter, context }: { data: DfeListData; filter: ReceivedFilter; context: ListContext }) {
  const noun = DFE_NOUN[data.tab];
  if (!data.available) return <EmptyState tone="bad" title="Não foi possível consultar agora">{READ_FAILED}</EmptyState>;
  const filterLabel = RECEIVED_FILTERS.find(item => item.key === filter)!.label.toLowerCase();
  return <>
    {data.truncatedAt !== null ? <Notices><InlineNotice tone="warn" title="Mês com muitas notas">
      A lista e os valores consideram as {count(data.truncatedAt)} notas mais recentes do mês.</InlineNotice></Notices> : null}
    {data.documents.length ? <DataTable caption={`${noun.caption} ${periodPhrase(context.period)}`}
      columns={[{ label: "Data" }, { label: "Fornecedor" }, { label: "Número" }, { label: "Valor", numeric: true }, { label: "Situação" }, { label: "Ações", hidden: true }]}>
      {data.documents.map(document => {
        const invalid = document.situation === "cancelled" || document.situation === "denied";
        // Nome e CPF de pessoa física não ficam guardados na lista: sem CNPJ, a linha diz isso em vez de "não identificado".
        const supplier = document.issuerName || (document.issuerDocument ? "Fornecedor sem nome na nota" : "Pessoa física ou fornecedor não identificado");
        const status = dfeStatus(document);
        return <DataRow key={document.id} muted={invalid}>
          <DataCell label="Data">{dateOnly(document.issuedAt, "Sem data")}</DataCell>
          <SupplierCell name={supplier} document={document.issuerDocument} />
          <DataCell label="Número">{document.number ?? "—"}{document.series !== null ? <small>Série {document.series}</small> : null}</DataCell>
          <DataCell label="Valor" numeric><strong>{money(document.amountCents, "Não informado")}</strong></DataCell>
          <DataCell label="Situação"><StatusPill tone={status.tone} description={status.description}>{status.label}</StatusPill></DataCell>
          <DataCell actions><ActionBar align="end" label={`Arquivos da nota de ${supplier}`}>
            {data.tab === "nfe" && document.hasFullXml ? <DocumentPreview path={`/api/fiscal/recebidas/${document.id}/pdf`} title={supplier}
              origin={`Nota de compra${document.number ? ` nº ${document.number}` : ""}`} fileName={`nota-compra-${document.number ?? document.id}.pdf`} xmlAvailable /> : null}
            <ButtonLink size="sm" icon="download" href={gestaoPath(`/api/fiscal/recebidas/${document.id}/xml`)} download aria-label={`Baixar XML: ${supplier}`}>Baixar XML</ButtonLink>
          </ActionBar></DataCell>
        </DataRow>;
      })}
    </DataTable>
      : context.search ? <EmptyState icon="search" title="Nenhuma nota para esta busca"
        action={<ButtonLink variant="secondary" href={context.link({ q: null })}>Limpar a busca</ButtonLink>}>
        Confira o nome do fornecedor ou escolha outro mês.</EmptyState>
      : filter !== "todas" ? <EmptyState title={`Nenhuma ${noun.one} “${filterLabel}” ${periodPhrase(context.period)}`}
        action={<ButtonLink variant="secondary" href={context.link({ situacao: null })}>Ver todas</ButtonLink>} />
      : context.period.mode === "month" ? <EmptyState title={`Nenhuma ${noun.one} em ${monthLabel(context.period.month)}`} action={monthExits(context)}>
        As notas chegam sozinhas quando a busca na SEFAZ está ligada.</EmptyState>
      : <EmptyState title="Nenhuma nota guardada ainda">
        As notas chegam sozinhas quando a busca na SEFAZ está ligada. Veja em <TextLink href={fiscalSectionHref("health")}>Situação</TextLink> quando foi a última atualização.
      </EmptyState>}
    <Pagination page={data.page} pageCount={data.pageCount} href={target => context.link({ situacao: filter, pagina: target })} label={`Páginas das ${noun.many}`} />
  </>;
}

// ---------------------------------------------------------------------------------------------------------------
// Serviços (NFS-e): notas em que a pousada é quem contratou
// ---------------------------------------------------------------------------------------------------------------

export function ServiceList({ result, context }: { result: ReceivedServiceNoteList; context: ListContext }) {
  if (result.state === "unavailable") return <EmptyState tone="bad" title="Não foi possível consultar agora">
    {result.reason === "configuration" ? NOT_CONNECTED : READ_FAILED}</EmptyState>;
  return <>
    {result.truncated ? <Notices><InlineNotice tone="warn" title="Muitas notas neste filtro">
      A busca olhou as 300 notas mais recentes. Escolha um mês para ver as demais.</InlineNotice></Notices> : null}
    {result.notes.length ? <DataTable caption={`Notas de serviço ${periodPhrase(context.period)}`}
      columns={[{ label: "Data" }, { label: "Fornecedor" }, { label: "Número" }, { label: "Valor", numeric: true }, { label: "Situação" }, { label: "Ações", hidden: true }]}>
      {result.notes.map(note => {
        const supplier = note.providerName ?? (note.readable ? "Não informado na nota" : "Nome indisponível");
        return <DataRow key={note.nsu} muted={note.cancelled}>
          <DataCell label="Data">{dateOnly(note.issuedAt ?? note.receivedAt)}</DataCell>
          <SupplierCell name={supplier} document={note.providerDocument} />
          <DataCell label="Número">{note.number ?? "—"}</DataCell>
          <DataCell label="Valor" numeric><strong>{money(note.amountCents, "Não informado")}</strong></DataCell>
          <DataCell label="Situação">{note.cancelled ? <StatusPill tone="bad" description="Nota cancelada por quem emitiu. Não entra no valor do mês.">Cancelada</StatusPill>
            : note.readable ? <StatusPill tone="ok">Completa</StatusPill>
            : <StatusPill tone="neutral" description="O arquivo desta nota não pôde ser aberto agora.">Indisponível</StatusPill>}</DataCell>
          <DataCell actions><ActionBar align="end" label={`Arquivos da nota de ${supplier}`}>
            {/* Nota que não pôde ser aberta não tem PDF para mostrar: sem botão que só levaria a um erro. */}
            {note.readable ? <DocumentPreview path={`/api/fiscal/adn/${encodeURIComponent(note.nsu)}/pdf`} title={supplier}
              origin={`Nota de serviço${note.number ? ` nº ${note.number}` : ""}`} fileName={`nota-servico-${note.number ?? note.nsu}.pdf`} />
              : <span className={styles.rowNote}>O arquivo desta nota não pôde ser aberto agora.</span>}
          </ActionBar></DataCell>
        </DataRow>;
      })}
    </DataTable>
      : context.search ? <EmptyState icon="search" title="Nenhuma nota para esta busca"
        action={<ButtonLink variant="secondary" href={context.link({ q: null })}>Limpar a busca</ButtonLink>}>
        Confira o nome do fornecedor ou escolha outro mês.</EmptyState>
      : context.period.mode === "month" ? <EmptyState title={`Nenhuma nota de serviço em ${monthLabel(context.period.month)}`} action={monthExits(context)}>
        As notas chegam sozinhas quando a busca está ligada.</EmptyState>
      : <EmptyState title="Nenhuma nota de serviço guardada ainda">
        As notas chegam sozinhas quando a busca está ligada. Veja em <TextLink href={fiscalSectionHref("health")}>Situação</TextLink> quando foi a última atualização.
      </EmptyState>}
    <Pagination page={result.page} pageCount={result.pageCount} href={target => context.link({ pagina: target })} label="Páginas das notas de serviço" />
  </>;
}

// ---------------------------------------------------------------------------------------------------------------
// Cupons (NFC-e): o que foi lançado em Compras no sistema principal
// ---------------------------------------------------------------------------------------------------------------

export type CouponListData =
  | { state: "unavailable"; reason: "configuration" | "database" }
  | {
      state: "ready";
      /** Cupons da página atual, já com a busca aplicada. */
      coupons: PurchaseCoupon[];
      total: number;
      page: number;
      pageCount: number;
      amountCents: number;
      /** false quando um dos dois cadastros de compras não pôde ser lido. */
      complete: boolean;
      /** true quando há mais lançamentos antigos do que a leitura alcança. */
      truncated: boolean;
    };

const launchPurchase = (variant: "primary" | "secondary", size: "md" | "sm" = "md") =>
  <ButtonLink variant={variant} size={size} icon="plus" href={PURCHASE_ENTRY_PATH}>Lançar compra</ButtonLink>;

export function CouponList({ data, context }: { data: CouponListData; context: ListContext }) {
  if (data.state === "unavailable") return <EmptyState tone="bad" title="Não foi possível consultar agora">
    {data.reason === "configuration" ? NOT_CONNECTED : "Os lançamentos de Compras não puderam ser lidos. Isso não significa que eles não existam; atualize a página em instantes."}
  </EmptyState>;
  const filled = data.coupons.length > 0;
  return <>
    {filled || !data.complete || data.truncated ? <Notices>
      {filled ? <InlineNotice role="note" action={launchPurchase("secondary", "sm")}>{COUPON_EXPLANATION}</InlineNotice> : null}
      {!data.complete ? <InlineNotice tone="warn" title="Lista incompleta">Parte dos lançamentos de Compras não pôde ser lida agora. Atualize a página em instantes.</InlineNotice> : null}
      {data.truncated ? <InlineNotice tone="warn" title="Há lançamentos mais antigos">A lista olhou os lançamentos mais recentes. Escolha um mês para ver os demais.</InlineNotice> : null}
    </Notices> : null}
    {filled ? <DataTable caption={`Cupons de compra ${periodPhrase(context.period)}`}
      columns={[{ label: "Data" }, { label: "Fornecedor" }, { label: "Número" }, { label: "Valor", numeric: true }, { label: "Situação" }, { label: "Ações", hidden: true }]}>
      {data.coupons.map(coupon => {
        const supplier = coupon.supplierName ?? "Fornecedor não informado";
        return <DataRow key={coupon.id}>
          <DataCell label="Data">{calendarDay(coupon.date, "Sem data")}</DataCell>
          <SupplierCell name={supplier} document={coupon.supplierDocument} />
          <DataCell label="Número">{coupon.number ?? "—"}{coupon.series !== null ? <small>Série {coupon.series}</small> : null}</DataCell>
          <DataCell label="Valor" numeric><strong>{money(coupon.amountCents, "Não informado")}</strong></DataCell>
          <DataCell label="Situação"><StatusPill tone="info" description="Cupom informado no lançamento da compra. O sistema não confere este cupom na SEFAZ.">Lançado em Compras</StatusPill></DataCell>
          <DataCell actions><ActionBar align="end" label={`Ações do cupom de ${supplier}`}>
            {coupon.consultUrl ? <ButtonLink size="sm" icon="external" external href={coupon.consultUrl} aria-label={`Ver o cupom de ${supplier} no site da SEFAZ`}>Ver na SEFAZ</ButtonLink> : null}
            <ButtonLink size="sm" href={coupon.entryPath} aria-label={`Abrir o lançamento da compra de ${supplier}`}>Abrir lançamento</ButtonLink>
          </ActionBar></DataCell>
        </DataRow>;
      })}
    </DataTable>
      : context.search ? <EmptyState icon="search" title="Nenhum cupom para esta busca"
        action={<ButtonLink variant="secondary" href={context.link({ q: null })}>Limpar a busca</ButtonLink>}>
        Confira o nome do fornecedor ou escolha outro mês.</EmptyState>
      : <EmptyState title={context.period.mode === "month" ? `Nenhum cupom lançado em ${monthLabel(context.period.month)}` : "Nenhum cupom lançado ainda"}
        action={<>{launchPurchase("primary")}{context.period.mode === "month" ? <ButtonLink href={context.link({ mes: ALL_MONTHS })}>Ver todos os meses</ButtonLink> : null}</>}>
        {COUPON_EXPLANATION}</EmptyState>}
    <Pagination page={data.page} pageCount={data.pageCount} href={target => context.link({ pagina: target })} label="Páginas dos cupons de compra" />
  </>;
}

// ---------------------------------------------------------------------------------------------------------------
// Arquivo histórico: documentos importados antes da busca direta na SEFAZ
// ---------------------------------------------------------------------------------------------------------------

export type ArchiveListData = {
  result: ArchiveList;
  model: ArchiveModel;
  role: ArchiveRole;
  /** true quando a lista de meses importados já chega aberta (endereço antigo de "cobertura"). */
  monthsOpen: boolean;
};

/** Meses que existem no arquivo, do mais recente para o mais antigo, para o campo "Mês". */
export function archiveMonths(result: ArchiveList): string[] {
  return result.state === "ready" ? result.coverage.map(row => row.period).sort().reverse() : [];
}

export function ArchiveListView({ data, context }: { data: ArchiveListData; context: ListContext }) {
  const { result } = data;
  if (result.state === "unavailable") return <EmptyState tone="bad" title="Arquivo indisponível agora">
    {result.reason === "configuration" ? NOT_CONNECTED : "Os documentos guardados não puderam ser lidos. Atualize a página em instantes."}
  </EmptyState>;
  const months = archiveMonths(result);
  const periods = buildSiegPeriodCoverage(result.coverage, monthKey(context.now))
    .filter(period => period.status !== "not_collected" || period.period <= (months[0] ?? ""));
  const extra = { modelo: data.model !== "all" ? data.model : null, papel: data.role !== "all" ? data.role : null };
  const filtered = !!context.search || context.period.mode === "month" || data.model !== "all" || data.role !== "all";
  return <>
    {result.entries.length ? <DataTable caption={`Arquivo histórico ${periodPhrase(context.period)}`}
      columns={[{ label: "Data" }, { label: "Fornecedor" }, { label: "Tipo" }, { label: "Valor", numeric: true }, { label: "Situação" }, { label: "Ações", hidden: true }]}>
      {result.entries.map(entry => {
        const supplier = entry.supplier_name || "Fornecedor não identificado";
        return <DataRow key={entry.id}>
          <DataCell label="Data">{dateOnly(entry.issued_at, "Sem data")}</DataCell>
          <SupplierCell name={supplier} detail={`Documento final ${entry.access_key_suffix}`} />
          <DataCell label="Tipo">{ARCHIVE_MODEL_LABELS[entry.model] ?? entry.model}<small>{ARCHIVE_ROLE_LABELS[entry.company_role] ?? "Vínculo a conferir"}</small></DataCell>
          <DataCell label="Valor" numeric><strong>{money(entry.note_amount_cents, "Não informado")}</strong></DataCell>
          <DataCell label="Situação"><StatusPill tone="ok">Completa</StatusPill></DataCell>
          <DataCell actions><ActionBar align="end" label={`Arquivos do documento de ${supplier}`}>
            {entry.pdf_available ? <DocumentPreview path={`/api/fiscal/sieg/${entry.id}/pdf`} title={supplier} origin="Arquivo histórico"
              fileName={`documento-fiscal-${entry.access_key_suffix}.pdf`} xmlAvailable /> : null}
            <ButtonLink size="sm" icon="download" href={gestaoPath(`/api/fiscal/sieg/${entry.id}/xml`)} download aria-label={`Baixar XML: ${supplier}`}>Baixar XML</ButtonLink>
          </ActionBar></DataCell>
        </DataRow>;
      })}
    </DataTable>
      : <EmptyState icon={filtered ? "search" : "inbox"} title={filtered ? "Nenhum documento nesta seleção" : "Nenhum documento no arquivo"}
        action={filtered ? <ButtonLink variant="secondary" href={context.link({ mes: null, q: null })}>Ver o arquivo inteiro</ButtonLink> : undefined}>
        {filtered ? "Ajuste a busca, o mês, o tipo ou o vínculo." : "Este arquivo guarda documentos importados antes de o sistema buscar as notas direto na SEFAZ."}
      </EmptyState>}
    <Pagination page={result.page} pageCount={result.pageCount} href={target => context.link({ ...extra, pagina: target })} label="Páginas do arquivo histórico" />
    <Disclosure summary="Meses importados neste arquivo" open={data.monthsOpen}>
      <p>Este arquivo veio de exportações mensais do serviço SIEG, feitas antes de o sistema buscar as notas direto na SEFAZ. Ele não recebe documentos novos; serve para consultar o passado.</p>
      {periods.length ? <DataTable caption="Meses importados no arquivo histórico"
        columns={[{ label: "Mês" }, { label: "Situação" }, { label: "Documentos", numeric: true }, { label: "Importado até", numeric: true }]}>
        {periods.map(period => <DataRow key={period.period}>
          <DataCell label="Mês" primary><strong>{monthLabel(period.period)}</strong></DataCell>
          <DataCell label="Situação"><StatusPill tone={COVERAGE_LABELS[period.status].tone}>{COVERAGE_LABELS[period.status].label}</StatusPill></DataCell>
          <DataCell label="Documentos" numeric>{period.sourceRows === null ? "—" : `${count(period.importedRows ?? 0)} de ${count(period.sourceRows)}`}</DataCell>
          <DataCell label="Importado até" numeric>{calendarDay(period.cutoffDate)}</DataCell>
        </DataRow>)}
      </DataTable> : <p>Nenhum mês foi importado.</p>}
    </Disclosure>
  </>;
}
