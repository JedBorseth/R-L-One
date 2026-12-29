import { permissionsFor, ROLES } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { visibleNavSections } from "../src/components/app/nav.ts";
import {
  pinnable,
  sidebarActiveTo,
  togglePin,
  withoutTabs,
  withPins,
} from "../src/components/app/nav-pins.ts";

const sections = visibleNavSections({
  permissions: ["sales.view", "stock.view"],
});

const titles = (label: string, pins: ReadonlyArray<string>) =>
  withPins(sections, pins)
    .find((s) => s.label === label)
    ?.items.map((item) => item.title);

describe("sidebar pins", () => {
  it("puts pinned screens after the dashboard, in pin order, and out of their own group", () => {
    const overview = titles("Overview", ["/stock", "/customers"]);
    expect(overview?.slice(0, 3)).toEqual(["Dashboard", "Inventory", "Customers"]);
    expect(titles("Sales", ["/stock", "/customers"])).not.toContain("Customers");
    expect(titles("Inventory", ["/stock", "/customers"])).not.toContain("Inventory");
  });

  it("lists a pinned screen on its own, out of its sub-group", () => {
    const pins = ["/prices", "/price-increases"];
    const withPrices = visibleNavSections({ permissions: ["prices.view"] });
    const overview = withPins(withPrices, pins).find((s) => s.label === "Overview");
    expect(overview?.items.filter((item) => pins.includes(item.to))).toHaveLength(2);
    expect(overview?.items.every((item) => item.group === undefined)).toBe(true);
  });

  it("leaves out pins for screens the user can't open or that no longer exist", () => {
    expect(withPins(sections, ["/setup/users", "/gone"])).toEqual(sections);
  });

  it("drops a group whose every screen is pinned", () => {
    const sales = sections.find((s) => s.label === "Sales");
    const pinned = withPins(sections, sales?.items.map((item) => item.to) ?? []);
    expect(pinned.map((s) => s.label)).not.toContain("Sales");
    expect(pinned[0]?.items.map((item) => item.title)).toEqual([
      "Dashboard",
      ...(sales?.items.map((item) => item.title) ?? []),
      "Connect Claude",
    ]);
  });

  it("toggles a pin on and off", () => {
    expect(togglePin([], "/stock")).toEqual(["/stock"]);
    expect(togglePin(["/stock", "/customers"], "/stock")).toEqual(["/customers"]);
  });

  it("doesn't offer to pin what is already at the top", () => {
    expect(pinnable({ to: "/" })).toBe(false);
    expect(pinnable({ to: "/customers" })).toBe(true);
  });
});

describe("screens that are tabs of a page", () => {
  const buyer = visibleNavSections({
    permissions: ["stock.view", "purchasing.view", "costs.view"],
  });
  const listed = (pins: ReadonlyArray<string>) =>
    withoutTabs(withPins(buyer, pins)).flatMap((s) => s.items.map((item) => item.to));

  it("lists the To order page, not its tabs, unless a tab is pinned", () => {
    expect(listed([])).toContain("/to-order");
    for (const tab of ["/board-to-order", "/tooling/to-order", "/stock/ink-to-order"]) {
      expect(listed([])).not.toContain(tab);
    }
    expect(listed(["/stock/ink-to-order"])).toContain("/stock/ink-to-order");
  });

  it("never leaves a screen without the page it opens from, whatever the role", () => {
    for (const role of ROLES) {
      const items = visibleNavSections({ permissions: permissionsFor([role]) }).flatMap(
        (s) => s.items,
      );
      const open = new Set(items.map((item) => item.to));
      const lost = items.filter((item) => item.tabOf !== undefined && !open.has(item.tabOf));
      expect(
        lost.map((item) => item.to),
        role,
      ).toEqual([]);
    }
  });

  it("shows the To order page as open on a tab, or the tab when it is pinned", () => {
    const ink = { to: "/stock/ink-to-order", tabOf: "/to-order" } as const;
    expect(sidebarActiveTo(ink, [])).toBe("/to-order");
    expect(sidebarActiveTo(ink, ["/stock/ink-to-order"])).toBe("/stock/ink-to-order");
    expect(sidebarActiveTo({ to: "/stock" }, [])).toBe("/stock");
    expect(sidebarActiveTo(undefined, [])).toBeUndefined();
  });
});
