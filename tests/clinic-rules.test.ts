import { describe, expect, it } from "vitest";
import {
  bookingIssues,
  occurrences,
  pickResource,
  type Busy,
  type ProposedLine,
  type RuleSet,
} from "@/lib/clinic/scheduling";
import { depositFor, ticketTotals } from "@/lib/clinic/totals";
import { formsNeeded, formStatus, unanswered } from "@/lib/clinic/forms";
import { normalisePhone, whatsappLink } from "@/lib/clinic/phone";
import { instantAt } from "@/lib/attendance/schedule";

const ZONE = "Asia/Jakarta";
const DAY = "2027-03-01"; // a Monday
const at = (minute: number, day = DAY) => instantAt(day, minute, ZONE);
const now = { instant: at(480), day: DAY };
const warn: RuleSet = {
  overlap: "warn", notWorking: "warn", past: "warn", oddHours: "warn", limitation: "block", resource: "warn",
};

function line(over: Partial<ProposedLine> & { startMinute?: number; minutes?: number } = {}): ProposedLine {
  const startMinute = over.startMinute ?? 600;
  return {
    day: DAY, startMinute, start: at(startMinute), end: at(startMinute + (over.minutes ?? 60)),
    employeeId: "e1", employeeName: "Dewi", serviceName: "Facial", resourceId: null, resourceName: null,
    needsResource: false, allowed: true, shift: { start: 540, end: 1020 }, ...over,
  };
}
const busy = (from: number, to: number, over: Partial<Busy> = {}): Busy => ({
  kind: "ticket", employeeId: "e1", resourceId: null, start: at(from), end: at(to), ...over,
});
const rules = (issues: ReturnType<typeof bookingIssues>) => issues.map((i) => i.rule).sort();

describe("scheduling rules", () => {
  it("finds nothing wrong with a free hour in the shift", () => {
    expect(bookingIssues([line()], [], warn, now)).toEqual([]);
  });

  it("lets one appointment start the minute another ends", () => {
    expect(bookingIssues([line()], [busy(540, 600), busy(660, 720)], warn, now)).toEqual([]);
    expect(rules(bookingIssues([line()], [busy(540, 601)], warn, now))).toEqual(["overlap"]);
  });

  it("counts the time blocked around an appointment against its neighbours", () => {
    expect(rules(bookingIssues([line()], [busy(660, 720)], warn, now, { before: 0, after: 15 }))).toEqual(["overlap"]);
  });

  it("sees two lines of one booking landing on the same person at once", () => {
    expect(rules(bookingIssues([line(), line({ startMinute: 630 })], [], warn, now))).toEqual(["overlap"]);
  });

  it("flags work outside the shift, on a day off, in the past and at odd hours", () => {
    expect(rules(bookingIssues([line({ startMinute: 990 })], [], warn, now))).toEqual(["notWorking"]);
    expect(rules(bookingIssues([line({ shift: null })], [], warn, now))).toEqual(["notWorking"]);
    expect(rules(bookingIssues([line({ startMinute: 390 })], [], warn, now))).toEqual(["notWorking", "oddHours", "past"]);
  });

  it("carries each rule's own level, and says nothing about one switched off", () => {
    const [issue] = bookingIssues([line({ allowed: false })], [], warn, now);
    expect(issue).toMatchObject({ rule: "limitation", level: "block" });
    expect(bookingIssues([line()], [busy(600, 660)], { ...warn, overlap: "off" }, now)).toEqual([]);
  });

  it("wants a room when the service needs one", () => {
    expect(rules(bookingIssues([line({ needsResource: true })], [], warn, now))).toEqual(["resource"]);
    const taken = busy(600, 660, { employeeId: "e2", resourceId: "r1" });
    expect(rules(bookingIssues([line({ needsResource: true, resourceId: "r1" })], [taken], warn, now))).toEqual(["resource"]);
    expect(pickResource(["r1", "r2"], [taken], { start: at(630), end: at(690) })).toBe("r2");
    expect(pickResource(["r1"], [taken], { start: at(630), end: at(690) })).toBeNull();
  });
});

describe("recurrence", () => {
  it("lands on the chosen weekdays, never before the first day", () => {
    expect(
      occurrences("2027-03-03", { frequency: "weekly", interval: 1, weekdays: [1, 3], until: "2027-03-15" }),
    ).toEqual(["2027-03-03", "2027-03-08", "2027-03-10", "2027-03-15"]);
  });
  it("skips weeks", () => {
    expect(
      occurrences(DAY, { frequency: "weekly", interval: 2, weekdays: [], until: "2027-04-01" }),
    ).toEqual(["2027-03-01", "2027-03-15", "2027-03-29"]);
  });
  it("skips a month with no such day instead of sliding into the next", () => {
    expect(
      occurrences("2027-01-31", { frequency: "monthly", interval: 1, weekdays: [], until: "2027-05-31" }),
    ).toEqual(["2027-01-31", "2027-03-31", "2027-05-31"]);
  });
  it("stops at a year of visits", () => {
    expect(
      occurrences(DAY, { frequency: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5, 6, 7], until: "2099-01-01" }),
    ).toHaveLength(53);
  });
});

describe("ticket totals", () => {
  const service = { kind: "service" as const, qty: 1, unitPrice: 100_000, discount: 10_000, taxable: true };
  const product = { kind: "product" as const, qty: 2, unitPrice: 50_000, discount: 0, taxable: true };
  const card = { kind: "gift_card" as const, qty: 1, unitPrice: 500_000, discount: 0, taxable: false };

  it("adds PPN on top of services and products, never on a gift card", () => {
    const totals = ticketTotals([service, product, card], { mode: "exclusive", rateBps: 1_100 });
    expect(totals).toMatchObject({
      services: 90_000, servicesTax: 9_900, products: 111_000, prepaid: 500_000, tax: 20_900, discount: 10_000, total: 710_900,
    });
  });
  it("finds PPN inside the price without charging more", () => {
    const totals = ticketTotals([service], { mode: "inclusive", rateBps: 1_100 });
    expect(totals.total).toBe(90_000);
    expect(totals.servicesTax).toBe(8_919);
  });
  it("works out a deposit, never more than the price", () => {
    expect(depositFor({ depositMode: "percent", depositValue: 5_000 }, 300_000)).toBe(150_000);
    expect(depositFor({ depositMode: "fixed", depositValue: 400_000 }, 300_000)).toBe(300_000);
    expect(depositFor({ depositMode: "none", depositValue: 0 }, 300_000)).toBe(0);
  });
});

describe("forms on an appointment", () => {
  const visit = { ticketId: "t2", serviceIds: ["s1"], on: at(600) };
  const rule = (requirement: "every" | "first" | "expires") => ({
    id: "f1", requirement, expiresMonths: requirement === "expires" ? 6 : null, serviceIds: ["s1"],
  });
  const earlier = { formId: "f1", ticketId: "t1", createdAt: at(600, "2026-10-01") };
  const old = { ...earlier, createdAt: at(600, "2026-08-01") };
  const status = (r: ReturnType<typeof rule>, a: Array<typeof earlier>) => formStatus(formsNeeded([r], a, visit));

  it("asks again every visit, once ever, or when it has expired", () => {
    expect(status(rule("every"), [earlier])).toBe("missing");
    expect(status(rule("first"), [old])).toBe("done");
    expect(status(rule("expires"), [earlier])).toBe("done");
    expect(status(rule("expires"), [old])).toBe("missing");
  });
  it("shows nothing when no form applies", () => {
    expect(formStatus(formsNeeded([rule("every")], [], { ...visit, serviceIds: ["s9"] }))).toBe("none");
  });
  it("names the required questions left blank", () => {
    expect(
      unanswered(
        [
          { id: "a", type: "short", label: "A", required: true },
          { id: "b", type: "multiple", label: "B", required: true, options: ["x"] },
          { id: "c", type: "short", label: "C" },
          { id: "d", type: "header", label: "D", required: true },
        ],
        { a: "  ", b: [] },
      ),
    ).toEqual(["a", "b"]);
  });
});

describe("phone numbers", () => {
  it("stores every way of writing one number the same way", () => {
    for (const typed of ["0812-3456-7890", "62 812 3456 7890", "+62 812 3456 7890", "81234567890"]) {
      expect(normalisePhone(typed), typed).toBe("+6281234567890");
    }
    expect(normalisePhone("+65 9123 4567")).toBe("+6591234567");
    expect(normalisePhone("12345")).toBeNull();
    expect(normalisePhone("n/a")).toBeNull();
  });
  it("opens a WhatsApp chat with the message written", () => {
    expect(whatsappLink("+6281234567890", "Halo & selamat")).toBe("https://wa.me/6281234567890?text=Halo%20%26%20selamat");
  });
});
