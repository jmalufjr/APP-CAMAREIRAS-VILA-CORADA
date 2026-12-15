/**
 * Lista contínua sobre uma consulta que o servidor entrega em páginas. Parte pura (sem React): quais páginas pedir e como
 * juntar o que voltou. O hook fica em use-remote-json.ts.
 */
export const REMOTE_PAGE_SIZE = 50;
/** Quantas páginas são pedidas ao mesmo tempo ao refazer uma lista já rolada. */
const PARALLEL = 4;

export type CountedPage = { count: number };
export type PageReader<T> = (url: string) => Promise<T>;

export const pageUrl = (url: string, page: number) => url.replace(/([?&]page=)\d+/, `$1${page}`);
export const pagesOf = (count: number) => Math.max(1, Math.ceil(count / REMOTE_PAGE_SIZE));
export const hasMorePages = (pages: readonly CountedPage[]) => pages.length > 0 && pages.length < pagesOf(pages[0].count);

/** As primeiras `wanted` páginas, ou menos quando a lista encolheu (o servidor repete a última página para as que sumiram). */
export async function readPages<T extends CountedPage>(url: string, wanted: number, read: PageReader<T>): Promise<T[]> {
  const pages = [await read(pageUrl(url, 1))];
  const last = Math.min(wanted, pagesOf(pages[0].count));
  while (pages.length < last) {
    const from = pages.length + 1;
    pages.push(...await Promise.all(Array.from({ length: Math.min(PARALLEL, last - pages.length) }, (_, index) => read(pageUrl(url, from + index)))));
  }
  return pages;
}

/** Acrescenta a próxima página. Se o total mudou no meio do caminho, as linhas andaram de página: refaz tudo, para não pular nenhuma. */
export async function readNextPage<T extends CountedPage>(url: string, pages: readonly T[], read: PageReader<T>): Promise<T[]> {
  const next = await read(pageUrl(url, pages.length + 1));
  return next.count === pages[0].count ? [...pages, next] : readPages(url, pages.length + 1, read);
}

/** Junta as linhas das páginas sem repetir nenhuma. */
export function mergeRows<T, Row extends { id: string }>(pages: readonly T[], rowsOf: (page: T) => readonly Row[]): Row[] {
  const byId = new Map<string, Row>();
  for (const page of pages) for (const row of rowsOf(page)) if (!byId.has(row.id)) byId.set(row.id, row);
  return [...byId.values()];
}
