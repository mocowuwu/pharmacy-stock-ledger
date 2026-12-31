import { describe, expect, it } from "vitest";
import { paidDays } from "@/lib/clinic/hours";

describe("which hours are paid", () => {
  const clock = (day: string, minutes: number, byManager = false) => ({ day, minutes, byManager });
  const seen = (day: string, minutes: number) => ({ day, minutes });

  it("takes attendance over a person's own clock, and never adds the two", () => {
    expect(paidDays([clock("2026-03-02", 600)], [seen("2026-03-02", 480)])).toEqual([{ day: "2026-03-02", minutes: 480, source: "attendance" }]);
  });
  it("lets what a manager wrote put a day right, with everything else written that day", () => {
    expect(paidDays([clock("2026-03-02", 240), clock("2026-03-02", 120, true)], [seen("2026-03-02", 480)]))
      .toEqual([{ day: "2026-03-02", minutes: 360, source: "manager" }]);
  });
  it("keeps the time clock for a day attendance knows nothing about", () => {
    expect(paidDays([clock("2026-03-03", 300)], [seen("2026-03-02", 200), seen("2026-03-02", 100)])).toEqual([
      { day: "2026-03-02", minutes: 300, source: "attendance" },
      { day: "2026-03-03", minutes: 300, source: "clock" },
    ]);
  });
  it("does not let the clock get round an attendance day that came to nothing", () => {
    expect(paidDays([clock("2026-03-02", 480)], [seen("2026-03-02", 0)])).toEqual([{ day: "2026-03-02", minutes: 0, source: "attendance" }]);
  });
});
