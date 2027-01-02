import { PERMISSIONS, ROLE_DEFINITIONS, type ROLES, type SearchHit } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { appActionsFor } from "../src/components/app/app-actions.ts";
import {
  groupByKind,
  isSearchable,
  matchAppActions,
  matchCreates,
  matchScreens,
  meantBy,
  parseSearch,
} from "../src/components/app/command-search.ts";
import { allowedCreateCommands } from "../src/components/app/create-commands.ts";
import { visibleNavSections } from "../src/components/app/nav.ts";

const screens = visibleNavSections({ permissions: PERMISSIONS }).flatMap(
  (section) => section.items,
);
const titles = (typed: string) => matchScreens(typed, screens).map((s) => s.title);

describe("matching the menu's screens", () => {
  it("puts Production first for “produ”, then the other production screens in menu order", () => {
    expect(titles("produ")).toEqual([
      "Production",
      "Production plan",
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

  it("finds the quoting screens by OrderlineBOX's name for the area", () => {
    for (const typed of ["estimating", "estimat"]) {
      expect(titles(typed)).toEqual(["Quotes", "Items", "Quoting rates"]);
    }
  });

  it("ignores case and punctuation, and matches nothing on punctuation alone", () => {
    expect(titles("INVOICES")[0]).toBe("Invoices");
    expect(titles("call-off")).toEqual(["Customer stock status"]);
    expect(titles("&")).toEqual([]);
    expect(titles("")).toEqual([]);
  });

  it("still finds a screen by its old name", () => {
    expect(titles("order lines")[0]).toBe("Order schedule");
    expect(titles("board stock")[0]).toBe("Board inventory");
    expect(titles("stock")[0]).toBe("Inventory");
  });
});

describe("matching the menu's “New …” actions", () => {
  const creates = allowedCreateCommands(PERMISSIONS);
  const named = (typed: string) => matchCreates(typed, creates).map((c) => c.title);

  it.each([
    ["new order", "New sales order"],
    ["new po", "New purchase order"],
    ["new spec", "New item"],
    ["new sample", "New sample request"],
    ["new job", "New stock job"],
    ["new invoice", "New manual invoice"],
    ["new part", "New stock part"],
    ["po", "New purchase order"],
  ])("“%s” means %s", (typed, title) => {
    expect(named(typed)[0]).toBe(title);
  });

  it("takes “add”, “create” and “raise” for “new”, once more text follows", () => {
    expect(named("add customer")[0]).toBe("New customer");
    expect(named("Create supplier")[0]).toBe("New supplier");
    expect(named("raise po")[0]).toBe("New purchase order");
    expect(named("add")).toEqual([]);
  });

  it("stays out of the way of a record search", () => {
    for (const typed of ["acme", "1042", "po 88", "customer acme", "inv 1042", "newton"]) {
      expect(named(typed)).toEqual([]);
    }
  });

  it("offers only what the user may do", () => {
    const titlesFor = (role: (typeof ROLES)[number]) =>
      allowedCreateCommands(ROLE_DEFINITIONS[role].permissions).map((c) => c.title);
    expect(titlesFor("readonly")).toEqual([]);
    expect(titlesFor("sales")).toContain("New customer");
    expect(titlesFor("sales")).not.toContain("New manual invoice");
  });
});

describe("matching the app's own actions", () => {
  const actions = appActionsFor({ roles: ["admin"], previewRole: undefined });
  const match = (typed: string) => {
    const { named, others } = matchAppActions(typed, actions);
    return { named: named.map((a) => a.title), others: others.map((a) => a.title) };
  };

  it("puts one above the records only when it is typed in full", () => {
    for (const typed of ["sign out", "logout", "Log out"]) {
      expect(match(typed)).toEqual({ named: ["Sign out"], others: [] });
    }
    expect(match("confetti")).toEqual({ named: ["Throw confetti"], others: [] });
    expect(match("box rain")).toEqual({ named: ["Rain boxes"], others: [] });
    expect(match("rolo")).toEqual({ named: ["Dancing Rolo"], others: [] });
    // "sign" may be the start of a customer's name.
    expect(match("sign")).toEqual({ named: [], others: ["Sign out"] });
    expect(match("dark")).toEqual({ named: [], others: ["Dark theme"] });
  });

  it("offers role previews to admins only, and a way out of one", () => {
    const titlesFor = (user: Parameters<typeof appActionsFor>[0]) =>
      appActionsFor(user).map((a) => a.title);
    expect(titlesFor({ roles: ["admin"], previewRole: undefined })).toContain(
      "Preview as Sales / CSR",
    );
    expect(titlesFor({ roles: ["admin"], previewRole: undefined })).not.toContain("Stop preview");
    const previewing = titlesFor({ roles: ["admin"], previewRole: "sales" });
    expect(previewing[0]).toBe("Stop preview");
    expect(previewing).not.toContain("Preview as Sales / CSR");
    expect(titlesFor({ roles: ["sales"], previewRole: undefined }).join()).not.toContain("review");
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
    expect(parseSearch("inv #1042")).toMatchObject({
      query: "1042",
      kinds: ["invoice", "supplier_invoice"],
    });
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
    ["d 7", "despatch"],
    ["dn 7", "despatch"],
    ["despatch 7", "despatch"],
    ["grn 7", "goods_receipt"],
    ["c 7", "customer"],
    ["customer 7", "customer"],
    ["sup 7", "supplier"],
    ["supplier 7", "supplier"],
    ["part 7", "part"],
    ["pallet 274", "pallet"],
    ["sample ZZP1000", "sample"],
    ["complaint 7", "complaint"],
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

  it("looks for customers' and suppliers' invoices alike", () => {
    for (const text of ["inv 7", "invoice 7"]) {
      expect(parseSearch(text).kinds).toEqual(["invoice", "supplier_invoice"]);
    }
  });

  it.each([
    ["trip 7", ["trip", "collection_trip"]],
    ["RT-7", null],
    ["rt 7", ["trip", "collection_trip"]],
    ["return 7", ["customer_return", "supplier_return"]],
    ["request 7", ["customer_request", "quote_request", "supplier_request"]],
  ])("looks for every kind of trip, return and request: “%s”", (text, kinds) => {
    expect(parseSearch(text).kinds).toEqual(kinds);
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
    dueOn: null,
  });

  it("keeps the server's order of kinds and of hits", () => {
    const hits = [hit("invoice", "9"), hit("invoice", "3"), hit("customer", "ZZA")];
    expect(groupByKind(hits)).toEqual([
      ["invoice", [hits[0], hits[1]]],
      ["customer", [hits[2]]],
    ]);
  });
});

describe("the record an early Enter was meant for", () => {
  const hit = (number: string | null) => ({ number });
  it("is the one with exactly that number, else the only one", () => {
    const order = hit("300580");
    expect(meantBy("300580", [hit("300580/1"), order, hit("P300580")])).toBe(order);
    expect(meantBy("rt-12", [hit("RT-12"), hit("12")])).toEqual(hit("RT-12"));
    expect(meantBy("12", [hit("RT-12"), hit("3012")])).toEqual(hit("RT-12"));
    expect(meantBy("zzpo9", [order])).toBe(order);
  });

  it("is none of several, and never a name's", () => {
    expect(meantBy("300580", [hit("300580"), hit("300580")])).toBeUndefined();
    expect(meantBy("3005", [hit("300580"), hit("300581")])).toBeUndefined();
    expect(meantBy("zz boxes", [hit("ZZ1")])).toBeUndefined();
    expect(meantBy("300580", [])).toBeUndefined();
  });
});
