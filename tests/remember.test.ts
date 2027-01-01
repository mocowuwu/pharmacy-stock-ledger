import { describe, expect, it } from "vitest";
import { recall, remember, type Kept } from "@/lib/ui/remember";

const book = "/clinic?day=2027-01-05&view=week&employee=a,b";

describe("a screen as it was left", () => {
  it("is led back to with its choices, and with the day only until tomorrow", () => {
    const kept = remember({}, book, null, "today");
    expect(recall(kept, "/clinic", "today")).toBe("/clinic?view=week&employee=a%2Cb&day=2027-01-05");
    expect(recall(kept, "/clinic", "tomorrow")).toBe("/clinic?view=week&employee=a%2Cb");
  });

  it("forgets a filter that was cleared, and nothing when a bare link lands there", () => {
    const kept = remember({}, book, null, "today");
    expect(remember(kept, "/clinic", "/clinic/clients", "today")).toBe(kept);
    expect(recall(remember(kept, "/clinic", book, "today"), "/clinic", "today")).toBe("/clinic");
  });

  it("does not open the same ticket again, or change a link that asks for something", () => {
    let kept: Kept = remember({}, book, null, "today");
    kept = remember(kept, "/clinic?ticket=1", "/clinic/list", "today");
    expect(recall(kept, "/clinic", "today")).toContain("view=week");
    expect(recall(kept, "/clinic?book=1", "today")).toBe("/clinic?book=1");
  });
});
