import { Text, View } from "@react-pdf/renderer";
import type { CompanySettings, PriceIncreaseLetter, PriceIncreaseLetterItem } from "@rl-one/domain";
import type { ReactNode } from "react";
import type { Fit } from "@/components/pdf/kit/fit";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { autoTableWidths, minContentWidth, widest } from "@/components/pdf/kit/measure";
import { PageFooter, PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import {
  PdfAddress,
  PdfFacts,
  PdfLetterhead,
  PdfSectionHeading,
  type Rem,
  remOf,
} from "@/components/pdf/kit/sheet-parts";
import { TNUM, timesSigns } from "@/components/pdf/kit/text";
import {
  COLORS,
  FONT,
  LEADING,
  LETTER,
  type PdfStyle,
  px,
  textSize,
} from "@/components/pdf/kit/theme";
import {
  COMPANY,
  letterHeading,
  longDate,
  paragraphs,
  priceText,
  quantityText,
} from "@/components/quotes/increases/letter-wording";
import { companyLetterhead } from "@/lib/company-address";

/**
 * The letter that tells a customer about a price increase, as a PDF drawn by react-pdf with
 * no browser: the % and the date it starts, and each of their prices before and after. The
 * words are letter-wording.ts's. Every letter starts a page of its own.
 *
 * How each letter is set (one page at full size, closed up, or shrunk; else full size over
 * several pages) comes from letter-pdf-fit.tsx. Over several pages the price table's headings
 * repeat on each page, no row is split, the last rows go over with the footnote and the
 * sign-off, and the footer says "Price adjustment · ZZACME · Page 2 of 3".
 *
 * Sizes are Chrome's from the HTML letter this replaced (`text-[12px]` is 9 pt), written in rem
 * (`r`), so one `fontSize` on the page shrinks the whole letter while the margins stay put.
 * Pure: no hooks, no RPC. The fonts must be registered first (components/pdf/kit/fonts.ts).
 */

/** How one letter is set. */
export interface LetterSetting extends Fit {
  /** Full size over several pages, with "Page n of m" at the foot. */
  readonly paged: boolean;
  /** How many of the last price rows go over with the footnote and sign-off. */
  readonly carry: number;
  /** The last resort, when the footnote and sign-off block is taller than a page: it may break. */
  readonly loose: boolean;
}

export const ONE_PAGE: LetterSetting = {
  scale: 1,
  tight: false,
  paged: false,
  carry: 0,
  loose: false,
};

/** The table's text at full size (`text-[12px]`), in points: the size of a rem at scale 1. */
export const LETTER_BASE = px(12);
/** The letter's own words (`text-[13px]`). */
const WORDS = px(13);
/** The cell padding between columns (`pr-2`). */
const PAD = px(8);
/** How much of each gap a tightened letter keeps. */
const TIGHT = 0.5;

const r = remOf(LETTER_BASE);

export function IncreaseLettersPdf({
  letters,
  signedBy,
  printedOn,
  company,
  onLayout,
}: {
  /** Each customer's letter, in order, and how it is set. */
  readonly letters: ReadonlyArray<{
    readonly letter: PriceIncreaseLetter;
    readonly setting: LetterSetting;
  }>;
  /** Who signs: the user printing. */
  readonly signedBy: string;
  /** The date the letters are dated (ISO; today when printed). */
  readonly printedOn: string;
  /** Our address, phone and email under the logo; null prints the logo alone. */
  readonly company: CompanySettings | null;
  readonly onLayout?: OnLayout | undefined;
}) {
  const first = letters[0]?.letter;
  const title =
    letters.length === 1 && first
      ? `${first.increaseName}: ${first.customerName}`
      : first
        ? `${first.increaseName}: letters`
        : "Price increase letters";
  return (
    <PdfDocument title={title} onLayout={onLayout}>
      {letters.map(({ letter, setting }) => (
        <LetterPage
          key={letter.customerCode}
          letter={letter}
          setting={setting}
          signedBy={signedBy}
          printedOn={printedOn}
          company={company}
        />
      ))}
    </PdfDocument>
  );
}

const tableFont = (weight: 400 | 600, mono = false) =>
  ({ family: mono ? FONT.mono : FONT.sans, weight, size: LETTER_BASE, tnum: true }) as const;

/**
 * The price table's column widths in points at full size, as a browser's automatic table
 * layout shares out the page's width (`autoTableWidths`). A letter shrunk to `scale` has the
 * room of a wider page, as a zoomed-out browser page does.
 */
const columnWidths = (letter: PriceIncreaseLetter, scale: number) => {
  const items = letter.items;
  const column = (
    heading: string,
    cells: ReadonlyArray<string>,
    font = tableFont(400),
    pad = PAD,
  ) => ({
    min:
      Math.max(
        minContentWidth(heading, tableFont(600)),
        ...cells.map((c) => minContentWidth(c, font)),
      ) + pad,
    max: Math.max(widest([heading], tableFont(600)), widest(cells, font)) + pad,
  });
  const nowrap = (c: { readonly min: number; readonly max: number }) => ({
    min: c.max,
    max: c.max,
  });
  const part = nowrap({
    min: 0,
    max:
      Math.max(
        widest(["Part"], tableFont(600)),
        widest(
          items.map((i) => i.partNo),
          tableFont(400, true),
        ),
        widest(
          items.filter((i) => i.customerRef).map((i) => `Your ref ${i.customerRef}`),
          tableFont(400),
        ),
      ) + PAD,
  });
  const [p, description, quantity, current, next] = autoTableWidths(
    [
      part,
      column(
        "Description",
        items.map((i) => timesSigns(i.description)),
      ),
      nowrap(
        column(
          "Quantity",
          items.map((i) => quantityText(i, items)),
        ),
      ),
      nowrap(
        column(
          "Current price",
          items.map((i) => priceText(i, i.oldPrice)),
        ),
      ),
      nowrap(
        column(
          `From ${longDate(letter.effectiveDate)}`,
          items.map((i) => priceText(i, i.newPrice)),
          tableFont(600),
          0,
        ),
      ),
    ],
    LETTER.contentWidth / scale,
  );
  return {
    part: p ?? 0,
    description: description ?? 0,
    quantity: quantity ?? 0,
    current: current ?? 0,
    next: next ?? 0,
  };
};

function LetterPage({
  letter,
  setting,
  signedBy,
  printedOn,
  company,
}: {
  readonly letter: PriceIncreaseLetter;
  readonly setting: LetterSetting;
  readonly signedBy: string;
  readonly printedOn: string;
  readonly company: CompanySettings | null;
}) {
  // Gaps and padding, closed up on a tightened letter.
  const g: Rem = (points) => r(setting.tight ? points * TIGHT : points);
  const effective = longDate(letter.effectiveDate);
  const section = g(px(20));
  const from = companyLetterhead(company);
  const signOff = (
    <View wrap={false} style={{ marginTop: section, ...textSize(r(WORDS), LEADING.normal) }}>
      <Text>Sincerely,</Text>
      <Text style={{ marginTop: g(px(24)), fontWeight: 500 }}>{signedBy}</Text>
      <Text>{COMPANY}</Text>
    </View>
  );
  return (
    <PdfPage
      fontSize={LETTER_BASE * setting.scale}
      lineHeight={LEADING.normal}
      footer={<PageFooter label={`Price adjustment · ${letter.customerCode}`} />}
    >
      <PdfLetterhead
        r={r}
        gap={g}
        title="Price adjustment"
        from={
          from.lines.length > 0 ? (
            <View style={{ ...textSize(r(px(11)), LEADING.snug), color: COLORS.muted }}>
              <Text style={{ color: COLORS.foreground, fontWeight: 600 }}>{from.name}</Text>
              {from.lines.map((line) => (
                <Text key={line}>{line}</Text>
              ))}
            </View>
          ) : undefined
        }
      >
        <PdfFacts
          r={r}
          size={LETTER_BASE}
          facts={[
            ["Date", longDate(printedOn)],
            ["Account", letter.customerCode],
            ["Effective", effective],
          ]}
        />
      </PdfLetterhead>

      {letter.status === "draft" ? (
        <Text
          style={{
            ...textSize(r(WORDS), LEADING.normal),
            marginTop: section,
            borderWidth: r(px(2)),
            borderColor: COLORS.foreground,
            borderRadius: r(px(4)),
            paddingHorizontal: r(px(12)),
            paddingVertical: g(px(6)),
            textAlign: "center",
            fontWeight: 600,
            letterSpacing: r(WORDS * 0.04),
            textTransform: "uppercase",
          }}
        >
          Draft: not approved yet
        </Text>
      ) : null}

      <View style={{ marginTop: section }}>
        <PdfSectionHeading r={r}>To</PdfSectionHeading>
        <PdfAddress address={letter.address} />
      </View>

      {/* The letter itself: `text-[13px] leading-relaxed space-y-3`. */}
      <View
        style={{
          marginTop: section,
          ...textSize(r(WORDS), setting.tight ? 1.45 : LEADING.relaxed),
        }}
      >
        <Text style={{ fontWeight: 600 }}>{letterHeading(letter)}</Text>
        {["Hello,", ...paragraphs(letter)].map((p) => (
          <Text key={p} style={{ marginTop: g(px(12)) }}>
            {p}
          </Text>
        ))}
      </View>

      {letter.items.length > 0 ? (
        <PriceTable
          letter={letter}
          setting={setting}
          g={g}
          tail={
            <>
              <Text
                style={{
                  ...textSize(r(px(11)), LEADING.normal),
                  marginTop: section,
                  color: COLORS.muted,
                }}
              >
                Prices in {letter.currencyCode}, before taxes.
              </Text>
              {signOff}
            </>
          }
        />
      ) : (
        signOff
      )}
    </PdfPage>
  );
}

/**
 * The price table. Over several pages its headings repeat at the top of each, a row never
 * splits, and `tail` (the footnote and sign-off) stays on a page with the last rows.
 */
function PriceTable({
  letter,
  setting,
  g,
  tail,
}: {
  readonly letter: PriceIncreaseLetter;
  readonly setting: LetterSetting;
  readonly g: Rem;
  readonly tail: ReactNode;
}) {
  const w = columnWidths(letter, setting.scale);
  const col = {
    part: { width: r(w.part), paddingRight: r(PAD) },
    description: { width: r(w.description), paddingRight: r(PAD) },
    quantity: { width: r(w.quantity), paddingRight: r(PAD) },
    current: { width: r(w.current), paddingRight: r(PAD), textAlign: "right" as const },
    next: { width: r(w.next), textAlign: "right" as const },
  };
  const rowPad = g(px(4));
  const rows = letter.items.map((item) => (
    <PriceRow
      key={`${item.partNo}-${item.basis}-${item.quantity}-${item.description}`}
      item={item}
      quantity={quantityText(item, letter.items)}
      col={col}
      pad={rowPad}
    />
  ));
  const carry = setting.paged ? Math.min(setting.carry, rows.length) : 0;
  const head = { fontWeight: 600 };
  return (
    <View style={{ marginTop: g(px(20)), ...TNUM }}>
      <View
        fixed
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          borderBottomWidth: r(px(1)),
          borderBottomColor: COLORS.foreground,
        }}
      >
        <Text style={[col.part, head, { paddingVertical: rowPad }]}>Part</Text>
        <Text style={[col.description, head, { paddingVertical: rowPad }]}>Description</Text>
        <Text style={[col.quantity, head, { paddingVertical: rowPad }]}>Quantity</Text>
        <Text style={[col.current, head, { paddingVertical: rowPad }]}>Current price</Text>
        <Text style={[col.next, head, { paddingVertical: rowPad }]}>
          From {longDate(letter.effectiveDate)}
        </Text>
      </View>
      {rows.slice(0, rows.length - carry)}
      <View wrap={setting.loose}>
        {rows.slice(rows.length - carry)}
        {tail}
      </View>
    </View>
  );
}

function PriceRow({
  item,
  quantity,
  col,
  pad,
}: {
  readonly item: PriceIncreaseLetterItem;
  readonly quantity: string;
  readonly col: Readonly<
    Record<"part" | "description" | "quantity" | "current" | "next", PdfStyle>
  >;
  readonly pad: string;
}) {
  return (
    <View
      wrap={false}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        borderBottomWidth: r(px(1)),
        borderBottomColor: COLORS.border,
      }}
    >
      <View style={[col.part, { paddingVertical: pad }]}>
        <Text style={{ fontFamily: FONT.mono }}>{item.partNo}</Text>
        {item.customerRef ? (
          <Text style={{ color: COLORS.muted }}>Your ref {item.customerRef}</Text>
        ) : null}
      </View>
      <Text style={[col.description, { paddingVertical: pad }]}>
        {timesSigns(item.description)}
      </Text>
      <Text style={[col.quantity, { paddingVertical: pad }]}>{quantity}</Text>
      <Text style={[col.current, { paddingVertical: pad }]}>{priceText(item, item.oldPrice)}</Text>
      <Text style={[col.next, { paddingVertical: pad, fontWeight: 600 }]}>
        {priceText(item, item.newPrice)}
      </Text>
    </View>
  );
}
