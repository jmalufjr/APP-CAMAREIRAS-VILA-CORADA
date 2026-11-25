import { describe, expect, it } from "vitest";
import { buildSiegPeriodCoverage } from "./coverage-periods";

describe("SIEG period coverage", () => {
  it("distinguishes a missing month, incomplete cut, difference and month-end export", () => {
    const result = buildSiegPeriodCoverage([
      { period: "2026-01", cutoff_date: "2026-01-31", source_rows: 4, imported_rows: 4 },
      { period: "2026-02", cutoff_date: "2026-02-28", source_rows: 3, imported_rows: 2 },
      { period: "2026-03", cutoff_date: "2026-03-27", source_rows: 2, imported_rows: 2 },
    ], "2026-04");
    expect(result.map(row => row.status)).toEqual(["month_end", "mismatch", "partial", "not_collected"]);
    expect(result[3]).toMatchObject({ cutoffDate: null, sourceRows: null, importedRows: null });
  });

  it("does not imply full coverage for an empty archive or invent future months", () => {
    expect(buildSiegPeriodCoverage([], "2026-01")).toHaveLength(1);
    expect(buildSiegPeriodCoverage([], "2025-12")).toEqual([]);
    expect(buildSiegPeriodCoverage([], "2026-13")).toEqual([]);
  });
});
