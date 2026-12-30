import { Text, View } from "@react-pdf/renderer";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderPdf } from "@/components/pdf/kit/layout";
import { PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import { quotePdfPages } from "@/components/quotes/pdf/quote-pdf-data";
import { quotePdfFile } from "@/components/quotes/pdf/quote-pdf-file";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import { quoteFixtures } from "../scripts/pdf/quote-fixtures.ts";

// PDF renders (and fits that render several times) outlast vitest's 5 s on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

/**
 * The PDF kit fits documents to pages by reading back what react-pdf laid out, which react-pdf
 * does not document (components/pdf/kit/layout.ts). These fail when an upgrade of the pinned
 * `@react-pdf/renderer` changes that, before a quote prints cut off or on a page too many.
 */

beforeAll(() => {
  registerNodePdfFonts();
});

/** `count` lines of text on one page that may run over several pages. */
const lines = (count: number, block = false) =>
  renderPdf((onLayout) => (
    <PdfDocument title="ZZ kit test" onLayout={onLayout}>
      <PdfPage fontSize={10} lineHeight={1.5}>
        <View wrap={!block}>
          {Array.from({ length: count }, (_, i) => (
            <Text key={i}>ZZ line {i + 1}</Text>
          ))}
        </View>
      </PdfPage>
    </PdfDocument>
  ));

describe("reading react-pdf's layout", () => {
  it("measures how full a page is", async () => {
    const { pages } = await lines(10);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.overflow).toBe(false);
    // 10 lines of 15 pt in 720 pt of room.
    expect(pages[0]?.fill).toBeCloseTo(150 / 720, 2);
  });

  it("follows text onto further pages without calling it an overflow", async () => {
    const { pages } = await lines(130);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.some((p) => p.overflow)).toBe(false);
  });

  it("sees a block that may not break running off the page", async () => {
    // react-pdf squeezes it onto the page and only warns.
    const { pages } = await lines(130, true);
    expect(pages.some((p) => p.overflow)).toBe(true);
  });
});

describe("the quote's page rule", () => {
  const fixture = (name: string) => {
    const found = quoteFixtures().find((f) => f.name === name);
    if (!found) throw new Error(`No fixture ${name}`);
    return found.input;
  };

  it("shrinks a quote a little too long for one page onto one", async () => {
    const file = await quotePdfFile(fixture("f-shrinks"));
    expect(file?.pageCount).toBe(1);
    expect(file?.fits[0]?.scale).toBeLessThan(1);
    expect(file?.fits[0]?.scale).toBeGreaterThanOrEqual(0.77);
  });

  it("runs a long quote over well-filled pages", async () => {
    const file = await quotePdfFile(fixture("g-runs-over"));
    const fills = file?.fits[0]?.fills ?? [];
    expect(fills.length).toBeGreaterThan(1);
    expect(fills.slice(0, -1).every((f) => f >= 2 / 3 && f <= 1)).toBe(true);
  }, 20_000);

  it("starts each of several quotes on a new page", async () => {
    const file = await quotePdfFile(fixture("d-several-quotes"));
    expect(file?.fits.length).toBeGreaterThan(1);
    expect(file?.pageCount).toBe(file?.fits.reduce((n, f) => n + f.fills.length, 0));
  });

  it("prints both prices of a quote that has two, and what each die is", () => {
    const input = fixture("d-several-quotes");
    const base = input.items[1]!;
    const page = quotePdfPages({
      ...input,
      showUsd: false,
      items: [
        {
          ...base,
          quote: { ...base.quote, copy: { ...base.quote.copy, priceUnit: "per_set" } },
          otherPrice: {
            label: "Shipped unassembled",
            ownLabel: "Assembled",
            addByQty: { "1000": -0.4, "3000": -0.3 },
          },
          oneTime: [
            { key: "a", label: "Die A", amount: 250, kind: "die", status: "shared" },
            { key: "b", label: "Die B", amount: 0, kind: "die", status: "customer" },
            // Only a quantity that is not on the copy is cut with it.
            { key: "c", label: "Die C", amount: 90, kind: "die", quantities: [500] },
          ],
        },
      ],
    } as typeof input)[0]!;
    expect(
      page.items[0]!.rows.flatMap((r) =>
        r.kind === "break"
          ? [`${r.quantity} ${r.price} ${r.unit} ${r.total}`]
          : r.kind === "span"
            ? [r.text]
            : r.kind === "oneTime"
              ? [`${r.label}: ${r.price ?? r.says}`]
              : [],
      ),
    ).toEqual([
      "Assembled",
      "1,000 $3.412 per set $3,412.00",
      "3,000 $2.874 per set $8,622.00",
      "Shipped unassembled",
      "1,000 $3.012 per set $3,012.00",
      "3,000 $2.574 per set $7,722.00",
      expect.stringMatching(/pallet/i),
      "Die A (your share): $250.00",
      "Die B (supplied by you): No charge",
    ]);
  });

  it("names who prepared each quote beside the rep, and a rep's own quote once", () => {
    const input = fixture("d-several-quotes");
    const preparedBy = (repCode: string | null) =>
      quotePdfPages({
        ...input,
        items: input.items.map((item) => ({
          ...item,
          quote: {
            ...item.quote,
            author: item.quote.author && { ...item.quote.author, repCode },
          },
        })),
      }).map((page) => [page.rep !== null, page.preparedBy]);
    const zed = { name: "Zed Estimator", lines: ["zed@example.com"] };
    expect(preparedBy(null)).toContainEqual([true, zed]);
    // The quote nobody is on file for names nobody.
    expect(preparedBy(null)).toContainEqual([true, null]);
    // `ZZR` is the fixture customer's rep.
    expect(preparedBy("ZZR").every(([, by]) => by === null)).toBe(true);
  });
});
