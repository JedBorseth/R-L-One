import { PERMISSION_LABELS, PERMISSIONS } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { matchScreens } from "../src/components/app/command-search.ts";
import { allowedCreateCommands } from "../src/components/app/create-commands.ts";
import { visibleNavSections } from "../src/components/app/nav.ts";
import { scanForOldWord } from "./support/old-word.ts";

/** RL One says ship, shipment and BOL, not despatch (docs/departures.md, "Ship, not despatch"). */
const oldWord = /\b(despatch|dispatch)/i;

const sections = visibleNavSections({ permissions: PERMISSIONS });
const screens = sections.flatMap((section) => section.items);

describe("ship, not despatch", () => {
  it("the sidebar and the command menu never show the old word", () => {
    const shown = [
      ...sections.map((section) => section.label),
      ...screens.map((screen) => screen.title),
      ...allowedCreateCommands(PERMISSIONS).map((command) => command.title),
    ];
    expect(shown.filter((text) => oldWord.test(text))).toEqual([]);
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

  it("permission names never show the old word", () => {
    expect(Object.values(PERMISSION_LABELS).filter((text) => oldWord.test(text))).toEqual([]);
  });

  it("no screen, message, connector tool or help page reintroduces it", () => {
    expect(scanForOldWord().map((hit) => `${hit.file}:${hit.line}: ${hit.text}`)).toEqual([]);
  });
});
