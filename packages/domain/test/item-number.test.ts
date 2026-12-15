import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  accountPrefix,
  ItemNo,
  isCustomerItemPrefix,
  itemNumber,
  suggestItemPrefix,
} from "../src/ItemNumber.ts";

const none = new Set<string>();

describe("itemNumber", () => {
  it("is the bare number for the original, and a decimal for each version after it", () => {
    expect(itemNumber("CPP1000")).toBe("CPP1000");
    expect(itemNumber("CPP1000", 1)).toBe("CPP1000");
    expect(itemNumber("CPP1000", 2)).toBe("CPP1000.1");
    expect(itemNumber("CPP1000", 12)).toBe("CPP1000.11");
    expect(itemNumber("CPP1000", null)).toBe("CPP1000");
  });

  it("adds the decimal to an old number as it stands", () => {
    expect(itemNumber("ZZP252B", 2)).toBe("ZZP252B.1");
    expect(itemNumber("ZZL5.3A", 2)).toBe("ZZL5.3A.1");
  });
});

describe("ItemNo", () => {
  it("takes new and old item numbers, in capitals", () => {
    const ok = Schema.is(ItemNo);
    for (const n of ["CPP1000", "ZZP252B", "ZZL5.3A", "ZZF1-VAN", "ZZK3D-001", "200247"]) {
      expect(ok(n), n).toBe(true);
    }
    for (const n of ["", "cpp1000", "CPP 1000", "CPP/1", ".1"]) expect(ok(n), n).toBe(false);
  });
});

describe("accountPrefix", () => {
  it("is the letters of an account code made of letters, then digits", () => {
    expect(accountPrefix("CPP001")).toBe("CPP");
    expect(accountPrefix("ZZWPL01")).toBe("ZZWPL");
    expect(accountPrefix("ZZO")).toBe("ZZO");
    for (const c of ["ZZTEST", "ZZ1A", "Z001", "001", "XXX001"])
      expect(accountPrefix(c)).toBeNull();
  });
});

describe("isCustomerItemPrefix", () => {
  it("is two to five capital letters, never XXX", () => {
    expect(isCustomerItemPrefix("CPP")).toBe(true);
    expect(isCustomerItemPrefix("XXX")).toBe(false);
    expect(isCustomerItemPrefix("cpp")).toBe(false);
    expect(isCustomerItemPrefix("CP1")).toBe(false);
    expect(isCustomerItemPrefix("CP")).toBe(true);
    expect(isCustomerItemPrefix("CPPXY")).toBe(true);
    expect(isCustomerItemPrefix("C")).toBe(false);
    expect(isCustomerItemPrefix("CPPXYZ")).toBe(false);
  });
});

describe("suggestItemPrefix", () => {
  it("takes each word's first letter, and every letter of an acronym", () => {
    expect(suggestItemPrefix("CP Packaging", none)).toBe("CPP");
    expect(suggestItemPrefix("Abbotsford Wine Products", none)).toBe("AWP");
    expect(suggestItemPrefix("ZZ Acme Box & Crate Inc.", none)).toBe("ZZA");
  });

  it("leaves out words like Ltd, Inc and The", () => {
    expect(suggestItemPrefix("The Zed Paper Company Ltd", none)).toBe("ZPA");
  });

  it("fills a short code from the last word", () => {
    expect(suggestItemPrefix("Zedco", none)).toBe("ZED");
    expect(suggestItemPrefix("Zed Boxes", none)).toBe("ZBO");
  });

  it("never suggests a taken code or XXX", () => {
    expect(suggestItemPrefix("CP Packaging", new Set(["CPP"]))).toBe("CPA");
    expect(suggestItemPrefix("CP Packaging", new Set(["CPP", "CPA"]))).toBe("CPC");
    expect(suggestItemPrefix("", none)).toBe("XXA");
    expect(suggestItemPrefix("X", none)).toBe("XXA");
  });

  it("gives null only when every code is taken", () => {
    const AZ = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const all = new Set<string>();
    for (const a of AZ) for (const b of AZ) for (const c of AZ) all.add(a + b + c);
    all.delete("QRS");
    expect(suggestItemPrefix("CP Packaging", all)).toBe("QRS");
    all.add("QRS");
    expect(suggestItemPrefix("CP Packaging", all)).toBeNull();
  });
});
