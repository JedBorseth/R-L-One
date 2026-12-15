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

  it("adds them to the invoice date", () => {
    expect(dueDate("Net 30", "2026-12-15")).toBe("2027-01-14");
    expect(dueDate("Net 30", "2027-02-01")).toBe("2027-03-03");
    expect(dueDate("COD", "2026-12-15")).toBe("2026-12-15");
    expect(dueDate("See account", "2026-12-15")).toBeNull();
  });
});
