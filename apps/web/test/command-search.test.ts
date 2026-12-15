import { PERMISSIONS, type SearchHit } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  groupByKind,
  isSearchable,
  matchScreens,
  parseSearch,
} from "../src/components/app/command-search.ts";
import { visibleNavSections } from "../src/components/app/nav.ts";

const screens = visibleNavSections(PERMISSIONS).flatMap((section) => section.items);
const titles = (typed: string) => matchScreens(typed, screens).map((s) => s.title);

describe("matching the menu's screens", () => {
  it("puts Production first for “produ”, then the other production screens in menu order", () => {
    expect(titles("produ")).toEqual([
      "Production",
      "Production report",
      "Production efficiency",
      "Production valuation",
      "Production calendar",
    ]);
  });

  it("matches only where words start, not scattered or inner letters", () => {
    // A fuzzy scorer finds "acme" in "Machines" keywords and "rod" in "Production".
    for (const typed of ["acme", "rod", "duction", "ack", "pdn"]) {
      expect(titles(typed)).toEqual([]);
    }
  });

  it("ranks whole title, then title start, then a word in the title, then keywords", () => {
    const list = [
      { title: "Samples", keywords: ["stock"] },
      { title: "Material stock list" },
      { title: "Stock audit" },
      { title: "Stock" },
      { title: "Minimum stock" },
      { title: "Stocktakes" },
    ];
    expect(matchScreens("stock", list).map((s) => s.title)).toEqual([
      "Stock",
      "Stock audit",
      "Stocktakes",
      "Material stock list",
      "Minimum stock",
      "Samples",
    ]);
  });

  it("opens the list itself for a short name, above longer titles that start the same", () => {
    expect(titles("po")[0]).toBe("Purchase orders");
    expect(titles("order")[0]).toBe("Sales orders");
    expect(titles("SO")[0]).toBe("Sales orders");
    expect(titles("board")[0]).toBe("Board to order");
  });

  it("needs every typed word, in any order, from the title or the keywords", () => {
    expect(titles("stock val")).toEqual([
      "Material stock valuation",
      "Finished stock valuation",
      "Valuation and minimums",
    ]);
    expect(titles("forme list")).toEqual(["Dies"]);
    expect(titles("production zzacme")).toEqual([]);
  });

  it("ignores case and punctuation, and matches nothing on punctuation alone", () => {
    expect(titles("INVOICES")[0]).toBe("Invoices");
    expect(titles("call-off")).toEqual(["Customer stock status"]);
    expect(titles("&")).toEqual([]);
    expect(titles("")).toEqual([]);
  });

  it("finds no screen for a record number", () => {
    expect(titles("1042")).toEqual([]);
    expect(titles("order 1042")).toEqual([]);
  });

  it("still finds a screen whose name starts like a prefix", () => {
    expect(titles("order lines")[0]).toBe("Order lines");
    expect(titles("po order")[0]).toBe("PO order book");
  });
});

describe("reading the typed text", () => {
  it("tidies spaces and drops the # from a number", () => {
    expect(parseSearch("  acme   foods ")).toEqual({
      typed: "acme foods",
      query: "acme foods",
      kinds: null,
    });
    expect(parseSearch("#1042").query).toBe("1042");
    expect(parseSearch("inv #1042")).toMatchObject({ query: "1042", kinds: ["invoice"] });
    expect(parseSearch("#tag").query).toBe("#tag");
  });

  it.each([
    ["o 1042", "order"],
    ["so 1042", "order"],
    ["Order 1042", "order"],
    ["j 7", "job"],
    ["wo 7", "job"],
    ["job 7", "job"],
    ["q 7", "quote"],
    ["quote 7", "quote"],
    ["s 7", "spec"],
    ["item 7", "spec"],
    ["item ZZP1000", "spec"],
    ["bol 600001", "despatch"],
    ["po 7", "purchase_order"],
    ["inv 7", "invoice"],
    ["invoice 7", "invoice"],
    ["d 7", "despatch"],
    ["dn 7", "despatch"],
    ["despatch 7", "despatch"],
    ["grn 7", "goods_receipt"],
    ["c 7", "customer"],
    ["customer 7", "customer"],
    ["sup 7", "supplier"],
    ["supplier 7", "supplier"],
    ["part 7", "part"],
  ])("“%s” looks for one kind", (text, kind) => {
    expect(parseSearch(text).kinds).toEqual([kind]);
  });

  it("looks for both sorts of contact", () => {
    expect(parseSearch("contact jo")).toEqual({
      typed: "contact jo",
      query: "jo",
      kinds: ["contact", "supplier_contact"],
    });
  });

  it("takes a one-letter prefix only before a number", () => {
    expect(parseSearch("o ring")).toMatchObject({ query: "o ring", kinds: null });
    expect(parseSearch("s bend")).toMatchObject({ query: "s bend", kinds: null });
    expect(parseSearch("so ring")).toMatchObject({ query: "ring", kinds: ["order"] });
  });

  it("needs something after the prefix", () => {
    for (const text of ["order", "order ", "po", "inv "]) {
      expect(parseSearch(text)).toMatchObject({ query: text.trim(), kinds: null });
    }
  });

  it("starts at two characters or one digit", () => {
    expect(["", "a", "#"].some(isSearchable)).toBe(false);
    expect(["7", "ab", "10"].every(isSearchable)).toBe(true);
  });
});

describe("grouping what the server found", () => {
  const hit = (kind: SearchHit["kind"], key: string): SearchHit => ({
    kind,
    key,
    number: key,
    title: "ZZ",
    subtitle: "",
    accountCode: null,
    status: "",
    isOpen: true,
    date: null,
  });

  it("keeps the server's order of kinds and of hits", () => {
    const hits = [hit("invoice", "9"), hit("invoice", "3"), hit("customer", "ZZA")];
    expect(groupByKind(hits)).toEqual([
      ["invoice", [hits[0], hits[1]]],
      ["customer", [hits[2]]],
    ]);
  });
});
