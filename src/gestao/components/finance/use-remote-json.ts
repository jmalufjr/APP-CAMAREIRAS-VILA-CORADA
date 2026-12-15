"use client";

import { useEffect, useState } from "react";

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

/** Valor que só muda depois de `delay` ms sem digitação. */
export function useDebounced(value: string, delay = 250): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
