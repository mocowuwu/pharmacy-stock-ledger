import { describe, expect, it } from "vitest";
import { compareShown, sortValue } from "@/lib/format/sort";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";

const sorted = (list: string[], direction: 1 | -1 = 1) => [...list].sort((a, b) => compareShown(a, b, direction));

describe("sorting a list by what it shows", () => {
  it("puts money in order by amount, not by its letters", () => {
    expect(sorted([1_500_000, 9_000, 15_000, -5_000].map((n) => formatMoney(n)))).toEqual([-5_000, 9_000, 15_000, 1_500_000].map((n) => formatMoney(n)));
  });

  it("puts dates in order in both languages", () => {
    for (const locale of ["id", "en"] as const) {
      const days = ["2027-05-02", "2026-12-31", "2027-10-15", "2027-08-01"].map((d) => formatDate(d, locale));
      expect(sorted(days)).toEqual(["2026-12-31", "2027-05-02", "2027-08-01", "2027-10-15"].map((d) => formatDate(d, locale)));
      const late = formatDateTime(new Date("2026-12-31T09:00:00Z"), locale);
      const early = formatDateTime(new Date("2026-12-31T02:00:00Z"), locale);
      expect(sorted([late, early])).toEqual([early, late]);
    }
  });

  it("reads counts, decimals and names", () => {
    expect(sorted(["12 tablet", "2 tablet", "1.200 tablet"])).toEqual(["2 tablet", "12 tablet", "1.200 tablet"]);
    expect([sortValue("12.5%"), sortValue("1,500"), sortValue("09:30")]).toEqual([12.5, 1500, 570]);
    expect(sorted(["budi", "Ayu", "Item 10", "Item 2"])).toEqual(["Ayu", "budi", "Item 2", "Item 10"]);
  });

  it("keeps empty cells last both ways", () => {
    expect(sorted(["", "b", "a"])).toEqual(["a", "b", ""]);
    expect(sorted(["", "b", "a"], -1)).toEqual(["b", "a", ""]);
  });
});
