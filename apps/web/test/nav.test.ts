import { describe, expect, it } from "vitest";
import { visibleNavSections } from "../src/components/app/nav.ts";

const shown = (production: boolean) =>
  visibleNavSections({ permissions: [], production }).flatMap((section) =>
    section.items.map((item) => item.to),
  );

describe("visibleNavSections", () => {
  it("leaves the OrderlineBOX progress page out on production only", () => {
    expect(shown(false)).toContain("/progress");
    expect(shown(true)).not.toContain("/progress");
    expect(shown(true)).toContain("/");
  });
});
