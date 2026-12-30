import type { CaptureResult } from "posthog-js";
import { describe, expect, it } from "vitest";
import { replayAttribute, screenOf, withoutQueryStrings } from "../src/lib/analytics.ts";

describe("usage analytics", () => {
  it("names a screen by its route pattern, without the staff layout", () => {
    expect(screenOf("/_staff/orders/$orderNo")).toBe("/orders/$orderNo");
    expect(screenOf("/_staff/")).toBe("/");
    expect(screenOf("/_staff")).toBeUndefined();
    expect(screenOf(undefined)).toBeUndefined();
  });

  it("keeps words, searches and contacts in attributes out of replays, and the page's look in", () => {
    expect(replayAttribute("aria-label", "ZZ Co")).toBe("*****");
    // What the command menu puts a customer's name in.
    expect(replayAttribute("data-value", "zz co")).toBe("*****");
    expect(replayAttribute("href", "/customers?q=ZZ%20Searched#top")).toBe("/customers");
    expect(replayAttribute("href", "mailto:buyer@zz.example")).toBe("");
    expect(replayAttribute("href", "https://rl-one.example/assets/app.css")).toBe(
      "https://rl-one.example/assets/app.css",
    );
    expect(replayAttribute("class", "flex gap-2")).toBe("flex gap-2");
    expect(replayAttribute("data-state", "open")).toBe("open");
  });

  it("sends addresses without their query string or fragment", () => {
    const event = {
      uuid: "zz",
      event: "$pageview",
      properties: {
        $current_url: "https://rl-one.example/customers?q=ZZ%20Searched#top",
        $referrer: "$direct",
        $pathname: "/customers",
      },
      $set: { $current_url: "https://rl-one.example/quotes?status=open" },
      $set_once: { $initial_current_url: "https://rl-one.example/?from=email" },
    } as unknown as CaptureResult;

    expect(withoutQueryStrings(event)).toMatchObject({
      properties: {
        $current_url: "https://rl-one.example/customers",
        $referrer: "$direct",
        $pathname: "/customers",
      },
      $set: { $current_url: "https://rl-one.example/quotes" },
      $set_once: { $initial_current_url: "https://rl-one.example/" },
    });
  });
});
