import { expect, type Page, test } from "@playwright/test";
import { STAFF_STATE } from "./auth.ts";
import { businessToday } from "./dates.ts";
import { newQuote, openQuote, retirePriceBook, rpc, testCode } from "./quotes-helpers.ts";

/**
 * The board picker's flutes (docs/quoting.md, "Board"): every flute is one button in one row,
 * single wall's then double wall's, and picking one picks its wall (no SW/DW toggle, Trello
 * card 55); a board always has a flute (no "Any"), a book's single-wall or double-wall price
 * holds for every flute of that wall, and a flute upcharge in the book goes on boards in that
 * flute only. Made-up grades and a made-up book.
 */

test.use({ storageState: STAFF_STATE });
test.describe.configure({ timeout: 90_000 });

const randomGrade = () => `ECT${100000 + Math.floor(Math.random() * 899999)}`;
const flutes = (page: Page) => page.getByRole("group", { name: "Flute" });
const chip = (page: Page, flute: string) =>
  flutes(page).getByRole("button", { name: flute, exact: true });
const priceLine = (page: Page, perMsf: string) =>
  page.getByRole("status").filter({ hasText: `${perMsf}/MSF` });

test("a board always has a flute, and every flute of a wall takes the wall's price", async ({
  page,
  request,
}) => {
  const grade = randomGrade();
  const code = testCode(10);
  await rpc(request, "upsertPriceBook", {
    code,
    name: `ZZ Flutes ${code}`,
    currency: "CAD",
    effectiveDate: businessToday(),
    active: true,
    body: {
      tiers: [{ key: "t1", label: "All orders", minMsf: 0 }],
      grades: [
        {
          id: "sw",
          key: grade,
          label: `ZZ ${grade}`,
          wall: "SW",
          flutes: ["B", "C", "E"],
          liner: "kraft",
          mediums: 1,
          prices: [150],
        },
        // Another grade in F flute, so the picker offers F.
        {
          id: "f",
          key: randomGrade(),
          label: "ZZ F only",
          wall: "SW",
          flutes: ["F"],
          liner: "kraft",
          mediums: 1,
          prices: [999],
        },
        {
          id: "dw",
          key: grade,
          label: `ZZ ${grade} DW`,
          wall: "DW",
          flutes: ["BC"],
          liner: "kraft",
          mediums: 2,
          prices: [200],
        },
      ],
      adders: [{ id: "eup", label: "ZZ E flute", on: "flute", perMSF: 6, flutes: ["E"] }],
      surcharges: [],
      sizeAdders: [],
      setup: [],
    },
  });

  try {
    // A quote saved before "Any" went: its board has no flute.
    const quote = await newQuote(request, {
      quoteType: "slotted",
      title: `ZZ flutes ${testCode()}`,
    });
    const { inputs } = await rpc<{ inputs: Record<string, unknown> }>(request, "getQuote", {
      quoteNo: quote.quoteNo,
    });
    await rpc(request, "saveQuote", {
      quoteNo: quote.quoteNo,
      inputs: {
        ...inputs,
        board: {
          wall: "SW",
          flute: null,
          grade,
          liner: "kraft",
          upgrades: {},
          supplier: code,
        },
      },
    });

    await openQuote(page, quote);
    await expect(flutes(page)).toBeVisible();
    await expect(chip(page, "Any")).toHaveCount(0);
    // No wall toggle: single wall's flutes and double wall's sit in one row, single wall first.
    await expect(page.getByRole("group", { name: "Wall" })).toHaveCount(0);
    const names = await flutes(page).getByRole("button").allTextContents();
    for (const f of ["B", "C", "E", "F"])
      expect(names.indexOf(f)).toBeLessThan(names.indexOf("BC"));
    await expect(chip(page, "BC")).toHaveAttribute("aria-pressed", "false");
    // It opens in single wall's default flute, priced.
    await expect(chip(page, "C")).toHaveAttribute("aria-pressed", "true");
    await expect(priceLine(page, "$150.00")).toBeVisible();

    // E: the wall's price plus the book's E flute upcharge.
    await chip(page, "E").click();
    await expect(chip(page, "E")).toHaveAttribute("aria-pressed", "true");
    await expect(priceLine(page, "$156.00")).toBeVisible();

    // F: the grade isn't listed in F, but the single-wall price holds, with no flute error.
    await chip(page, "F").click();
    await expect(priceLine(page, "$150.00")).toBeVisible();
    await expect(page.getByText(/flute only|confirm F flute/)).toHaveCount(0);

    // One click on BC picks double wall: the grade keeps, at the book's double-wall price.
    await chip(page, "BC").click();
    await expect(chip(page, "BC")).toHaveAttribute("aria-pressed", "true");
    await expect(chip(page, "F")).toHaveAttribute("aria-pressed", "false");
    await expect(chip(page, "Any")).toHaveCount(0);
    await expect(priceLine(page, "$200.00")).toBeVisible();

    // It saves as double wall in BC, and opens again with BC picked.
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.getByText(`Quote ${quote.reference} saved`)).toBeVisible();
    const saved = await rpc<{ inputs: { board?: { wall?: string; flute?: string } } }>(
      request,
      "getQuote",
      { quoteNo: quote.quoteNo },
    );
    expect([saved.inputs.board?.wall, saved.inputs.board?.flute]).toEqual(["DW", "BC"]);
    await page.reload();
    await expect(chip(page, "BC")).toHaveAttribute("aria-pressed", "true");
    await expect(priceLine(page, "$200.00")).toBeVisible();

    // And back to single wall with one click on C.
    await chip(page, "C").click();
    await expect(chip(page, "C")).toHaveAttribute("aria-pressed", "true");
    await expect(priceLine(page, "$150.00")).toBeVisible();
  } finally {
    await retirePriceBook(request, code);
  }
});
