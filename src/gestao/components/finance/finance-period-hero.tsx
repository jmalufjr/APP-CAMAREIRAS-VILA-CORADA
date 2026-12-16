import Link from "next/link";
import { FinancialAreaHeading } from "./financial-area-heading";
import { recentMonths } from "@/gestao/lib/finance/transaction-classification";
import type { PeriodQuery } from "@/gestao/lib/finance/transactions-view";
import styles from "./finance-period-hero.module.css";

const monthChip = (month: string) => new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`)).replace(". de ", "/").replace(" de ", "/");

/** Topo das telas financeiras com período: título de um lado, meses do outro. Sem `period`, só o título. */
export function FinancePeriodHero({ title, description, today, period, hrefFor }: {
  title: string; description: string; today: string; period: PeriodQuery | null; hrefFor: (period: PeriodQuery) => string;
}) {
  const months = recentMonths(today, 6);
  if (period?.month && !months.includes(period.month)) months.push(period.month);
  return <div className={styles.hero}>
    <FinancialAreaHeading active="receipts" eyebrow="Financeiro" title={title} description={description}/>
    {period ? <nav className={styles.months} aria-label="Período">
      <Link href={hrefFor({ month: null, dateFrom: null, dateTo: null })} scroll={false} aria-current={!period.dateFrom && !period.dateTo ? "true" : undefined}>Tudo</Link>
      {months.map(month => <Link key={month} href={hrefFor({ month, dateFrom: null, dateTo: null })} scroll={false} aria-current={period.month === month ? "true" : undefined}>{monthChip(month)}</Link>)}
    </nav> : null}
  </div>;
}
