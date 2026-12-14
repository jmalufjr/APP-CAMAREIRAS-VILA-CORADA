import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { getBoundSessionIdentity } from "@/gestao/lib/auth/session-auth.server";
import { type ConsumptionAccount } from "@/gestao/lib/integrations/consumos/consumos-client.server";
import { getConsumptionDashboardSourceForPage } from "@/gestao/lib/integrations/consumos/consumption-dashboard-source.server";
import { listImportedConsumptionCharges, type ImportedConsumptionCharge } from "@/gestao/lib/integrations/consumos/consumption-charge.server";
import { listConsumptionReviews, listConsumptionExclusions, type ConsumptionReviewState, type ConsumptionExclusion } from "@/gestao/lib/integrations/consumos/consumption-review.server";
import { listKnownGuestNamesByReservation } from "@/gestao/lib/finance/manual-reservation-transactions.server";
import { getStaysHospitalitySnapshotForPage, getVisiblePrimaryGuestNames } from "@/gestao/lib/integrations/stays/stays-hospitality.server";
import { ConsumptionReview, type DestinationOption } from "./consumption-review";
import { ReservationAutoRefresh } from "@/gestao/components/reservations/reservation-auto-refresh";
import { ConsumptionAutoAssociation } from "./consumption-auto-refresh";
import styles from "./page.module.css";
import { gestaoPath } from "@/gestao/lib/base-path";
import { listUnpaidConsumptionAfterCheckout, type UnpaidConsumptionRead } from "@/gestao/lib/integrations/consumos/unpaid-consumption-bills.server";
import { todayKey } from "@/lib/date";

export const metadata: Metadata = { title: "Consumo · Vila Corada" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type ConsumptionTab = "open" | "closed" | "finalized" | "excluded";
type Filters = { q?: string; tab?: string; link?: string; page?: string };
const PAGE_SIZE = 20;
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const dateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Data indisponível" : new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza",
  }).format(date);
};
const stayDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" })
  .format(new Date(`${value}T12:00:00Z`));
const statusLabel: Record<ConsumptionAccount["status"], string> = {
  open: "Conta aberta", closed_pending_payment: "Fechada · pagamento pendente", paid: "Pagamento informado",
};
function verifiedGuestName(value: string | null | undefined) {
  const name = value?.trim();
  return name && !["hóspede a conferir", "hospede a conferir", "hóspede não informado",
    "hospede não informado", "hóspede principal não informado", "nome não disponível na stays",
    "sem nome verificado"].includes(name.toLocaleLowerCase("pt-BR")) ? name : null;
}

function pageHref(filters: Filters, page: number) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.tab) params.set("tab", filters.tab);
  if (filters.link) params.set("link", filters.link);
  params.set("page", String(page));
  return gestaoPath(`/consumo?${params}`);
}

function currentPage(raw: string | undefined, count: number) {
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const requested = Number.parseInt(raw ?? "1", 10);
  return Number.isFinite(requested) ? Math.max(1, Math.min(requested, pages)) : 1;
}

type ReviewData = { candidates: DestinationOption[]; imported: ImportedConsumptionCharge | null;
  localReview: ConsumptionReviewState | null; exclusion: ConsumptionExclusion | null;
  sourceReady: boolean; guestName: string | null; checkoutDate: string | null };
function AccountGroup({ title, description, accounts, page, filters, tab, reviews, readOnly }: {
  title: string; description: string; accounts: ConsumptionAccount[];
  page: number; filters: Filters; tab: ConsumptionTab; reviews: Map<string, ReviewData>; readOnly: boolean;
}) {
  const pages = Math.ceil(accounts.length / PAGE_SIZE);
  const visible = accounts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return <section className={styles.group} data-group={tab} aria-labelledby="consumption-list-title">
    <header className={styles.groupHeader}>
      <div><h2 id="consumption-list-title">{title} <span>{accounts.length}</span></h2><p>{description}</p></div>
      {pages > 1 ? <small>Página {page} de {pages}</small> : null}
    </header>
    {visible.length ? <div className={styles.list}>{visible.map(account => <AccountCard key={account.account_id} account={account} readOnly={readOnly}
      review={reviews.get(account.account_id) ?? { candidates: [], imported: null, localReview: null, exclusion: null, sourceReady: false, guestName: null, checkoutDate: null }}/>)}</div>
      : <p className={styles.tabEmpty}>Nenhuma conta nesta aba com os filtros atuais.</p>}
    {pages > 1 ? <nav className={styles.pagination} aria-label={`Paginação: ${title.toLowerCase()}`}>
      {page > 1 ? <Link href={pageHref(filters, page - 1)}>Anterior</Link> : <span/>}
      <span>{page} / {pages}</span>
      {page < pages ? <Link href={pageHref(filters, page + 1)}>Próxima</Link> : <span/>}
    </nav> : null}
  </section>;
}

function AccountCard({ account, review, readOnly }: { account: ConsumptionAccount; review: ReviewData; readOnly: boolean }) {
  return <article className={styles.account}>
    <div className={styles.accountTop}>
      <div className={styles.room}><span>Suíte</span><strong>{account.room_number}</strong><small>{account.guest_slot === "unica" ? "Conta da suíte" : account.guest_slot.replaceAll("_", " ")}</small></div>
      <div className={styles.accountHeading}>
        <div className={styles.guest}><span>Hóspede</span><strong>{review.guestName ?? "Sem nome verificado"}</strong></div>
        <div className={styles.badges}>
          <span className={`${styles.badge} ${account.status === "paid" ? styles.badgePaid : account.status === "closed_pending_payment" ? styles.badgePending : ""}`}>{statusLabel[account.status]}</span>
          {review.exclusion?.excluded ? <span className={styles.badge}>Excluída localmente</span>
            : account.status !== "open" && account.totals.total_cents === 0 ? <span className={`${styles.badge} ${styles.badgeLinked}`}>Sem cobrança</span>
              : review.localReview?.state === "linked" || review.localReview?.state === "finalized" || review.imported?.status === "active"
                ? <span className={`${styles.badge} ${styles.badgeLinked}`}>Associada</span> : null}
        </div>
        <p>{account.items.length} {account.items.length === 1 ? "produto" : "produtos"} · Atualizada em {dateTime(account.updated_at)}</p>
        {review.checkoutDate ? <p className={styles.checkoutDate}>Check-out da reserva: <strong>{stayDate(review.checkoutDate)}</strong></p> : null}
      </div>
      <div className={styles.amount}><span>Total da conta</span><strong>{money(account.totals.total_cents)}</strong></div>
    </div>
    <details className={styles.details}>
      <summary>Ver itens e composição <span aria-hidden="true">⌄</span></summary>
      <div className={styles.detailBody}>
        {account.items.length ? <ul className={styles.items}>{account.items.map(item => <li key={item.id}>
          <div><strong>{item.description}</strong><span>{item.category === "pool_bar" ? "Bar da piscina" : "Frigobar"} · {item.quantity} un.</span></div>
          <b>{money(item.total_cents)}</b>
        </li>)}</ul> : <p className={styles.noItems}>Ainda não há produtos nesta conta.</p>}
        <dl className={styles.composition}>
          <div><dt>Produtos</dt><dd>{money(account.totals.gross_cents)}</dd></div>
          <div><dt>Taxa de serviço</dt><dd>{money(account.totals.service_charge_cents)}</dd></div>
          <div><dt>Total informado pelo app</dt><dd>{money(account.totals.total_cents)}</dd></div>
          <div><dt>Pagamento informado pelo app</dt><dd>{account.totals.reported_paid_cents === null ? "Não registrado" : money(account.totals.reported_paid_cents)}</dd></div>
        </dl>
        <p className={styles.disclaimer}>Pagamento informado pelo app não comprova entrada financeira nem quita a reserva neste sistema.</p>
      </div>
    </details>
    <ConsumptionReview
      accountId={account.account_id} version={account.version} totalCents={account.totals.total_cents}
      suggestedId={account.reservation.stays_id} importedId={review.imported?.reservationExternalId ?? null}
      importedReference={review.imported?.reservationReference ?? null} distributedCents={review.imported?.distributedCents ?? 0}
      importedAmountCents={review.imported?.amountCents ?? null} importedSourceAmountCents={review.imported?.sourceAmountCents ?? null} importedVersion={review.imported?.sourceVersion ?? null}
      importedStatus={review.imported?.status ?? null}
      localReview={review.localReview} exclusion={review.exclusion} readOnly={readOnly}
      sourceReady={review.sourceReady} eligible={account.status !== "open" && account.totals.total_cents > 0}
      candidates={review.candidates}/>
  </article>;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** Alerta: hóspede saiu (check-out antes de hoje, data de Brasília) e a conta do app continua sem pagamento. */
function AfterCheckoutAlert({ read, today, references }: { read: UnpaidConsumptionRead; today: string; references: Map<string, string> }) {
  const bills = read.state === "ready" ? [...read.bills].sort((a, b) => (a.stayCheckOut ?? "").localeCompare(b.stayCheckOut ?? "")
    || a.roomNumber.localeCompare(b.roomNumber, "pt-BR", { numeric: true })) : [];
  return <section className={styles.afterCheckout} aria-labelledby="consumption-after-checkout-title" role={bills.length ? "alert" : undefined}>
    <h2 id="consumption-after-checkout-title">Contas abertas depois do check-out {read.state === "ready" ? <span>{bills.length}</span> : null}</h2>
    <p>Contas do app das camareiras sem pagamento cujo check-out já passou. Feche e receba a conta, ou combine o pagamento com o hóspede.</p>
    {read.state !== "ready" ? <p className={styles.reviewNotice} role="status" data-consumption-issue={read.issue}>Não foi possível conferir as contas depois do check-out agora. Referência: {read.issue}.</p>
      : !bills.length ? <p className={styles.afterCheckoutEmpty}>Nenhuma conta aberta de hóspede que já saiu.</p>
        : <ul>{bills.map(bill => {
          const reference = bill.reservationExternalId ? references.get(bill.reservationExternalId) : undefined;
          const days = bill.stayCheckOut ? daysBetween(bill.stayCheckOut, today) : null;
          return <li key={bill.accountId} data-after-checkout={bill.accountId}>
            <div><b>Suíte {bill.roomNumber}</b> · {bill.guestName ?? "Hóspede sem nome no app"}
              <small>{bill.status === "open" ? "Conta aberta" : "Conta fechada · pagamento pendente"}
                {bill.stayCheckOut ? ` · Check-out em ${stayDate(bill.stayCheckOut)} (há ${days} ${days === 1 ? "dia" : "dias"})` : ""}
                {" · "}{reference ? <Link href={gestaoPath(`/reservas/${encodeURIComponent(reference)}`)}>Reserva {reference}</Link>
                  : bill.reservationExternalId ? "Reserva não localizada na Stays" : "Sem reserva vinculada"}</small></div>
            <strong>{money(bill.totalCents)}</strong>
          </li>;
        })}</ul>}
  </section>;
}

export default async function ConsumptionPage({ searchParams }: { searchParams: Promise<Filters> }) {
  // Stays can start while the complete saved account snapshot is read.
  const staysPromise = getStaysHospitalitySnapshotForPage();
  const today = todayKey();
  const [dashboard, requested, cookieStore, afterCheckout] = await Promise.all([getConsumptionDashboardSourceForPage(), searchParams, cookies(),
    listUnpaidConsumptionAfterCheckout(today)]);
  const { result, rooms } = dashboard;
  const readOnly = getBoundSessionIdentity(cookieStore.getAll())?.readOnly === true;
  const importEnabled = process.env.CONSUMOS_CHARGE_IMPORT_ENABLED === "true";
  const q = (requested.q ?? "").trim().slice(0, 60);
  const tab: ConsumptionTab = requested.tab === "closed" || requested.tab === "finalized" || requested.tab === "excluded" ? requested.tab : "open";
  const link = ["linked", "unlinked"].includes(requested.link ?? "") ? requested.link ?? "" : "";
  const accounts = result.state === "ready" ? result.accounts : [];
  const [stays, imported, local, exclusions] = await Promise.all([
    accounts.length ? staysPromise : staysPromise.then(() => null, () => null),
    result.state === "ready" ? listImportedConsumptionCharges(accounts.map(item => item.account_id))
      : Promise.resolve({ state: "unavailable" as const, charges: [] as ImportedConsumptionCharge[] }),
    result.state === "ready" ? listConsumptionReviews(accounts.map(item => item.account_id))
      : Promise.resolve({ state: "unavailable" as const, reviews: [] as ConsumptionReviewState[] }),
    result.state === "ready" ? listConsumptionExclusions(accounts.map(item => item.account_id))
      : Promise.resolve({ state: "unavailable" as const, exclusions: [] as ConsumptionExclusion[] }),
  ]);
  const importedByAccount = new Map(imported.charges.map(item => [item.accountId, item]));
  const localByAccount = new Map(local.reviews.map(item => [item.accountId, item]));
  const exclusionByAccount = new Map(exclusions.exclusions.map(item => [item.accountId, item]));
  const classificationReady = local.state === "connected" && imported.state === "connected" && exclusions.state === "connected";
  const filtered = (classificationReady ? accounts : []).filter(account => (!q || account.room_number.toLocaleLowerCase("pt-BR").includes(q.toLocaleLowerCase("pt-BR"))
      || localByAccount.get(account.account_id)?.reservationReference?.toLocaleLowerCase("pt-BR").includes(q.toLocaleLowerCase("pt-BR")))
    && (!link || account.reservation.link_status === link))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.account_id.localeCompare(b.account_id));
  const associated = (account: ConsumptionAccount) => {
    const review = localByAccount.get(account.account_id);
    return (review?.state === "linked" || review?.state === "finalized") && Boolean(review.reservationExternalId)
      || importedByAccount.get(account.account_id)?.status === "active";
  };
  const finalized = (account: ConsumptionAccount) => account.status !== "open"
    && (account.totals.total_cents === 0 || associated(account));
  const excluded = (account: ConsumptionAccount) => exclusionByAccount.get(account.account_id)?.excluded === true;
  const openAccounts = filtered.filter(account => account.status === "open" && !excluded(account));
  const finalizedAccounts = filtered.filter(account => finalized(account) && !excluded(account));
  const closedAccounts = filtered.filter(account => account.status !== "open" && !finalized(account) && !excluded(account));
  const excludedAccounts = filtered.filter(excluded);
  const selectedAccounts = tab === "open" ? openAccounts : tab === "finalized" ? finalizedAccounts
    : tab === "excluded" ? excludedAccounts : closedAccounts;
  const page = currentPage(requested.page, selectedAccounts.length);
  const visibleAccounts = selectedAccounts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const reservationsById = new Map(stays?.state === "connected" ? stays.reservations.map(item => [item.externalId, item] as const) : []);
  const sourceReady = dashboard.canOperate && result.state === "ready" && Boolean(rooms)
    && stays?.state === "connected" && stays.complete && imported.state === "connected"
    && local.state === "connected" && exclusions.state === "connected"
    && importEnabled;
  const neededReservationIds = new Set(visibleAccounts.flatMap(account => [
    account.reservation.stays_id,
    localByAccount.get(account.account_id)?.reservationExternalId,
    importedByAccount.get(account.account_id)?.reservationExternalId,
  ].filter((value): value is string => Boolean(value))));
  const candidateReservations = sourceReady && stays?.state === "connected"
    ? stays.reservations.filter(item => neededReservationIds.has(item.externalId)
      && ["reserved", "booked", "contract"].includes(item.status) && item.currency === "BRL") : [];
  const linkedReservations = visibleAccounts.flatMap(account => {
    const importedCharge = importedByAccount.get(account.account_id);
    const externalId = localByAccount.get(account.account_id)?.reservationExternalId
      ?? (importedCharge?.status === "active" ? importedCharge.reservationExternalId : account.reservation.stays_id);
    const reservation = externalId ? reservationsById.get(externalId) : null;
    return reservation ? [reservation] : [];
  });
  const nameReservations = [...new Map([...candidateReservations, ...linkedReservations]
    .map(item => [item.externalId, item] as const)).values()];
  const namesMissingFromStays = nameReservations.filter(item => !verifiedGuestName(item.primaryGuestName));
  const storedGuestNames = namesMissingFromStays.length
    ? await listKnownGuestNamesByReservation(namesMissingFromStays.map(item => item.externalId)) : new Map<string, string>();
  const unresolvedNames = namesMissingFromStays.filter(item =>
    !verifiedGuestName(storedGuestNames.get(item.externalId)));
  const enrichedGuestNames = unresolvedNames.length ? await getVisiblePrimaryGuestNames(
    unresolvedNames.map(item => ({ ...item, primaryGuestName: null }))) : new Map<string, string>();
  const guestNameFor = (externalId: string) => verifiedGuestName(reservationsById.get(externalId)?.primaryGuestName)
    ?? verifiedGuestName(storedGuestNames.get(externalId)) ?? verifiedGuestName(enrichedGuestNames.get(externalId));
  const reviews = new Map<string, ReviewData>();
  for (const account of visibleAccounts) {
    const room = rooms?.find(item => item.id === account.room_id && item.number === account.room_number);
    const importedCharge = importedByAccount.get(account.account_id) ?? null;
    const localReview = localByAccount.get(account.account_id) ?? null;
    const externalId = localReview?.reservationExternalId
      ?? (importedCharge?.status === "active" ? importedCharge.reservationExternalId : account.reservation.stays_id);
    const candidates = sourceReady && room?.stays_listing_id
      ? candidateReservations.filter(item => item.listingId === room.stays_listing_id
        && (item.externalId === account.reservation.stays_id || item.externalId === externalId))
        .map(item => ({ externalId: item.externalId, reference: item.reference,
          guest: guestNameFor(item.externalId) ?? "Nome indisponível",
          dates: `${stayDate(item.checkInDate)} a ${stayDate(item.checkOutDate)}` })) : [];
    reviews.set(account.account_id, { candidates, imported: importedCharge, localReview,
      exclusion: exclusionByAccount.get(account.account_id) ?? null,
      sourceReady: Boolean(sourceReady && room?.stays_listing_id),
      guestName: externalId ? guestNameFor(externalId) : null,
      checkoutDate: externalId ? reservationsById.get(externalId)?.checkOutDate ?? null : null });
  }
  const filters = { q, tab, link };
  // Código da reserva para o link do alerta; sem a Stays, o alerta aparece sem o link.
  const alertStays = afterCheckout.state === "ready" && afterCheckout.bills.some(bill => bill.reservationExternalId)
    ? stays ?? await staysPromise.catch(() => null) : null;
  const alertReferences = new Map(alertStays?.state === "connected" ? alertStays.reservations.map(item => [item.externalId, item.reference] as const) : []);
  const unlinked = accounts.filter(account => account.reservation.link_status === "unlinked").length;

  return <section className={styles.workspace}>
    <header className={styles.hero}>
      <div><p className={styles.kicker}>Hospedagem / Conferência</p><h1>Consumo</h1>
        <p>Contas de frigobar e bar da piscina, lidas direto do sistema da pousada.</p></div>
      <span className={styles.environment}>Origem em leitura · Dados reais</span>
    </header>
    <div className={styles.syncLine}><ReservationAutoRefresh description="Contas e vínculos são conferidos a cada 60s" syncingLabel="Conferindo consumos…"/></div>
    <ConsumptionAutoAssociation enabled={!readOnly && importEnabled}/>
    <AfterCheckoutAlert read={afterCheckout} today={today} references={alertReferences}/>
    {dashboard.state === "stored" ? <p className={styles.reviewNotice} role="status">
      Dados salvos de {dashboard.observedAt ? dateTime(dashboard.observedAt) : "sincronização anterior"}.
      {dashboard.canOperate ? " Conferindo novidades em segundo plano; a origem será validada novamente ao salvar." : " Conferindo a origem; ações ficam pausadas até a próxima atualização."}
    </p> : null}
    {result.state !== "ready" ? <section className={styles.emptyState} role="status" data-consumption-issue={result.issue}>
      <h2>Não foi possível consultar os consumos</h2>
      <p>{`A leitura das contas falhou ou veio incompleta. Nenhuma conta parcial será exibida; tente novamente mais tarde. Referência: ${result.issue}.`}</p>
    </section> : <>
      <div className={styles.overview} aria-label="Resumo das contas de consumo">
        <div><span>Contas encontradas</span><strong>{accounts.length}</strong><small>Todos os estados</small></div>
        <div><span>Aguardam associação</span><strong>{classificationReady ? closedAccounts.length : "—"}</strong><small>Contas encerradas sem reserva vinculada</small>
          {classificationReady && closedAccounts.length > 0 ? <Link className={styles.pendingOverviewLink}
            href={pageHref({ q, link, tab: "closed" }, 1)} aria-current={tab === "closed" ? "page" : undefined}
            aria-label={`Revisar ${closedAccounts.length} ${closedAccounts.length === 1 ? "conta pendente" : "contas pendentes"} de associação`}>
            Revisar pendências <span aria-hidden="true">→</span>
          </Link> : null}</div>
        <div><span>Finalizadas</span><strong>{classificationReady ? finalizedAccounts.length : "—"}</strong><small>Associadas ou fechadas sem valor</small></div>
      </div>
      <div className={styles.sectionHeading}><div><p className={styles.kicker}>Visão operacional</p><h2>Contas do app</h2></div><p>Contas com ID Stays e suíte conferidos são associadas automaticamente. A integração não dá baixa financeira.</p></div>
      {!classificationReady ? <p className={styles.reviewNotice} role="status">A conferência local está indisponível. As contas não serão classificadas até ser possível identificar seus vínculos com segurança.</p> : null}
      <nav className={styles.tabs} aria-label="Etapas do consumo">
        {([ ["open", "Abertas", openAccounts.length], ["finalized", "Finalizadas", finalizedAccounts.length],
          ["excluded", "Excluídos", excludedAccounts.length] ] as const).map(([key, label, count]) =>
          <Link key={key} href={pageHref({ q, link, tab: key }, 1)} aria-current={tab === key ? "page" : undefined}>
            {label}<span>{count}</span>
          </Link>)}
      </nav>
      <form action={gestaoPath("/consumo")} className={styles.filters} method="get">
        <input type="hidden" name="tab" value={tab}/>
        <label>Buscar suíte ou reserva<input name="q" type="search" defaultValue={q} placeholder="Número da suíte ou código" maxLength={60}/></label>
        <label>ID na origem<select name="link" defaultValue={link}><option value="">Todos</option><option value="linked">ID da reserva informado</option><option value="unlinked">Sem ID da reserva</option></select></label>
        <button type="submit">Filtrar</button>
        {(q || link) && <Link href={pageHref({ tab }, 1)}>Limpar</Link>}
      </form>
      <p className={styles.results} aria-live="polite">{selectedAccounts.length} {selectedAccounts.length === 1 ? "conta" : "contas"} nesta etapa · {unlinked} sem ID Stays no total</p>
      {filtered.length ? <AccountGroup title={tab === "open" ? "Abertas" : tab === "closed" ? "Pendentes de associação" : tab === "excluded" ? "Excluídos" : "Finalizadas"}
        description={tab === "open" ? "A conta ainda pode mudar no app; a associação não cria cobrança enquanto estiver aberta." : tab === "closed"
          ? "Contas fechadas com valor, ainda sem reserva associada. A associação lança a cobrança local." : tab === "excluded"
            ? "Contas retiradas da operação local; o app de origem permanece intacto." : "Contas associadas à reserva ou fechadas sem valor. A associação não confirma pagamento."}
        accounts={selectedAccounts} page={page} filters={filters} tab={tab} reviews={reviews} readOnly={readOnly || !dashboard.canOperate}/>
        : <div className={styles.emptyState}>
          <h3>{!classificationReady ? "Conferência indisponível" : accounts.length === 0 ? "Nenhuma conta de consumo registrada" : "Nenhuma conta neste recorte"}</h3>
          <p>{!classificationReady ? "Tente novamente mais tarde; nenhuma conta será exibida em uma etapa possivelmente incorreta." : accounts.length === 0
            ? "A leitura funcionou, mas ainda não há contas de frigobar ou bar registradas no sistema."
            : "Altere os filtros para consultar outras contas."}</p>
        </div>}
    </>}
  </section>;
}
