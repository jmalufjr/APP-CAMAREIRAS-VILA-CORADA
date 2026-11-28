export type SiegCoverageRow = {
  period: string;
  cutoff_date: string;
  source_rows: number;
  imported_rows: number;
};

export type PeriodCoverage = {
  period: string;
  status: "not_collected" | "mismatch" | "partial" | "month_end";
  cutoffDate: string | null;
  sourceRows: number | null;
  importedRows: number | null;
};

function lastDay(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return `${period}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`;
}

/** Coverage is about SIEG exports only; even a month-end match is not accounting reconciliation. */
export function buildSiegPeriodCoverage(rows: readonly SiegCoverageRow[], throughPeriod: string): PeriodCoverage[] {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(throughPeriod) || throughPeriod < "2026-01") return [];
  const byPeriod = new Map(rows.map(row => [row.period, row]));
  const periods: PeriodCoverage[] = [];
  for (let year = 2026; year <= Number(throughPeriod.slice(0, 4)); year++) {
    for (let month = 1; month <= 12; month++) {
      const period = `${year}-${String(month).padStart(2, "0")}`;
      if (period > throughPeriod) return periods;
      const row = byPeriod.get(period);
      periods.push({
        period,
        status: !row ? "not_collected" : row.imported_rows !== row.source_rows ? "mismatch"
          : row.cutoff_date < lastDay(period) ? "partial" : "month_end",
        cutoffDate: row?.cutoff_date ?? null,
        sourceRows: row?.source_rows ?? null,
        importedRows: row?.imported_rows ?? null,
      });
    }
  }
  return periods;
}
