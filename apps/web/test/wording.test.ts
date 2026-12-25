import { PERMISSIONS } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { matchScreens } from "../src/components/app/command-search.ts";
import { visibleNavSections } from "../src/components/app/nav.ts";
import { scanForOldWord } from "./support/old-word.ts";

const sections = visibleNavSections({ permissions: PERMISSIONS });
const screens = sections.flatMap((section) => section.items);

/** RL One says ship, shipment and BOL, not despatch (docs/departures.md, "Ship, not despatch"). */
describe("ship, not despatch", () => {
  it("the sidebar calls the section Delivery and invoicing", () => {
    expect(sections.map((section) => section.label)).toContain("Delivery and invoicing");
  });

  it("typing the old word still finds the shipping screens", () => {
    const found = matchScreens("despatch", screens).map((screen) => screen.title);
    expect(found).toEqual(expect.arrayContaining(["Shipping", "BOLs"]));
  });

  it("what the combined BOL lists were called finds BOLs", () => {
    for (const typed of ["shipping history", "otif", "shipped lines"]) {
      expect(matchScreens(typed, screens).map((screen) => screen.title)).toContain("BOLs");
    }
  });

  it("no screen, message, connector tool or help page reintroduces it", () => {
    expect(scanForOldWord().map((hit) => `${hit.file}:${hit.line}: ${hit.text}`)).toEqual([]);
  });
});
