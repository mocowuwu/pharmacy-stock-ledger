import { describe, expect, it } from "vitest";
import { weekSummary } from "./week-summary";

const names = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const name = (d: number) => names[d];
type Day = { weekday: number; isOff: boolean; startMinute: number | null; endMinute: number | null };
const open = (weekday: number, start: number, end: number): Day => ({ weekday, isOff: false, startMinute: start, endMinute: end });
const off = (weekday: number): Day => ({ weekday, isOff: true, startMinute: null, endMinute: null });

describe("weekSummary", () => {
  it("joins a run of days that keep the same hours", () => {
    const week = [1, 2, 3, 4, 5, 6].map((d) => open(d, 480, 960)).concat(off(7));
    expect(weekSummary(week, name)).toEqual(["Mon–Sat · 08:00–16:00"]);
  });

  it("gives each set of hours its own line, and breaks runs at a day off", () => {
    const week = [open(1, 480, 960), open(2, 480, 960), off(3), open(4, 480, 960), open(6, 540, 780)];
    expect(weekSummary(week, name)).toEqual(["Mon, Tue, Thu · 08:00–16:00", "Sat · 09:00–13:00"]);
  });

  it("shows an overnight shift as the clock reads it", () => {
    const week = [1, 2, 3, 4, 5, 6, 7].map((d) => open(d, 1320, 360));
    expect(weekSummary(week, name)).toEqual(["Mon–Sun · 22:00–06:00"]);
  });

  it("says nothing for a clinic with no open day", () => {
    expect(weekSummary([off(1), off(2)], name)).toEqual([]);
  });
});
