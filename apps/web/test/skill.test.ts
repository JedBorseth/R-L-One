import { describe, expect, it } from "vitest";
import { checkPages, readHelpPages } from "../../../tools/skill.ts";
import { allNavItems } from "../src/components/app/nav.ts";

const routeFiles = Object.keys(import.meta.glob("../src/routes/**/*.{ts,tsx}"));

/** Every page's address, read off the file names the router builds its routes from. */
const addresses = new Set(
  routeFiles
    .map((file) => file.replace("../src/routes", "").replace(/\.tsx?$/, ""))
    .filter((file) => /^\/(_staff\/|s\/|sign-in$|oauth\/)/.test(file))
    .map(
      (file) =>
        file
          .replace(/^\/_staff/, "")
          .replaceAll("_.", "/")
          .replaceAll(".", "/")
          .replace(/\/index$/, "") || "/",
    ),
);

const pages = readHelpPages();

describe("the RL One skill (skills/rl-one)", () => {
  it("has a help page for every screen in the sidebar", () => {
    const covered = new Set(pages.flatMap((page) => page.screens));
    const missing = allNavItems.map((item) => item.to).filter((to) => !covered.has(to));
    expect(missing).toEqual([]);
  });

  it("names only screens that exist", () => {
    expect(addresses).toContain("/orders/$orderNo/acknowledgement");
    const unknown = pages.flatMap((page) =>
      page.screens.filter((screen) => !addresses.has(screen)).map((s) => `${page.path}: ${s}`),
    );
    expect(unknown).toEqual([]);
  });

  it("has front matter, working links and an up-to-date index (pnpm skill index)", () => {
    expect(checkPages().map((p) => `${p.path}: ${p.message}`)).toEqual([]);
  });
});
