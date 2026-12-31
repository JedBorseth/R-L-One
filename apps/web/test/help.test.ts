import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HELP_DIR, readHelpPages } from "../../../tools/skill.ts";
import {
  anchorOf,
  HELP_AREAS,
  linkedPage,
  pagesForScreen,
  screenOfRoute,
  searchHelp,
} from "../src/components/help/help-pages.ts";

const pages = readHelpPages();
const titles = (typed: string) => searchHelp(pages, typed, 4).map((p) => p.title);

describe("the Help panel's pages for a screen", () => {
  it("reads the screen from the route", () => {
    expect(screenOfRoute("/_staff/")).toBe("/");
    expect(screenOfRoute("/_staff/purchasing/")).toBe("/purchasing");
    expect(screenOfRoute("/_staff/purchasing/$poNo_/print")).toBe("/purchasing/$poNo/print");
    expect(screenOfRoute("/_staff/planning_/morning")).toBe("/planning/morning");
  });

  it("puts the screen's own page first, and falls back to the screen above", () => {
    const first = (screen: string, title?: string) => pagesForScreen(pages, screen, title)[0]?.path;
    expect(first("/purchasing/$poNo")).toBe("purchasing-stock/purchase-order-page.md");
    expect(first("/purchasing", "Purchase orders")).toBe("purchasing-stock/purchase-orders.md");
    expect(pagesForScreen(pages, "/purchasing/$poNo/nothing-here")).toEqual(
      pagesForScreen(pages, "/purchasing/$poNo"),
    );
  });

  it("can load every folder of the guide", () => {
    const folders = pages.map((p) => (p.path.includes("/") ? p.path.split("/")[0] : "root"));
    expect([...new Set(folders)].toSorted()).toEqual([...HELP_AREAS].toSorted());
  });
});

describe("searching help", () => {
  it("answers a question as staff type it", () => {
    expect(titles("how do I return goods to a supplier")[0]).toBe("Return goods to a supplier");
    expect(titles("raise a purchase order")).toContain("Raise a purchase order");
    expect(titles("cancel po")).toContain("Change or cancel a purchase order");
  });

  it("finds nothing for a word that is in no page, or for filler alone", () => {
    expect(titles("zzacme")).toEqual([]);
    expect(titles("how do I")).toEqual([]);
  });
});

describe("links between pages", () => {
  it("resolve inside the guide, and only there", () => {
    expect(linkedPage("sales/customers.md", "../general/code-tables.md#add")).toEqual({
      path: "general/code-tables.md",
      anchor: "add",
    });
    expect(linkedPage("sales/customers.md", "../../../../docs/departures.md")).toBeNull();
    expect(linkedPage("sales/customers.md", "https://example.com/a.md")).toBeNull();
  });

  it("land on a heading of the page they name", () => {
    const lost: Array<string> = [];
    for (const page of pages) {
      for (const [, href = ""] of page.body.matchAll(/\]\(([^)\s]+)\)/g)) {
        const linked = linkedPage(page.path, href);
        if (!linked?.anchor) continue;
        const text = readFileSync(join(HELP_DIR, linked.path), "utf8");
        const anchors = [...text.matchAll(/^#{1,4} (.+)$/gm)].map(([, h = ""]) => anchorOf(h));
        if (!anchors.includes(linked.anchor)) lost.push(`${page.path}: ${href}`);
      }
    }
    expect(lost).toEqual([]);
  });
});
