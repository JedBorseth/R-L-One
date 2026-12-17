import { describe, expect, it } from "vitest";
import { visibleNavSections } from "../src/components/app/nav.ts";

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
