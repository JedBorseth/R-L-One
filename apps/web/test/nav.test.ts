import { PERMISSIONS, ROLE_DEFINITIONS, type Role } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  mayOpen,
  navItemFor,
  navRows,
  navSections,
  visibleNavSections,
} from "../src/components/app/nav.ts";
import { sidebarActiveTo } from "../src/components/app/nav-pins.ts";

describe("visibleNavSections", () => {
  it("leaves Connect Claude out on staging only", () => {
    const on = (staging: boolean) =>
      visibleNavSections({ permissions: [], staging }).flatMap((section) =>
        section.items.map((item) => item.to),
      );
    expect(on(false)).toContain("/connect-claude");
    expect(on(true)).not.toContain("/connect-claude");
  });
});

describe("navSections", () => {
  it("goes in the order a job moves: board is ordered and received before it runs", () => {
    // Trello card 111: Purchasing and Inventory ahead of Production.
    expect(navSections.map((s) => s.label)).toEqual([
      "Overview",
      "Sales",
      "Purchasing",
      "Inventory",
      "Production",
      "Delivery and invoicing",
      "Finance",
      "Reports",
      "Setup",
    ]);
  });
});

describe("navRows", () => {
  const section = (label: string) => navSections.find((s) => s.label === label)?.items ?? [];
  const shape = (items: Parameters<typeof navRows>[0]) =>
    navRows(items).map((row) =>
      row._tag === "Item" ? row.item.title : [row.group.label, row.items.map((i) => i.title)],
    );

  it("lists a section's own screens first, then its sub-groups", () => {
    const rows = shape(section("Reports"));
    expect(rows.slice(0, 2)).toEqual(["Exports", "Sales by rep"]);
    expect(rows.slice(2).map((row) => row[0])).toEqual([
      "Order reports",
      "Purchase reports",
      "Production reports",
      "Inventory reports",
    ]);
  });

  it("leads delivery with the delivery schedule, above Shipping", () => {
    // Trello card 141: one click to it, not a tab to find on Trips.
    expect(shape(section("Delivery and invoicing")).slice(0, 2)).toEqual([
      "Delivery schedule",
      "Shipping",
    ]);
    expect(sidebarActiveTo(navItemFor("/trips/schedule"), [])).toBe("/trips/schedule");
    expect(sidebarActiveTo(navItemFor("/trips/collections"), [])).toBe("/trips");
  });

  it("lists a sub-group of one screen as that screen", () => {
    const trips = section("Delivery and invoicing").filter((item) => item.to === "/driver");
    expect(shape(trips)).toEqual(["Driver mode"]);
  });

  it("keeps every screen, once", () => {
    for (const { items } of visibleNavSections({ permissions: PERMISSIONS })) {
      const listed = navRows(items).flatMap((row) =>
        row._tag === "Item" ? [row.item.to] : row.items.map((i) => i.to),
      );
      expect([...listed].sort()).toEqual(items.map((i) => i.to).sort());
    }
  });

  it("names sub-groups apart from every section and screen, so each has its own button", () => {
    const names = new Set([
      ...navSections.map((s) => s.label),
      ...navSections.flatMap((s) => s.items.map((i) => i.title)),
    ]);
    const groups = new Set(
      navSections.flatMap((s) => s.items.flatMap((i) => (i.group ? [i.group.label] : []))),
    );
    expect([...groups].filter((label) => names.has(label))).toEqual([]);
  });
});

describe("whether a link leads anywhere for somebody", () => {
  const opens = (role: Role, screen: string) => mayOpen(ROLE_DEFINITIONS[role].permissions, screen);

  it("goes by the screen's own permission, which can be more than its data needs", () => {
    for (const role of ["sales", "production", "readonly"] as const) {
      expect(opens(role, "/supplier-invoices")).toBe(false);
      expect(opens(role, "/board-to-order")).toBe(false);
      expect(opens(role, "/customers/$code")).toBe(true);
    }
    for (const screen of ["/customers/$code", "/invoices/$invoiceNo", "/quotes/$quoteNo"]) {
      expect(opens("warehouse", screen)).toBe(false);
    }
    expect(opens("warehouse", "/purchasing/$poNo")).toBe(true);
    expect(opens("shopfloor", "/purchasing/$poNo")).toBe(false);
    expect(opens("shopfloor", "/production/$woNo")).toBe(true);
  });

  it("opens driver mode to drivers and to who covers for one", () => {
    expect(opens("driver", "/driver")).toBe(true);
    expect(opens("warehouse", "/driver")).toBe(true);
    expect(opens("sales", "/driver")).toBe(false);
  });
});
