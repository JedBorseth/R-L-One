import { describe, expect, it } from "vitest";
import { fileNameOf, namedInFile } from "@/lib/file-name";

describe("a PDF's file name", () => {
  it("leaves out what is blank and what a computer refuses in a name", () => {
    expect(fileNameOf("PO 12/34", "", "Invoice 500123", "2026-12-30")).toBe(
      "PO 12-34 - Invoice 500123 - 2026-12-30",
    );
    expect(fileNameOf("", "Invoice 500123")).toBe("Invoice 500123");
  });

  it("cuts a long PO, never the number or the date", () => {
    const name = fileNameOf("ZZ".repeat(100), "Invoice 500123", "2026-12-30");
    expect(name).toMatch(/^Z+ - Invoice 500123 - 2026-12-30$/);
    expect(name.length).toBeLessThan(130);
  });

  it("names two items and counts the rest", () => {
    expect(namedInFile(["ZZ1", "", "ZZ1"])).toBe("ZZ1");
    expect(namedInFile(["ZZ1", "ZZ2", "ZZ3", "ZZ4"])).toBe("ZZ1, ZZ2 +2");
  });
});
