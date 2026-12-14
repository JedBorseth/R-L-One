import { describe, expect, it } from "vitest";
import { isCustomerQuoteCode, quoteReference, suggestQuoteCode } from "../src/QuoteNumber.ts";

const none = new Set<string>();

describe("quoteReference", () => {
  it("is the letters + the number padded to at least four digits", () => {
    expect(quoteReference("CPP", 1)).toBe("CPP0001");
    expect(quoteReference("AWP", 2)).toBe("AWP0002");
    expect(quoteReference("CPP", 9999)).toBe("CPP9999");
    expect(quoteReference("CPP", 12345)).toBe("CPP12345");
    expect(quoteReference("XXX", 7)).toBe("XXX0007");
  });

  it("is the bare number on a quote from before quote codes", () => {
    expect(quoteReference(null, 10001)).toBe("10001");
  });
});

describe("isCustomerQuoteCode", () => {
  it("is three capital letters, never XXX", () => {
    expect(isCustomerQuoteCode("CPP")).toBe(true);
    expect(isCustomerQuoteCode("XXX")).toBe(false);
    expect(isCustomerQuoteCode("cpp")).toBe(false);
    expect(isCustomerQuoteCode("CP1")).toBe(false);
    expect(isCustomerQuoteCode("CPPX")).toBe(false);
  });
});

describe("suggestQuoteCode", () => {
  it("takes each word's first letter, and every letter of an acronym", () => {
    expect(suggestQuoteCode("CP Packaging", none)).toBe("CPP");
    expect(suggestQuoteCode("Abbotsford Wine Products", none)).toBe("AWP");
    expect(suggestQuoteCode("ZZ Acme Box & Crate Inc.", none)).toBe("ZZA");
  });

  it("leaves out words like Ltd, Inc and The", () => {
    expect(suggestQuoteCode("The Zed Paper Company Ltd", none)).toBe("ZPA");
  });

  it("fills a short code from the last word", () => {
    expect(suggestQuoteCode("Zedco", none)).toBe("ZED");
    expect(suggestQuoteCode("Zed Boxes", none)).toBe("ZBO");
  });

  it("never suggests a taken code or XXX", () => {
    expect(suggestQuoteCode("CP Packaging", new Set(["CPP"]))).toBe("CPA");
    expect(suggestQuoteCode("CP Packaging", new Set(["CPP", "CPA"]))).toBe("CPC");
    expect(suggestQuoteCode("", none)).toBe("XXA");
    expect(suggestQuoteCode("X", none)).toBe("XXA");
  });

  it("gives null only when every code is taken", () => {
    const AZ = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const all = new Set<string>();
    for (const a of AZ) for (const b of AZ) for (const c of AZ) all.add(a + b + c);
    all.delete("QRS");
    expect(suggestQuoteCode("CP Packaging", all)).toBe("QRS");
    all.add("QRS");
    expect(suggestQuoteCode("CP Packaging", all)).toBeNull();
  });
});
