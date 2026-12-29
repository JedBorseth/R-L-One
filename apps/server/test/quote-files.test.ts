import { describe, expect, it } from "@effect/vitest";
import {
  attachedKey,
  type ImportedItem,
  namesItem,
  needsAPerson,
  planQuoteFiles,
  type SnapshotFile,
  storedName,
} from "../src/quote-import/QuoteFiles.ts";

/**
 * Which old quote files go on which imported item (Trello card 115, docs/quote-import.md,
 * "Attaching the original files"). Made-up ZZ folders only.
 */

const CUSTOMER = "Z/ZZ Test Widgets - 2026/Actualized";
const item = (itemNo: string, file: string): ImportedItem => ({
  itemNo,
  quoteNo: 1,
  customerCode: "ZZT001",
  sourceFile: `04 Quotes/${CUSTOMER}/${file}`,
});
const file = (path: string, size = 1000): SnapshotFile => ({ path: `${CUSTOMER}/${path}`, size });
const names = (plan: { readonly attach: ReadonlyArray<{ readonly fileName: string }> }) =>
  plan.attach.map((f) => f.fileName).sort();

describe("planQuoteFiles", () => {
  it("attaches the source file and the rest of its folder, subfolders too", () => {
    const [plan] = planQuoteFiles(
      [item("ZZQ1", "ZZQ1 Widget Box/ZZQ1 NEW Docket.xlsx")],
      [
        file("ZZQ1 Widget Box/ZZQ1 NEW Docket.xlsx"),
        file("ZZQ1 Widget Box/Quote letter.xlsx"),
        file("ZZQ1 Widget Box/CAD/ZZ CAD 1.pdf"),
        file("ZZQ1 Widget Box/shortcut.lnk"),
        file("ZZQ2 Other Box/ZZQ2 NEW Docket.xlsx"),
      ],
      new Set(),
    );
    expect(plan!.outcome).toBe("attached");
    expect(names(plan!)).toEqual(["Quote letter.xlsx", "ZZ CAD 1.pdf", "ZZQ1 NEW Docket.xlsx"]);
    expect(plan!.attach.find((f) => f.isSource)?.sourcePath).toBe(
      `04 Quotes/${CUSTOMER}/ZZQ1 Widget Box/ZZQ1 NEW Docket.xlsx`,
    );
    expect(plan!.detail).toBe("1 file of a kind RL One doesn't keep");
  });

  it("shares a folder's letter between its items, and gives each its own docket", () => {
    const plans = planQuoteFiles(
      [
        item("ZZQ5A", "ZZQ5 Top and Tray/ZZQ5A Docket.xlsx"),
        item("ZZQ5B", "ZZQ5 Top and Tray/ZZQ5B Docket.xlsx"),
      ],
      [
        file("ZZQ5 Top and Tray/ZZQ5A Docket.xlsx"),
        file("ZZQ5 Top and Tray/ZZQ5B Docket.xlsx"),
        file("ZZQ5 Top and Tray/ZZQ5B CAD.pdf"),
        file("ZZQ5 Top and Tray/Quote letter.pdf"),
      ],
      new Set(),
    );
    expect(plans.map((p) => p.outcome)).toEqual(["attached", "attached"]);
    expect(names(plans[0]!)).toEqual(["Quote letter.pdf", "ZZQ5A Docket.xlsx"]);
    expect(names(plans[1]!)).toEqual(["Quote letter.pdf", "ZZQ5B CAD.pdf", "ZZQ5B Docket.xlsx"]);
    expect(plans[0]!.detail).toBe("folder shared with ZZQ5B");
    expect(plans.some(needsAPerson)).toBe(false);
  });

  it("takes only a loose file's own files from the customer's Actualized folder", () => {
    const [plan] = planQuoteFiles(
      [item("ZZQ7", "ZZQ7 Docket.xlsx"), item("ZZQ8", "ZZQ8 Box/ZZQ8 Docket.xlsx")],
      [
        file("ZZQ7 Docket.xlsx"),
        file("ZZQ7 letter.pdf"),
        file("Price list.xlsx"),
        file("ZZQ8 Box/ZZQ8 Docket.xlsx"),
      ],
      new Set(),
    );
    expect(names(plan!)).toEqual(["ZZQ7 Docket.xlsx", "ZZQ7 letter.pdf"]);
    expect(plan!.outcome).toBe("partly attached");
    expect(needsAPerson(plan!)).toBe(true);
  });

  it("lists an item whose source file is missing or can't be kept", () => {
    const plans = planQuoteFiles(
      [
        item("ZZQ3", "ZZQ3 Moved/ZZQ3 Docket.xlsx"),
        item("ZZQ4", "ZZQ4 Box/ZZQ4 Docket.xlsx"),
        { itemNo: "ZZQ6", quoteNo: null, customerCode: "ZZT001", sourceFile: "ZZ scan.pdf" },
      ],
      [file("ZZQ4 Box/ZZQ4 Docket.xlsx", 0), file("ZZQ4 Box/letter.pdf")],
      new Set(),
    );
    expect(plans.map((p) => p.outcome)).toEqual([
      "no source file",
      "no source file",
      "no source file",
    ]);
    expect(plans[0]!.detail).toBe("the file it was read from is not in the snapshot");
    expect(plans[1]!.detail).toBe("the file it was read from is empty");
    expect(names(plans[1]!)).toEqual(["letter.pdf"]);
    expect(plans[2]!.detail).toBe("not read from the 04 Quotes folders");
  });

  it("attaches nothing twice", () => {
    const items = [item("ZZQ1", "ZZQ1 Box/ZZQ1 Docket.xlsx")];
    const files = [file("ZZQ1 Box/ZZQ1 Docket.xlsx"), file("ZZQ1 Box/letter.pdf")];
    const [first] = planQuoteFiles(items, files, new Set());
    const done = new Set(first!.attach.map((f) => attachedKey("ZZQ1", f.sourcePath)));
    const [again] = planQuoteFiles(items, files, done);
    expect(again!.attach).toEqual([]);
    expect(again!.alreadyAttached).toBe(2);
    expect(again!.outcome).toBe("attached");
  });
});

describe("file names", () => {
  it("matches an item number as a whole word", () => {
    expect(namesItem("ZZW138A NEW Docket.xlsx", "ZZW138A")).toBe(true);
    expect(namesItem("ZZW138A NEW Docket.xlsx", "ZZW138")).toBe(false);
    expect(namesItem("CAD 24-01 - zzw138.pdf", "ZZW138")).toBe(true);
    expect(namesItem("ZZW1380 Docket.xlsx", "ZZW138")).toBe(false);
  });

  it("keeps a long name's extension", () => {
    const name = storedName(`${"x".repeat(240)}.xlsx`);
    expect(name).toHaveLength(200);
    expect(name.endsWith(".xlsx")).toBe(true);
  });
});
