"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { hasMorePages, readNextPage, readPages, type CountedPage } from "./remote-pages";

type Loaded<T> = { url: string; key: string; data: T | null; failed: boolean };
export type Remote<T> = {
  /** Resposta da consulta atual. Enquanto a mesma consulta é refeita (depois de gravar algo), continua a anterior. */
  data: T | null;
  loading: boolean;
  failed: boolean;
};

/**
 * Consulta GET sem cache. Refaz quando a URL ou `revision` mudam e cancela a consulta anterior.
 * O estado só é gravado na resposta, então "carregando" é derivado: não há setState no corpo do efeito.
 */
export function useRemoteJson<T>(url: string | null, revision: number): Remote<T> {
  const key = url === null ? null : `${revision}|${url}`;
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  useEffect(() => {
    if (url === null || key === null) return;
    const controller = new AbortController();
    fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "REMOTE_FAILED");
        setLoaded({ url, key, data: body as T, failed: false });
      })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ url, key, data: null, failed: true }); });
    return () => controller.abort();
  }, [url, key]);
  if (url === null || key === null) return { data: null, loading: false, failed: false };
  const current = loaded?.key === key;
  const sameQuery = loaded?.url === url;
  return { data: sameQuery ? loaded.data : null, loading: !current, failed: current && loaded.failed };
}

type LoadedPages<T> = { url: string; key: string; pages: T[]; failed: boolean };
export type RemotePages<T> = {
  /** Páginas já carregadas, em ordem. Enquanto a mesma consulta é refeita, continuam as anteriores. */
  pages: T[];
  loading: boolean;
  failed: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  loadMore: () => void;
};
const NO_PAGES: never[] = [];

async function readJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "REMOTE_FAILED");
  return body as T;
}

/**
 * Como useRemoteJson, para listas que vêm em páginas (a URL traz `page=1`): começa pela primeira e acrescenta a próxima a
 * cada `loadMore`. Quando `revision` muda, refaz tudo o que já estava carregado, para a rolagem ficar onde estava.
 */
export function useRemotePages<T extends CountedPage>(url: string | null, revision: number): RemotePages<T> {
  const key = url === null ? null : `${revision}|${url}`;
  const [loaded, setLoaded] = useState<LoadedPages<T> | null>(null);
  const [more, setMore] = useState<{ key: string; failed: boolean } | null>(null);
  const shown = useRef({ url: "", count: 1 });
  const nextRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (url === null || key === null) return;
    const controller = new AbortController();
    readPages<T>(url, shown.current.url === url ? shown.current.count : 1, target => readJson<T>(target, controller.signal))
      .then(pages => {
        if (controller.signal.aborted) return;
        shown.current = { url, count: pages.length };
        // Um carregamento interrompido pela troca de filtro não pode deixar a lista presa em "carregando mais".
        setLoaded({ url, key, pages, failed: false }); setMore(null);
      })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ url, key, pages: [], failed: true }); });
    return () => { controller.abort(); nextRequest.current?.abort(); nextRequest.current = null; };
  }, [url, key]);
  const loadMore = useCallback(() => {
    if (nextRequest.current || !loaded || loaded.key !== key || loaded.failed || !hasMorePages(loaded.pages)) return;
    const controller = new AbortController();
    nextRequest.current = controller;
    setMore({ key: loaded.key, failed: false });
    readNextPage(loaded.url, loaded.pages, target => readJson<T>(target, controller.signal))
      .then(pages => {
        if (controller.signal.aborted) return;
        nextRequest.current = null;
        shown.current = { url: loaded.url, count: pages.length };
        setLoaded({ ...loaded, pages }); setMore(null);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        nextRequest.current = null;
        setMore({ key: loaded.key, failed: true });
      });
  }, [loaded, key]);
  const current = key !== null && loaded?.key === key;
  const pages = url !== null && loaded?.url === url ? loaded.pages : NO_PAGES;
  const ownMore = current && more?.key === key ? more : null;
  return { pages, loading: key !== null && !current, failed: current && loaded.failed, hasMore: hasMorePages(pages),
    loadingMore: ownMore !== null && !ownMore.failed, moreFailed: ownMore?.failed === true, loadMore };
}

/** Valor que só muda depois de `delay` ms sem digitação. */
export function useDebounced(value: string, delay = 250): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
