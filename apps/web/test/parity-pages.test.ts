import { describe, expect, it } from "vitest";
import { programs } from "../src/lib/parity.ts";

const routeFiles = Object.keys(import.meta.glob("../src/routes/_staff/**/*.tsx"));

/** Every staff page's address, read off the file names the router builds its routes from. */
const addresses = new Set(
  routeFiles.map(
    (file) =>
      file
        .replace("../src/routes/_staff", "")
        .replace(/\.tsx$/, "")
        .replaceAll("_.", "/")
        .replaceAll(".", "/")
        .replace(/\/index$/, "") || "/",
  ),
);

describe("the progress page's links", () => {
  it("go to the address of a sub-page kept out of its parent's layout", () => {
    const pages = programs.flatMap((p) => p.pages);
    expect(pages).toContain("/planning/work-to");
  });

  it("all go to a staff page", () => {
    const dead = programs.flatMap((p) => p.pages).filter((page) => !addresses.has(page));
    expect(dead).toEqual([]);
  });
});
