import type { MachineJob } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  bookableText,
  isOverdue,
  machineJobsCsv,
} from "../src/components/production/machine-jobs-export";

const job = (over: Partial<MachineJob> = {}): MachineJob =>
  ({
    operationId: 1,
    woNo: 300101,
    seq: 20,
    machineCode: "ZZM1",
    operationCode: null,
    plannedOn: "2040-03-05",
    sequenceOnDay: 2,
    jobDueOn: "2040-03-12",
    jobStatus: "open",
    jobSheetPrinted: true,
    orderNo: 100200,
    lineNo: 1,
    customerCode: "ZZCUST",
    customerName: "ZZ Boxes, Ltd",
    customerPo: "007",
    customerRef: "ZZ-REF-1",
    partNo: "ZZ-PART",
    description: "ZZ carton",
    orderQty: 1000,
    plannedQty: 1000,
    loadedQty: 600,
    bookedQty: 250,
    remainingQty: 750,
    bookable: true,
    estimatedHours: 1.256,
    step: { no: 2, of: 3, state: "later", waitsFor: { no: 1, machineCode: "ZZA" } },
    ...over,
  }) as MachineJob;

const lines = (csv: string) => csv.trimEnd().split("\r\n");

describe("a machine's outstanding jobs as CSV", () => {
  it("has a column for everything the list shows, in the list's order", () => {
    const [header, row] = lines(machineJobsCsv([job()], "2040-03-07"));
    expect(header).toBe(
      "Planned,Overdue,Run order,Due,Job,Op,Machine,Step,Step status,Customer,Customer PO,Order," +
        "Customer ref,Item,Description,Order qty,Planned qty,Loaded,Booked,To make,Hours," +
        "Bookable,Sample",
    );
    // A PO with leading zeros stays text; the step is in words.
    expect(row).toBe(
      '2040-03-05,Yes,2,2040-03-12,300101,20,ZZM1,2 of 3,"After step 1, ZZA","ZZ Boxes, Ltd",' +
        '"=""007""",100200/1,ZZ-REF-1,ZZ-PART,ZZ carton,1000,1000,600,250,750,1.26,Bookable,',
    );
  });

  it("marks only the steps planned before today as overdue", () => {
    const today = "2040-03-05";
    expect(isOverdue(job(), today)).toBe(false);
    expect(isOverdue(job({ plannedOn: "2040-03-04" as never }), today)).toBe(true);
    const [, onTheDay, late] = lines(
      machineJobsCsv([job(), job({ plannedOn: "2040-03-04" as never })], today),
    );
    expect(onTheDay?.split(",")[1]).toBe("");
    expect(late?.split(",")[1]).toBe("Yes");
  });

  it("leaves the step and the order blank for a stock job of one step", () => {
    const [, row] = lines(
      machineJobsCsv(
        [
          job({
            step: { no: 1, of: 1, state: "current", waitsFor: null } as never,
            orderNo: null,
            lineNo: null,
            customerName: null,
            customerPo: "",
            sample: { id: 1, sampleNo: 2 } as never,
          }),
        ],
        "2040-03-01",
      ),
    );
    expect(row).toBe(
      "2040-03-05,,2,2040-03-12,300101,20,ZZM1,,,Stock job,,,ZZ-REF-1,ZZ-PART,ZZ carton,1000,1000," +
        "600,250,750,1.26,Bookable,Sample 2",
    );
  });

  it("says why a step can't be booked yet", () => {
    expect(bookableText(job())).toBe("Bookable");
    expect(bookableText(job({ bookable: false, jobSheetPrinted: false }))).toBe(
      "Sheet not printed",
    );
    expect(bookableText(job({ bookable: false }))).toBe("Not loaded");
  });
});
