import { describe, expect, it } from "vitest";
import { authorizePathFor, signInPathFor } from "../src/lib/oauth-query.ts";

describe("authorizePathFor", () => {
  it("drops the signature and `login` from `prompt`", () => {
    const signed =
      "response_type=code&client_id=ZZ1&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback" +
      "&prompt=login+consent&exp=1&ba_iat=2&ba_param=client_id&ba_param=prompt&ba_pl=s&sig=abc";
    expect(authorizePathFor(signed)).toBe(
      "/api/auth/oauth2/authorize?response_type=code&client_id=ZZ1" +
        "&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&prompt=consent",
    );
  });

  it("leaves `prompt` out when `login` was all it asked", () => {
    expect(authorizePathFor("?client_id=ZZ1&prompt=login&sig=abc")).toBe(
      "/api/auth/oauth2/authorize?client_id=ZZ1",
    );
  });

  it("has nothing to authorize without a client", () => {
    expect(authorizePathFor("")).toBeUndefined();
    expect(authorizePathFor("sig=abc")).toBeUndefined();
  });
});

describe("signInPathFor", () => {
  it("comes back to the path once signed in", () => {
    expect(signInPathFor("/api/auth/oauth2/authorize?client_id=ZZ1")).toBe(
      "/sign-in?redirect=%2Fapi%2Fauth%2Foauth2%2Fauthorize%3Fclient_id%3DZZ1",
    );
    expect(signInPathFor(undefined)).toBe("/sign-in");
  });
});
