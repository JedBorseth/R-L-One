import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OnTimeShare } from "@/components/despatch/on-time-share";

const says = (props: Parameters<typeof OnTimeShare>[0]) =>
  renderToStaticMarkup(<OnTimeShare {...props} />)
    .replace(/<[^>]*>/g, "")
    .replaceAll("&#x27;", "'");

describe("the share on time, in words", () => {
  const january = { from: "2026-01-01", to: "2026-01-31" };

  it("gives a month with only lines carried over no percentage", () => {
    expect(says({ ...january, onTime: 0, counted: 28, carriedOver: 28 })).toBe(
      "No on-time figure: nothing from these dates to count yet. 28 carried over from December, still not all shipped.",
    );
  });

  it("says how many of those it counts were carried over", () => {
    expect(says({ ...january, onTime: 1, counted: 4, carriedOver: 2 })).toBe(
      "25% · 1 of 4 on or before due, with 2 carried over from December, still not all shipped",
    );
    // From another day than the 1st no month can be named.
    expect(
      says({ ...january, from: "2026-01-05", onTime: 1, counted: 4, carriedOver: 2 }),
    ).toContain("2 carried over from before 01/05/26");
    expect(says({ ...january, onTime: 0, counted: 3, carriedOver: 0 })).toBe(
      "0% · 0 of 3 on or before due",
    );
  });

  it("says days still to come haven't started", () => {
    const ahead = { from: "2999-01-01", to: "2999-01-31", ahead: "Listed below." };
    expect(says({ ...ahead, onTime: 0, counted: 3, carriedOver: 3 })).toBe(
      "These dates haven't started yet, so there is no on-time figure. Listed below.",
    );
  });
});
