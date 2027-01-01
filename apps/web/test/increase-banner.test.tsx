import type { Quote } from "@rl-one/domain";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { IncreaseBanner } from "@/components/quotes/editor/increase-banner";

const quote = (fields: object) =>
  ({
    quoteNo: 990001,
    status: "won",
    replacedBy: null,
    versions: [],
    aiUnreviewed: false,
    breaks: [{ quantity: 5000, unitPrice: 0.06, priceOverride: false }],
    priceIncreaseSince: {
      pct: 10,
      factor: 1.1,
      increases: [{ name: "ZZ increase", effectiveDate: "2027-01-01" }],
    },
    ...fields,
  }) as unknown as Quote;

const text = (q: Quote) =>
  renderToStaticMarkup(<IncreaseBanner quote={q} canRequote={false} onRequote={() => {}} />)
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ");

it("says what a reorder costs beside the price quoted", () => {
  expect(text(quote({}))).toMatch(/reorders price at \$0\.066\S* each at 5,000, quoted \$0\.06/);
});

it("quotes no price for an old letter whose price was not read", () => {
  const old = text(quote({ aiUnreviewed: true }));
  expect(old).toContain("the price quoted was not read");
  expect(old).not.toContain("$");
  // One somebody typed since is the price.
  const typed = [{ quantity: 5000, unitPrice: 0.5, priceOverride: true }];
  expect(text(quote({ aiUnreviewed: true, breaks: typed }))).toContain("quoted $0.5");
});
