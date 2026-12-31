import { describe, expect, it } from "vitest";
import { dueDate, dueDays } from "../src/invoicing/dueDate.ts";

describe("invoice due dates from payment terms", () => {
  it("reads the days the terms name", () => {
    expect(dueDays("Net 30")).toBe(30);
    expect(dueDays("2% 10, net 30")).toBe(30);
    expect(dueDays("NET45")).toBe(45);
    expect(dueDays("60 days")).toBe(60);
    expect(dueDays("COD")).toBe(0);
    expect(dueDays("Due on receipt")).toBe(0);
    expect(dueDays("Pro forma")).toBe(0);
    expect(dueDays("")).toBeNull();
    expect(dueDays("As agreed")).toBeNull();
  });

  it("counts end-of-month terms from the end of the invoice's month", () => {
    const due = (terms: string, on = "2026-11-27") => dueDate(terms, on);
    for (const terms of [
      "Net 30 EOM",
      "30 days EOM",
      "30 EOM",
      "EOM + 30",
      "EOM net 30",
      "Net 30 E.O.M.",
      "Net 30 days end of month",
      "2% 10, net 30 EOM",
      "Net 30 month end",
    ]) {
      expect([terms, due(terms)]).toEqual([terms, "2026-12-30"]);
    }
    expect(due("EOM")).toBe("2026-11-30");
    expect(due("Net EOM")).toBe("2026-11-30");
    expect(due("Net 10th prox")).toBe("2026-12-10");
    expect(due("15th of the following month")).toBe("2026-12-15");
    // The discount's month end, not the invoice's.
    expect(due("2% 10 EOM, net 30")).toBe("2026-12-27");
    // The last day of a month, and into a short one and a new year.
    expect(due("Net 30 EOM", "2026-01-31")).toBe("2026-03-02");
    expect(due("Net 30 EOM", "2028-02-01")).toBe("2028-03-30");
    expect(due("Net 30 EOM", "2026-12-31")).toBe("2027-01-30");
    expect(due("30 days net")).toBe("2026-12-27");
    expect(due("Net 30")).toBe("2026-12-27");
  });

  it("adds them to the invoice date", () => {
    expect(dueDate("Net 30", "2026-12-15")).toBe("2027-01-14");
    expect(dueDate("COD", "2026-12-15")).toBe("2026-12-15");
    expect(dueDate("See account", "2026-12-15")).toBeNull();
  });
});
