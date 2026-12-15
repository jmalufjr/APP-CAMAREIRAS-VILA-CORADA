import { describe, expect, it } from "vitest";
import { hasMorePages, mergeRows, pageUrl, readNextPage, readPages } from "./remote-pages";

type Page = { count: number; rows: { id: string }[] };
/** Servidor de mentira: 50 por página; página além do fim devolve a última, como o de verdade. */
function server(total: number) {
  const state = { ids: Array.from({ length: total }, (_, index) => `r${index + 1}`), asked: [] as number[] };
  const read = async (url: string): Promise<Page> => {
    const asked = Number(new URLSearchParams(url.split("?")[1]).get("page"));
    state.asked.push(asked);
    const page = Math.max(1, Math.min(asked, Math.ceil(state.ids.length / 50)));
    return { count: state.ids.length, rows: state.ids.slice((page - 1) * 50, page * 50).map(id => ({ id })) };
  };
  return { state, read };
}
const url = "/x?accountId=a&page=1&scope=open";
const ids = (pages: Page[]) => mergeRows(pages, page => page.rows).map(row => row.id);

describe("lista contínua em páginas", () => {
  it("troca só o número da página na consulta", () => {
    expect(pageUrl(url, 3)).toBe("/x?accountId=a&page=3&scope=open");
    expect(pageUrl("/x?page=1&search=page", 2)).toBe("/x?page=2&search=page");
  });
  it("rola até o fim sem pular nem repetir", async () => {
    const { state, read } = server(120);
    let pages = await readPages(url, 1, read);
    expect(pages).toHaveLength(1);
    while (hasMorePages(pages)) pages = await readNextPage(url, pages, read);
    expect(ids(pages)).toEqual(state.ids);
    expect(state.asked).toEqual([1, 2, 3]);
  });
  it("lista vazia ou exata não pede mais", async () => {
    expect(hasMorePages(await readPages(url, 1, server(0).read))).toBe(false);
    expect(hasMorePages(await readPages(url, 1, server(50).read))).toBe(false);
    expect(hasMorePages([])).toBe(false);
  });
  it("depois de gravar, refaz tudo o que já estava carregado, mesmo se a lista encolheu", async () => {
    const { state, read } = server(330);
    expect(ids(await readPages(url, 7, read))).toEqual(state.ids);
    state.ids = state.ids.slice(0, 90);
    expect(ids(await readPages(url, 7, read))).toEqual(state.ids);
  });
  it("total mudou no meio da rolagem: refaz, sem perder a linha que andou de página", async () => {
    const { state, read } = server(120);
    const first = await readPages(url, 1, read);
    state.ids = state.ids.slice(1);
    const pages = await readNextPage(url, first, read);
    expect(ids(pages)).toEqual(state.ids.slice(0, 100));
  });
});
