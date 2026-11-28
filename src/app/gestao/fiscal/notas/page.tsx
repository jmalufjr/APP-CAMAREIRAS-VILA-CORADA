import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { SESSION_COOKIE, getSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { canStartFiscalSync } from "@/gestao/lib/integrations/fiscal/fiscal-auth.server";
import { getFiscalOverview, type FiscalTab } from "@/gestao/lib/integrations/fiscal/fiscal-overview.server";
import { adnCollectionConfigured, getInvoiceArchive } from "@/gestao/lib/integrations/fiscal/invoice-archive.server";
import { IssuedArchive } from "./issued-archive";
import { AdnPdfPreview } from "./AdnPdfPreview";
import { InvoiceParties } from "./invoice-parties";
import styles from "./fiscal-notes.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "NFS-e nacional · Vila Corada" };

const tabs: Array<{ key: FiscalTab; label: string; hint: string }> = [
  { key: "issued", label: "Emitidas", hint: "Serviços prestados" },
  { key: "received", label: "Recebidas", hint: "Serviços tomados" },
  { key: "events", label: "Eventos", hint: "Cancelamentos e alterações" },
];

function dateTime(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" })
    .format(new Date(value));
}

type Search={fonte?:string;situacao?:string;tipo?:string;pagina?:string;resultado?:string};
export default async function FiscalNotesPage({searchParams}:{searchParams:Promise<Search>}) {
  const params=await searchParams;
  const adn=params.fonte==="adn"||!!params.tipo||!!params.resultado;
  return <div className={styles.workspace}>
    <header className={styles.heading}><div><p className={styles.eyebrow}>Fiscal · NFS-e nacional</p><h1>Notas de serviço</h1><p>Emissões feitas pela Vila Corada e consultas externas, com cada fonte identificada.</p></div><div className={styles.sourceMark}><span>Emissão</span><strong>SEFIN Nacional</strong><small>Sempre com autorização</small></div></header>
    <nav className={styles.sources} aria-label="Fonte das notas de serviço"><Link href={gestaoPath("/fiscal/notas")} aria-current={!adn?"page":undefined}>Emitidas pelo sistema</Link><Link href={gestaoPath("/fiscal/notas?fonte=adn")} aria-current={adn?"page":undefined}>Consulta externa · ADN</Link></nav>
    {adn?<AdnNotes searchParams={Promise.resolve(params)}/>:<IssuedArchive archive={await getInvoiceArchive()} filter={params.situacao==="issued"||params.situacao==="cancelled"?params.situacao:"all"} page={Number(params.pagina??1)}/>}
  </div>;
}
async function AdnNotes({ searchParams }: {searchParams:Promise<Search>}) {
  const params = await searchParams;
  const tab: FiscalTab = params.tipo === "recebidas" ? "received" : params.tipo === "eventos" ? "events" : "issued";
  const requestedPage = Number(params.pagina ?? 1);
  const result = await getFiscalOverview(tab, requestedPage, true);
  const configured=adnCollectionConfigured();
  const canSync = result.state === "ready" && configured
    && await canStartFiscalSync(getSessionIdentity((await cookies()).get(SESSION_COOKIE)?.value, process.env.APP_SESSION_SECRET));
  const queryTab = (key: FiscalTab) => key === "received" ? "recebidas" : key === "events" ? "eventos" : "emitidas";
  return <>
    <section className={styles.notice}><div><h2>Distribuição nacional · consulta externa</h2><p>Esta consulta tem coleta própria. Emitir pela SEFIN não importa automaticamente documentos do ADN. O PDF das notas desta lista é preparado a partir do XML original arquivado, sem alterar a nota. NF-e e CT-e do SIEG ficam na aba Documentos.</p><p>{configured?"Busca automática diária e consulta adicional pelo administrador, em lotes.":"Coleta ADN não habilitada neste ambiente. A emissão de notas pela SEFIN é independente e não está bloqueada por isso."}</p></div></section>

    {params.resultado === "importado" || params.resultado === "sem-novos" || params.resultado === "parcial" || params.resultado === "falha"
      ? <div className={styles.feedback} role="status">{params.resultado === "importado"
        ? "Lote consultado e salvo. Ainda é necessário conferir a cobertura com a contabilidade."
        : params.resultado === "sem-novos" ? "Consulta concluída; a API não informou novos itens neste ponto do NSU."
          : params.resultado === "parcial" ? "Parte dos documentos foi salva. A consulta parou antes de concluir; tente novamente para continuar do último NSU confirmado."
          : "A sincronização não foi confirmada. Nenhum resultado parcial foi apresentado; confira a configuração antes de tentar novamente."}</div> : null}

    {result.state === "unavailable" ? <section className={styles.notice} role="status">
      <span className={styles.noticeMark} aria-hidden="true" />
      <div><h2>Consulta indisponível</h2><p>{result.reason === "configuration"
        ? "A conexão fiscal ainda não está configurada neste ambiente. Nenhuma nota demonstrativa será exibida."
        : "Não foi possível ler o arquivo fiscal protegido. Tente novamente; nenhum resultado parcial foi exibido."}</p></div>
    </section> : <>
      <section className={styles.coverage} aria-label="Cobertura da consulta">
        <div><span className={styles.coverageLabel}>Situação da coleta</span>
          <strong>{result.synced ? "Acervo parcial, em conferência" : "Nenhuma coleta ADN registrada"}</strong>
          <p>{result.synced ? "O acervo está sendo formado; totais ainda dependem da conferência com a contabilidade."
            : "Nenhuma consulta da API foi registrada neste arquivo. Não interprete os números abaixo como ausência de notas."}</p>
          {canSync ? <form action={gestaoPath("/api/fiscal/sync")} method="post" className={styles.syncForm}>
            <button type="submit">Buscar novas notas</button><small>Consulta até quatro lotes por vez. Você pode repetir para completar o histórico.</small>
          </form> : null}</div>
        <dl><div><dt>Última consulta</dt><dd>{dateTime(result.lastCheckedAt)}</dd></div>
          <div><dt>Último NSU</dt><dd>{result.synced ? result.lastNsu : "—"}</dd></div></dl>
      </section>

      <nav className={styles.tabs} aria-label="Tipo de documento">
        {tabs.map(item => <Link key={item.key} href={gestaoPath(`/fiscal/notas?fonte=adn&tipo=${queryTab(item.key)}`)}
          className={item.key === tab ? styles.activeTab : ""} aria-current={item.key === tab ? "page" : undefined}>
          <span>{item.label}</span><strong>{result.synced?result.counts[item.key].toLocaleString("pt-BR"):"—"}</strong><small>{item.hint}</small>
        </Link>)}
      </nav>

      <section className={styles.ledger} aria-labelledby="fiscal-list-title">
        <div className={styles.ledgerHeading}><div><p>Arquivo consultado</p><h2 id="fiscal-list-title">{tabs.find(item => item.key === tab)?.label}</h2></div>
          <span>{result.synced ? `${result.counts[tab].toLocaleString("pt-BR")} registro(s) importado(s)` : "Aguardando coleta"}</span></div>
        {result.entries.length ? <ul className={styles.entries}>{result.entries.map(entry => <li key={entry.nsu}>
          <div className={styles.entryType}><span className={entry.documentType === "EVENTO" ? styles.eventMarker : styles.noteMarker} aria-hidden="true" />
            <div><strong>{entry.documentType === "EVENTO" ? "Evento fiscal" : "NFS-e"}</strong>
              <small>{entry.eventType ? entry.eventType.replaceAll("_", " ").toLocaleLowerCase("pt-BR")
                : tab === "issued" ? "Serviço prestado" : "Serviço tomado"}</small></div></div>
          <div className={styles.entryMeta}><span>Registro ADN</span><strong>NSU {entry.nsu}</strong></div>
          <div className={styles.entryMeta}><span>Recebido na fonte</span><strong>{dateTime(entry.generatedAt)}</strong></div>
          <div className={styles.entryMeta}><span>Chave</span><strong>···· {entry.accessKeySuffix}</strong></div>
          {entry.documentType === "NFSE" ? <div className={styles.entryAction}><AdnPdfPreview nsu={entry.nsu} /></div> : null}
          {entry.documentType === "NFSE" ? <InvoiceParties participants={entry.participants} /> : null}
        </li>)}</ul> : <div className={styles.empty} role="status"><strong>Nenhum registro importado nesta visão.</strong>
          <p>{result.synced ? "A cobertura ainda está em conferência. Uma lista vazia não confirma ausência de documentos na origem."
            : "A primeira sincronização precisa ser concluída antes de consultar as notas aqui."}</p></div>}
        {result.pageCount > 1 ? <div className={styles.pagination} aria-label="Paginação">
          <span>Página {result.page} de {result.pageCount}</span>
          <div>{result.page > 1 ? <Link href={gestaoPath(`/fiscal/notas?fonte=adn&tipo=${queryTab(tab)}&pagina=${result.page - 1}`)}>Anterior</Link> : null}
            {result.page < result.pageCount ? <Link href={gestaoPath(`/fiscal/notas?fonte=adn&tipo=${queryTab(tab)}&pagina=${result.page + 1}`)}>Próxima</Link> : null}</div>
        </div> : null}
      </section>
    </>}
    <p className={styles.footerNote}>NFS-e consultada não significa reserva quitada nem dinheiro recebido. Notas de produtos e outras fontes serão conciliadas separadamente.</p>
  </>;
}
