import { describe, expect, it } from "vitest";
import { safeRedirect } from "../src/lib/safe-redirect.ts";

describe("safeRedirect", () => {
  it("keeps paths on this site, with their query and hash", () => {
    expect(safeRedirect("/orders/1042")).toBe("/orders/1042");
    expect(safeRedirect("/quotes?status=open#top")).toBe("/quotes?status=open#top");
    expect(safeRedirect("/api/auth/oauth2/authorize?client_id=zz&state=a%2Fb")).toBe(
      "/api/auth/oauth2/authorize?client_id=zz&state=a%2Fb",
    );
  });

  it("sends anything else to the dashboard", () => {
    for (const target of [
      undefined,
      "",
      "orders",
      "https://example.com/",
      "//example.com",
      "/\\example.com",
      "/\t/example.com",
      "/\n/example.com",
      "\\\\example.com",
    ]) {
      expect(safeRedirect(target)).toBe("/");
    }
  });
});
