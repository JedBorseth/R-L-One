import { describe, expect, it } from "vitest";
import { canonicalRedirect } from "../src/server/canonical-host.ts";

describe("canonical host", () => {
  it("moves a workers.dev request to the site's domain, keeping path and query", () => {
    expect(
      canonicalRedirect("https://rl-one.zz.workers.dev/orders/ZZ1?tab=lines", "https://rl-one.com"),
    ).toBe("https://rl-one.com/orders/ZZ1?tab=lines");
    expect(
      canonicalRedirect("https://rl-one-staging.zz.workers.dev/mcp", "https://staging.rl-one.com"),
    ).toBe("https://staging.rl-one.com/mcp");
  });

  it("serves requests already at the site's own address", () => {
    expect(canonicalRedirect("https://rl-one.com/", "https://rl-one.com")).toBeUndefined();
    expect(
      canonicalRedirect("https://rl-one.zz.workers.dev/", "https://rl-one.zz.workers.dev"),
    ).toBeUndefined();
  });

  it("leaves local dev and anything without a site URL alone", () => {
    expect(canonicalRedirect("http://127.0.0.1:1337/", "http://localhost:1337")).toBeUndefined();
    expect(canonicalRedirect("https://rl-one.zz.workers.dev/", undefined)).toBeUndefined();
  });
});
