"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConsumptionCategory } from "@/gestao/lib/integrations/fiscal/notes-contract";
import { callFiscalApi, type FiscalCallResult } from "../fiscal-client";
import { dateOnly, money, plural } from "../fiscal-format";
import styles from "../fiscal.module.css";
import {
  CATEGORIES, CATEGORY_LABELS, describeProduct, exactMatches, matchesProductFilter, normalizeProductLinks, productCounts,
  type CatalogLine, type ProductFilter, type ProductView, type RealProduct,
} from "./product-links";

const ROUTE = "/api/fiscal/produtos/vinculos";
const FILTERS: ReadonlyArray<{ key: ProductFilter; label: string }> = [
  { key: "todos", label: "Todos" }, { key: "pendentes", label: "Falta confirmar" },
  { key: "confirmados", label: "Confirmados" }, { key: "bloqueados", label: "Bloqueados" },
];

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; products: RealProduct[] };
type Feedback = { tone: "ok" | "bad" | "warn"; text: string };
type Confirmation = { title: string; body: string; confirmLabel: string; danger?: boolean; run: () => Promise<void> };

function toLoad(result: FiscalCallResult): Load {
  if (!result.ok) return { state: "error", message: result.message };
  const parsed = normalizeProductLinks(result.data);
  return parsed ? { state: "ready", products: parsed.products }
    : { state: "error", message: "A lista de produtos veio em um formato que esta tela não reconhece." };
}

export function CatalogCodes({ line }: { line: CatalogLine }) {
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
  return <details className={styles.inlineDetails}>
    <summary>Códigos de imposto desta linha</summary>
    <CatalogCodes line={line} />
  </details>;
}

/**
 * Vínculo entre os produtos reais do frigobar e do bar e as linhas da planilha contábil. A tela sugere pelo nome;
 * nada vale para a nota antes de uma pessoa confirmar.
 */
export function ProductLinksPanel({ catalog, catalogVersion, canWrite }: { catalog: CatalogLine[]; catalogVersion: string; canWrite: boolean }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [filter, setFilter] = useState<ProductFilter>("todos");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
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
  const counts = useMemo(() => productCounts(views), [views]);
  const blockedLines = useMemo(() => catalog.filter(line => line.pending), [catalog]);

  async function save(view: ProductView, action: "approve" | "remove", sourceRow?: number) {
    const { product } = view;
    return callFiscalApi(ROUTE, { method: "POST", body: action === "approve"
      ? { action, category: product.category, productId: product.productId, catalogSourceRow: sourceRow, catalogVersion,
          productName: product.name, expectedRevision: product.revision }
      : { action, category: product.category, productId: product.productId, expectedRevision: product.revision } });
  }

  async function runOne(view: ProductView, action: "approve" | "remove", sourceRow?: number) {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(view.key);
    setFeedback(null);
    const result = await save(view, action, sourceRow);
    await refresh();
    setChoices(current => { const next = { ...current }; delete next[view.key]; return next; });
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

  function renderRow(view: ProductView) {
    const { product, line } = view;
    const chosen = choices[view.key] ?? "";
    const chosenRow = chosen ? Number(chosen) : null;
    const chosenLine = chosenRow === null ? null : catalog.find(item => item.sourceRow === chosenRow) ?? null;
    const linked = view.state === "approved" || view.state === "blocked" || view.state === "stale";
    const target = chosenLine ?? (linked ? null : line);
    const busy = working !== null;
    const options = [...catalog].sort((a, b) => Number(b.section === CATEGORY_LABELS[product.category]) - Number(a.section === CATEGORY_LABELS[product.category])
      || a.description.localeCompare(b.description, "pt-BR"));
    return <li key={view.key} className={styles.product} data-state={view.state === "stale" ? "none" : view.state}>
      <div className={styles.productName}>
        <strong>{product.name}</strong>
        <span>{CATEGORY_LABELS[product.category]}{product.priceCents !== null ? ` · ${money(product.priceCents)}` : ""}{product.active === false ? " · fora do cardápio hoje" : ""}</span>
      </div>
      <div className={styles.productMatch}>
        <span>{chosenLine ? "Nova linha escolhida" : linked ? "Linha confirmada" : line ? (view.exact ? "Sugestão · nome igual" : "Sugestão · nome parecido") : "Sem sugestão"}</span>
        {(chosenLine ?? line) ? <><strong>{(chosenLine ?? line)!.description}</strong><CatalogCodeDetails line={(chosenLine ?? line)!} /></>
          : <strong>{view.state === "stale" ? "A linha confirmada não existe mais na planilha. Escolha outra." : "Escolha a linha da planilha ao lado."}</strong>}
        {view.state === "stale" && line ? <span className={styles.pill} data-tone="danger">A planilha mudou depois desta confirmação: escolha a linha de novo</span> : null}
        {(chosenLine ?? line)?.pending ? <span className={styles.pill} data-tone="danger">Aguardando a contabilidade: bloqueia a nota</span> : null}
      </div>
      <div className={styles.productActions}>
        <select aria-label={`Escolher a linha da planilha para ${product.name}`} value={chosen} disabled={busy || !canWrite}
          onChange={event => setChoices(current => ({ ...current, [view.key]: event.target.value }))}>
          <option value="">{linked ? "Trocar por outra linha…" : line ? "Escolher outra linha…" : "Escolher a linha…"}</option>
          {options.map(option => <option key={option.sourceRow} value={option.sourceRow}>{option.section} · {option.description}{option.pending ? " (aguardando a contabilidade)" : ""}</option>)}
        </select>
        {target ? <button type="button" className={styles.button} disabled={busy || !canWrite} onClick={() => runOne(view, "approve", target.sourceRow)}>
          {working === view.key ? "Salvando…" : linked ? "Salvar a troca" : "Confirmar"}</button> : null}
        {linked && !chosenLine ? <button type="button" className={styles.buttonDanger} disabled={busy || !canWrite}
          onClick={() => ask({ title: "Remover o vínculo", danger: true, confirmLabel: "Remover o vínculo",
            body: `“${product.name}” volta a ficar sem classificação. As notas de consumo com este produto ficam bloqueadas até ele ser vinculado de novo.`,
            run: () => runOne(view, "remove") })}>Remover vínculo</button> : null}
        {linked ? <span className={styles.productState}>
          {view.state === "blocked" ? "Confirmado, mas a linha ainda está com a contabilidade. " : ""}
          Confirmado{product.link?.actor ? ` por ${product.link.actor}` : ""}{product.link?.updatedAt ? ` em ${dateOnly(product.link.updatedAt)}` : ""}
        </span> : null}
      </div>
    </li>;
  }

  if (load.state === "loading") return <section className={styles.panel} aria-busy="true">
    <p className={styles.loadingLabel} role="status">Buscando os produtos do frigobar e do bar…</p>
    <div className={styles.skeleton} aria-hidden="true"><span /><span /><span /></div>
  </section>;
  if (load.state === "error") return <section className={styles.panel}>
    <div className={styles.empty} role="alert"><strong>Não foi possível carregar os produtos</strong><p>{load.message}</p>
      <button type="button" className={styles.buttonSecondary} onClick={() => { setLoad({ state: "loading" }); void refresh(); }}>Tentar de novo</button></div>
  </section>;

  const exact = exactMatches(views);
  const visible = views.filter(view => matchesProductFilter(view, filter));
  return <>
    <div className={styles.stats}>
      <div className={styles.stat} data-tone="neutral"><span className={styles.statValue}>{counts.total}</span><span className={styles.statLabel}>Produtos do bar e do frigobar</span></div>
      <div className={styles.stat} data-tone="ok"><span className={styles.statValue}>{counts.approved}</span><span className={styles.statLabel}>Confirmados</span><span className={styles.statHint}>Prontos para sair na nota</span></div>
      <div className={styles.stat} data-tone={counts.pending ? "warn" : "ok"}><span className={styles.statValue}>{counts.pending}</span><span className={styles.statLabel}>Falta confirmar</span><span className={styles.statHint}>Sem vínculo, a nota com o produto fica bloqueada</span></div>
      <div className={styles.stat} data-tone={counts.blocked ? "bad" : "ok"}><span className={styles.statValue}>{counts.blocked}</span><span className={styles.statLabel}>Bloqueados pela contabilidade</span><span className={styles.statHint}>Vinculados a linha ainda sem classificação</span></div>
    </div>

    {blockedLines.length ? <div className={styles.notice} data-tone="bad" role="note">
      <strong>{plural(blockedLines.length, "linha da planilha aguarda", "linhas da planilha aguardam")} a contabilidade</strong>
      <p>Enquanto a classificação destas linhas não for fechada, qualquer nota de consumo que tenha um produto vinculado a elas fica bloqueada por inteiro.</p>
      <ul className={styles.blockedList}>{blockedLines.map(line => <li key={line.sourceRow}><strong>{line.description}</strong> · {line.section}<small>{line.accountantNote}</small></li>)}</ul>
    </div> : null}

    <section className={styles.panel} aria-labelledby="produtos-lista">
      <div className={styles.panelHead}>
        <div><h2 id="produtos-lista">Produtos e a linha da planilha de cada um</h2>
          <p>A tela sugere pelo nome. Confira e confirme: só o que foi confirmado por uma pessoa vale para a nota.</p></div>
        <button type="button" className={styles.button} disabled={!exact.length || working !== null || !canWrite}
          onClick={() => ask({ title: "Confirmar todos os que batem exatamente", confirmLabel: `Confirmar ${plural(exact.length, "produto")}`,
            body: `${plural(exact.length, "produto tem", "produtos têm")} o nome igual ao de uma linha da planilha já liberada pela contabilidade. Ao confirmar, cada um passa a usar os códigos dessa linha nas notas de consumo. Os de nome apenas parecido e os bloqueados ficam de fora.`,
            run: () => runBulk(exact) })}>
          {working === "bulk" ? "Confirmando…" : `Confirmar todos os que batem exatamente (${exact.length})`}</button>
      </div>
      <div className={styles.filters}>
        <div className={styles.chips} role="group" aria-label="Filtrar produtos">
          {FILTERS.map(item => <button type="button" key={item.key} className={styles.chip} aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}>{item.label}</button>)}
        </div>
        {feedback ? <p className={styles.feedback} data-tone={feedback.tone} role={feedback.tone === "bad" ? "alert" : "status"}>{feedback.text}</p> : null}
        {!canWrite ? <p className={styles.feedback} data-tone="warn">Seu acesso permite consultar. Confirmar e trocar vínculos exige um administrador.</p> : null}
      </div>
      <div className={styles.panelBody}>
        {!views.length ? <div className={styles.empty} role="status"><strong>Nenhum produto cadastrado</strong><p>Os produtos do frigobar e do bar aparecem aqui assim que existirem no cadastro do sistema.</p></div>
          : !visible.length ? <div className={styles.empty} role="status"><strong>Nenhum produto neste filtro</strong><p>Escolha outro filtro para ver os demais.</p></div>
          : CATEGORIES.map((category: ConsumptionCategory) => {
            const group = visible.filter(view => view.product.category === category);
            return group.length ? <div className={styles.productGroup} key={category}>
              <h3>{CATEGORY_LABELS[category]} <small>{plural(group.length, "produto")}</small></h3>
              <ul className={styles.productList}>{group.map(renderRow)}</ul>
            </div> : null;
          })}
      </div>
    </section>

    <dialog ref={dialogRef} className={styles.dialog} data-size="small" aria-label={confirmation?.title ?? "Confirmação"} onClose={() => setConfirmation(null)}>
      <div className={styles.dialogHead}><div><span>Produtos</span><strong>{confirmation?.title}</strong></div></div>
      <div className={styles.dialogBody}><p>{confirmation?.body}</p></div>
      <div className={styles.dialogFoot}>
        <button type="button" className={styles.buttonSecondary} onClick={() => dialogRef.current?.close()}>Voltar</button>
        <button type="button" className={confirmation?.danger ? styles.buttonDanger : styles.button} data-solid={confirmation?.danger ? "true" : undefined} onClick={confirmNow}>{confirmation?.confirmLabel}</button>
      </div>
    </dialog>
  </>;
}
