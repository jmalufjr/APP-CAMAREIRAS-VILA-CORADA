"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { gestaoPath } from "@/gestao/lib/base-path";
import type { ConsumptionCategory } from "@/gestao/lib/integrations/fiscal/notes-contract";
import {
  ActionBar, Button, ButtonLink, Card, DataCell, DataRow, DataTable, EmptyState, Field, InlineNotice, Section, Skeleton,
  StatCard, StatGrid, StatusPill, type DataColumn,
} from "../_ui";
import { ConfirmDialog, InstantTabs } from "../_ui/produtos-situacao-client";
import { callFiscalApi, type FiscalCallResult } from "../fiscal-client";
import { count, dateOnly, money, plural } from "../fiscal-format";
import {
  CATEGORIES, CATEGORY_LABELS, PRODUCT_FILTERS, PRODUCT_FILTER_PARAM, describeProduct, exactMatches, matchesProductFilter,
  SERVICE_CHARGE_DESCRIPTION, SERVICE_CHARGE_LABEL, normalizeProductLinks, productCounts, productFilterCount, productFilterFromParam, productFilterHref, productStatus,
  type CatalogLine, type ProductFilter, type ProductLink, type ProductView, type RealProduct,
} from "./product-links";
import styles from "./produtos.module.css";

const ROUTE = "/api/fiscal/produtos/vinculos";
const PAGE_HREF = gestaoPath("/fiscal/produtos");
const LIST_ID = "produtos-lista";

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; products: RealProduct[] };
export type ProductFeedback = { tone: "ok" | "bad" | "warn"; text: string };
type Confirmation = { title: string; body: string; confirmLabel: string; danger?: boolean; run: () => Promise<void> };

function toLoad(result: FiscalCallResult): Load {
  if (!result.ok) return { state: "error", message: result.message };
  const parsed = normalizeProductLinks(result.data);
  return parsed ? { state: "ready", products: parsed.products }
    : { state: "error", message: "A lista de produtos veio em um formato que esta tela não reconhece." };
}

export function CatalogCodes({ line }: { line: CatalogLine }) {
  if (line.serviceCharge) return <p className={styles.codes}><span>{SERVICE_CHARGE_DESCRIPTION} Sem NCM.</span></p>;
  const value = (code: string | null) => code ?? "a definir";
  return <p className={styles.codes}>
    <span>NCM <b>{value(line.ncm)}</b></span><span>CFOP <b>{value(line.cfop)}</b></span>
    <span>CSOSN <b>{line.icmsOrigin && line.csosn ? `${line.icmsOrigin}·${line.csosn}` : "a definir"}</b></span>
    <span>CEST <b>{line.cest ?? "não tem"}</b></span>
    <span>PIS/COFINS <b>{line.pisCst && line.cofinsCst ? `${line.pisCst}/${line.cofinsCst}` : "a definir"}</b></span>
  </p>;
}

/**
 * Os códigos de imposto de uma linha, recolhidos: quem confere os produtos precisa do nome da linha, não das
 * siglas; elas ficam a um toque para a contabilidade e o suporte.
 */
export function CatalogCodeDetails({ line }: { line: CatalogLine }) {
  return <details className={styles.codeDetails}>
    <summary>Códigos de imposto desta linha</summary>
    <CatalogCodes line={line} />
  </details>;
}

/** "por Ana em 12/11/2026": quem confirmou o vínculo e quando. Vazio quando a rota não informou nenhum dos dois. */
export function confirmationNote(link: Pick<ProductLink, "actor" | "updatedAt"> | null): string {
  if (!link) return "";
  return [link.actor ? `por ${link.actor}` : "", link.updatedAt ? `em ${dateOnly(link.updatedAt)}` : ""].filter(Boolean).join(" ");
}

const isLinked = (view: ProductView) => view.state === "approved" || view.state === "blocked" || view.state === "stale";

export type ProductRowProps = {
  view: ProductView;
  catalog: readonly CatalogLine[];
  /** false = só consulta: a linha não mostra ações. */
  canWrite: boolean;
  /** Alguma gravação em andamento (desta linha ou de outra): os botões esperam. */
  busy: boolean;
  /** A gravação em andamento é desta linha. */
  saving: boolean;
  /** A linha está com a escolha de linha da planilha aberta ("Trocar linha"). */
  editing: boolean;
  /** Linha da planilha escolhida na troca (sourceRow, como texto); "" = ainda não escolheu. */
  choice: string;
  onEdit: () => void;
  onCancel: () => void;
  onChoose: (value: string) => void;
  onConfirm: (sourceRow: number) => void;
  onRemove: () => void;
};

/**
 * Uma linha da lista: o produto e o preço, a linha da planilha ligada a ele (com os códigos recolhidos), o selo e
 * as ações. "Trocar linha" abre a escolha ali mesmo; nada vale para a nota antes de "Confirmar" ou "Salvar a troca".
 */
export function ProductRow({ view, catalog, canWrite, busy, saving, editing, choice, onEdit, onCancel, onChoose, onConfirm, onRemove }: ProductRowProps) {
  const { product, line } = view;
  const linked = isLinked(view);
  const status = productStatus(view.state);
  const chosenLine = editing && choice ? catalog.find(item => String(item.sourceRow) === choice) ?? null : null;
  const who = confirmationNote(product.link);
  const section = CATEGORY_LABELS[product.category];
  const options = editing ? [...catalog].sort((a, b) => Number(b.section === section) - Number(a.section === section)
    || a.description.localeCompare(b.description, "pt-BR")) : [];
  const blocksNote = <StatusPill tone="bad" wrap>Aguardando a contabilidade: bloqueia a nota</StatusPill>;

  return <DataRow>
    <DataCell primary>
      <strong>{product.name}</strong>
      <small>{[product.priceCents !== null ? money(product.priceCents) : "Sem preço cadastrado", product.active === false ? "fora do cardápio hoje" : ""].filter(Boolean).join(" · ")}</small>
    </DataCell>

    <DataCell label="Linha">
      {editing ? <div className={styles.match}>
        <Field label="Linha da planilha">
          <select aria-label={`Escolher a linha da planilha para ${product.name}`} value={choice} disabled={busy} autoFocus
            onChange={event => onChoose(event.target.value)}>
            <option value="">Escolher a linha…</option>
            {options.map(option => <option key={option.sourceRow} value={option.sourceRow}>{option.section} · {option.description}{option.pending ? " (aguardando a contabilidade)" : ""}</option>)}
          </select>
        </Field>
        {chosenLine ? <><CatalogCodeDetails line={chosenLine} />{chosenLine.pending ? blocksNote : null}</>
          : line ? <span className={styles.quiet}>{linked ? "Hoje" : "Sugestão"}: {line.description}</span> : null}
      </div> : line ? <div className={styles.match}>
        {view.state === "suggested" ? <span className={styles.kicker}>{view.exact ? "Sugestão · nome igual" : "Sugestão · nome parecido"}</span> : null}
        <strong>{line.description}</strong>
        <CatalogCodeDetails line={line} />
        {view.state === "stale" ? <span className={styles.quiet}>A planilha mudou depois desta confirmação. Escolha a linha de novo.</span> : null}
        {line.pending && view.state !== "blocked" ? blocksNote : null}
      </div> : <div className={styles.match}>
        <span className={styles.quiet}>{view.state === "stale" ? "A linha confirmada não existe mais na planilha. Escolha outra." : "Sem sugestão pelo nome. Escolha a linha da planilha."}</span>
      </div>}
    </DataCell>

    <DataCell label="Situação">
      <div className={styles.status}>
        <StatusPill tone={status.tone} description={status.description}>{status.label}</StatusPill>
        {view.state === "approved" && line?.serviceCharge ? <small>{SERVICE_CHARGE_LABEL}</small> : null}
        {view.state === "approved" && who ? <small>{who}</small> : null}
        {view.state === "blocked" ? <small>Confirmado{who ? ` ${who}` : ""}, mas a linha ainda está com a contabilidade.</small> : null}
      </div>
    </DataCell>

    {canWrite ? <DataCell actions>
      <ActionBar label={`Ações de ${product.name}`}>
        {editing ? <>
          <Button size="sm" variant="primary" disabled={busy || !chosenLine} onClick={() => { if (chosenLine) onConfirm(chosenLine.sourceRow); }}>
            {saving ? "Salvando…" : linked ? "Salvar a troca" : "Confirmar"}</Button>
          <Button size="sm" disabled={busy} onClick={onCancel}>Cancelar</Button>
        </> : <>
          {view.state === "suggested" && line ? <Button size="sm" variant="primary" icon="check" disabled={busy} onClick={() => onConfirm(line.sourceRow)}>
            {saving ? "Salvando…" : "Confirmar"}</Button> : null}
          <Button size="sm" variant={view.state === "none" || view.state === "stale" ? "secondary" : "quiet"} disabled={busy} onClick={onEdit}>
            {view.state === "none" ? "Escolher linha" : view.state === "stale" ? "Escolher de novo" : "Trocar linha"}</Button>
          {linked ? <Button size="sm" variant="danger" disabled={busy} onClick={onRemove}>{saving ? "Removendo…" : "Remover vínculo"}</Button> : null}
        </>}
      </ActionBar>
    </DataCell> : null}
  </DataRow>;
}

export type ProductsBoardProps = {
  views: readonly ProductView[];
  catalog: readonly CatalogLine[];
  filter: ProductFilter;
  canWrite: boolean;
  /** Chave da linha sendo gravada, "bulk" na confirmação em lote, null quando nada está em andamento. */
  working: string | null;
  /** Chave da linha com a troca aberta. */
  editing: string | null;
  choices: Readonly<Record<string, string>>;
  feedback: ProductFeedback | null;
  onBulk: (targets: ProductView[]) => void;
  onEdit: (view: ProductView) => void;
  onCancel: (view: ProductView) => void;
  onChoose: (view: ProductView, value: string) => void;
  onConfirm: (view: ProductView, sourceRow: number) => void;
  onRemove: (view: ProductView) => void;
};

const filterHref = (filter: ProductFilter) => productFilterHref(PAGE_HREF, filter);
/** Dos cartões de número: troca a aba e desce até a lista. */
const cardHref = (filter: ProductFilter) => `${filterHref(filter)}#${LIST_ID}`;

/**
 * Desenho da seção, sem buscar nem gravar nada: resumo em números, aviso das linhas que aguardam a contabilidade,
 * abas por situação, ação em lote e a lista agrupada por Frigobar e Bar da piscina.
 */
export function ProductsBoard({ views, catalog, filter, canWrite, working, editing, choices, feedback, onBulk, onEdit, onCancel, onChoose, onConfirm, onRemove }: ProductsBoardProps) {
  const counts = productCounts(views);
  const blockedLines = catalog.filter(line => line.pending);
  const exact = exactMatches(views);
  const visible = views.filter(view => matchesProductFilter(view, filter));
  const busy = working !== null;
  const columns: DataColumn[] = [{ label: "Produto" }, { label: "Linha da planilha" }, { label: "Situação" },
    ...(canWrite ? [{ label: "Ações", hidden: true }] : [])];
  const waiting = blockedLines.slice(0, 6).map(line => line.description).join(" · ");

  return <>
    <div className={styles.summary}><StatGrid>
      <StatCard value={count(counts.total)} label={counts.total === 1 ? "produto do bar e do frigobar" : "produtos do bar e do frigobar"}
        hint="Tudo o que pode aparecer na nota de consumo" href={cardHref("todos")} action="Ver todos" />
      <StatCard value={count(counts.approved)} label={counts.approved === 1 ? "confirmado" : "confirmados"} tone={counts.approved ? "ok" : "neutral"}
        hint="Prontos para sair na nota" href={cardHref("confirmados")} action="Ver" />
      <StatCard value={count(counts.pending)} label="falta confirmar" tone={counts.pending ? "warn" : "ok"}
        hint="Sem confirmação, a nota com o produto não sai" href={cardHref("pendentes")} action={counts.pending ? "Confirmar" : "Ver"} />
      <StatCard value={count(counts.blocked)} label={counts.blocked === 1 ? "bloqueado" : "bloqueados"} tone={counts.blocked ? "bad" : "ok"}
        hint="Ligados a uma linha que aguarda a contabilidade" href={cardHref("bloqueados")} action="Ver" />
    </StatGrid></div>

    {blockedLines.length ? <InlineNotice tone="warn" role="note"
      title={`${plural(blockedLines.length, "linha da planilha aguarda", "linhas da planilha aguardam")} a contabilidade`}>
      {waiting}{blockedLines.length > 6 ? ` e mais ${blockedLines.length - 6}` : ""}. Nota de consumo com produto ligado a {blockedLines.length === 1 ? "ela" : "uma delas"} fica bloqueada até a contabilidade fechar a classificação.
    </InlineNotice> : null}

    <Section title="Produtos e a linha de cada um" id={LIST_ID} surface="plain"
      description="A tela sugere a linha pelo nome. Confira e confirme: só vale para a nota o que uma pessoa confirmou."
      actions={canWrite ? <Button variant="primary" icon="check" disabled={!exact.length || busy}
        onClick={() => onBulk(exact)}>{working === "bulk" ? "Confirmando…" : `Confirmar todos de nome igual (${exact.length})`}</Button> : null}>
      {feedback ? <InlineNotice tone={feedback.tone}>{feedback.text}</InlineNotice> : null}
      {/* Mesmo desenho de Notas emitidas e Notas recebidas: as abas são a primeira faixa dentro do cartão da lista. */}
      <Card padded={false}>
        <InstantTabs label="Situação dos produtos" active={filter}
          items={PRODUCT_FILTERS.map(item => ({ key: item.key, label: item.label, href: filterHref(item.key), count: productFilterCount(counts, item.key) }))} />
        {!views.length ? <EmptyState title="Nenhum produto cadastrado">Os produtos do frigobar e do bar aparecem aqui assim que existirem no cadastro do sistema.</EmptyState>
          : !visible.length ? <EmptyState title="Nenhum produto nesta aba" icon="check"
              action={<ButtonLink href={filterHref("todos")}>Ver todos os produtos</ButtonLink>}>Escolha outra aba para ver os demais.</EmptyState>
          : CATEGORIES.map((category: ConsumptionCategory) => {
            const group = visible.filter(view => view.product.category === category);
            return group.length ? <div className={styles.group} key={category}>
              <div className={styles.groupHead}><h3>{CATEGORY_LABELS[category]}</h3><span>{plural(group.length, "produto")}</span></div>
              <div className={styles.productTable}><DataTable caption={`Produtos: ${CATEGORY_LABELS[category]}`} columns={columns}>
                {group.map(view => <ProductRow key={view.key} view={view} catalog={catalog} canWrite={canWrite} busy={busy} saving={working === view.key}
                  editing={editing === view.key} choice={choices[view.key] ?? ""}
                  onEdit={() => onEdit(view)} onCancel={() => onCancel(view)} onChoose={value => onChoose(view, value)}
                  onConfirm={sourceRow => onConfirm(view, sourceRow)} onRemove={() => onRemove(view)} />)}
              </DataTable></div>
            </div> : null;
          })}
      </Card>
    </Section>
  </>;
}

/**
 * Vínculo entre os produtos reais do frigobar e do bar e as linhas da planilha contábil. A tela sugere pelo nome;
 * nada vale para a nota antes de uma pessoa confirmar. Este componente busca e grava; o desenho é o ProductsBoard.
 */
export function ProductLinksPanel({ catalog, catalogVersion, canWrite }: { catalog: CatalogLine[]; catalogVersion: string; canWrite: boolean }) {
  const filter = productFilterFromParam(useSearchParams()?.get(PRODUCT_FILTER_PARAM));
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<ProductFeedback | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => { setLoad(toLoad(await callFiscalApi(ROUTE))); }, []);
  useEffect(() => {
    let active = true;
    callFiscalApi(ROUTE).then(result => { if (active) setLoad(toLoad(result)); });
    return () => { active = false; };
  }, []);

  const views = useMemo(() => load.state === "ready" ? load.products.map(product => describeProduct(product, catalog)) : [], [load, catalog]);

  async function save(view: ProductView, action: "approve" | "remove", sourceRow?: number) {
    const { product } = view;
    return callFiscalApi(ROUTE, { method: "POST", body: action === "approve"
      ? { action, category: product.category, productId: product.productId, catalogSourceRow: sourceRow, catalogVersion,
          productName: product.name, expectedRevision: product.revision }
      : { action, category: product.category, productId: product.productId, expectedRevision: product.revision } });
  }

  function forget(key: string) {
    setChoices(current => { const next = { ...current }; delete next[key]; return next; });
    setEditing(current => (current === key ? null : current));
  }

  async function runOne(view: ProductView, action: "approve" | "remove", sourceRow?: number) {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(view.key);
    setFeedback(null);
    const result = await save(view, action, sourceRow);
    await refresh();
    forget(view.key);
    setFeedback(result.ok ? { tone: "ok", text: action === "approve" ? `“${view.product.name}” confirmado.` : `Vínculo de “${view.product.name}” removido.` }
      : { tone: "bad", text: result.message });
    inFlight.current = false;
    setWorking(null);
  }

  async function runBulk(targets: ProductView[]) {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking("bulk");
    setFeedback(null);
    let confirmed = 0;
    let firstError: string | null = null;
    for (const view of targets) {
      const result = await save(view, "approve", view.line!.sourceRow);
      if (result.ok) confirmed += 1;
      else firstError ??= result.message;
    }
    await refresh();
    const failed = targets.length - confirmed;
    setFeedback(failed === 0 ? { tone: "ok", text: `${plural(confirmed, "produto confirmado", "produtos confirmados")}.` }
      : { tone: confirmed ? "warn" : "bad", text: `${plural(confirmed, "produto confirmado", "produtos confirmados")}; ${plural(failed, "não foi", "não foram")}. ${firstError ?? ""}`.trim() });
    inFlight.current = false;
    setWorking(null);
  }

  function ask(next: Confirmation) { setConfirmation(next); dialogRef.current?.showModal(); }
  async function confirmNow() {
    const current = confirmation;
    dialogRef.current?.close();
    if (current) await current.run();
  }

  if (load.state === "loading") return <>
    <Skeleton variant="cards" count={4} label="Buscando os produtos do frigobar e do bar…" />
    <Card padded={false}><Skeleton variant="rows" count={5} label="Carregando a lista de produtos…" /></Card>
  </>;
  if (load.state === "error") return <Card>
    <EmptyState tone="bad" title="Não foi possível carregar os produtos"
      action={<Button variant="secondary" icon="refresh" onClick={() => { setLoad({ state: "loading" }); void refresh(); }}>Tentar de novo</Button>}>{load.message}</EmptyState>
  </Card>;

  return <>
    <ProductsBoard views={views} catalog={catalog} filter={filter} canWrite={canWrite} working={working} editing={editing} choices={choices} feedback={feedback}
      onEdit={view => { setFeedback(null); setEditing(view.key); }}
      onCancel={view => forget(view.key)}
      onChoose={(view, value) => setChoices(current => ({ ...current, [view.key]: value }))}
      onConfirm={(view, sourceRow) => void runOne(view, "approve", sourceRow)}
      onRemove={view => ask({ title: "Remover o vínculo", danger: true, confirmLabel: "Remover o vínculo",
        body: `“${view.product.name}” volta a ficar sem classificação. As notas de consumo com este produto ficam bloqueadas até ele ser vinculado de novo.`,
        run: () => runOne(view, "remove") })}
      onBulk={targets => ask({ title: "Confirmar todos de nome igual", confirmLabel: `Confirmar ${plural(targets.length, "produto")}`,
        body: `${plural(targets.length, "produto tem", "produtos têm")} o nome igual ao de uma linha da planilha já liberada pela contabilidade. Ao confirmar, cada um passa a usar os códigos dessa linha nas notas de consumo. Os de nome apenas parecido e os bloqueados ficam de fora.`,
        run: () => runBulk(targets) })} />
    <ConfirmDialog dialogRef={dialogRef} context="Produtos" title={confirmation?.title ?? "Confirmação"} confirmLabel={confirmation?.confirmLabel ?? "Confirmar"}
      danger={confirmation?.danger} onConfirm={() => void confirmNow()} onClose={() => setConfirmation(null)}>
      <p>{confirmation?.body}</p>
    </ConfirmDialog>
  </>;
}
