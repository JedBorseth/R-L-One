import { StyleSheet, Text, View } from "@react-pdf/renderer";
import { type OnLayout, pdfTag } from "@/components/pdf/kit/layout";
import { measureText } from "@/components/pdf/kit/measure";
import { PageFooter, PdfDocument, PdfLogo, PdfPage } from "@/components/pdf/kit/page";
import { TNUM, timesSigns } from "@/components/pdf/kit/text";
import { COLORS, LETTER, type PdfStyle } from "@/components/pdf/kit/theme";
import type { TextLine } from "@/components/quotes/quote-copy";
import type { PdfItem, PdfRow, QuotePdfData } from "./quote-pdf-data";
import { type Column, indexText, tableColumns, tableStartHeight } from "./quote-pdf-layout";

/**
 * The customer's copy of one or more quotes as a PDF, drawn by react-pdf with no browser: a
 * letter page with half-inch margins in Inter and JetBrains Mono, from the words and numbers
 * `quotePdfData` works out. Every quote starts a page of its own; how each is set to fit (its
 * scale, spacing, and how it parts over pages) comes from quote-pdf-fit.tsx. Pure: no hooks,
 * no RPC, no `window`. The fonts must be registered first (components/pdf/kit/fonts.ts).
 *
 * Sizes are Chrome's, from the HTML copy this replaced: 1 CSS px is 0.75pt, so Tailwind's
 * `text-xs` (12px) is 9pt, `py-1.5` (6px) is 4.5pt, and so on. Every size is written
 * `r(points)`, in rem: a rem is the page's font size (`PdfPage`), so a page set at
 * `BASE × scale` shrinks everything on it while the margins stay half an inch.
 */
export interface QuotePdfProps {
  /**
   * Each quote's copy, in order, the scale it prints at (1 = full size) and whether its spacing
   * is closed up to fit.
   */
  readonly pages: ReadonlyArray<{
    readonly data: QuotePdfData;
    readonly scale: number;
    readonly tight?: boolean;
    /** What goes over to the next page with the closing when they don't all fit (`Carry`). */
    readonly carry?: Carry;
    /**
     * The key of an item whose rows may part between its price breaks and its other rows, the
     * rest going over to the next page under the item's ref and title "(continued)".
     */
    readonly split?: number | null;
    /**
     * The last resort for a quote with an item or a closing taller than a page: every block may
     * break anywhere, so nothing runs off the page.
     */
    readonly loose?: boolean;
  }>;
  /** The PDF's title; the first page's when left out. */
  readonly title?: string;
  /** Given react-pdf's laid-out pages once it has set them, to measure how full each one is. */
  readonly onLayout?: OnLayout | undefined;
}

/**
 * When a quote runs over a page: `item`, its last item goes over with the closing, so the terms
 * never stand alone; `closing`, the closing (approval, special instructions, closing words and
 * terms) goes over by itself as one block, the items filling the page before it.
 */
export type Carry = "item" | "closing";

/** The `tag` on a block, to find it among react-pdf's laid-out pages. */
export const BLOCK_TAG = {
  closing: "closing",
  item: (key: number) => `item:${key}`,
  continued: (key: number) => `item:${key}:continued`,
};

const FG = COLORS.foreground;
const MUTED = COLORS.muted;
const BORDER = COLORS.border;
const CONTENT = LETTER.contentWidth;
/** The account column: `min-w-52`. */
const ACCOUNT_MIN = 156;
const GAP = 12;
/** The document's own font size (`print:text-[9.5pt]`), and the size of a rem at scale 1. */
const BASE = 9.5;
/** `points` at the page's scale. */
const r = (points: number) => `${points / BASE}rem`;

/**
 * The styles at a spacing: `tight` closes up the gaps between sections, the padding in the table
 * and the leading of the address blocks, which a quote gives up before its type is made smaller.
 */
const makeStyles = (tight: boolean) => {
  const y = (points: number) => r(tight ? points * TIGHT : points);
  return StyleSheet.create({
    /** The body's leading (`leading-relaxed`), a little closer when tight. */
    page: { lineHeight: tight ? 1.45 : 1.625 },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      borderBottomWidth: r(1.5),
      borderBottomColor: FG,
      paddingBottom: y(12),
    },
    company: { marginTop: y(6), fontSize: r(8.5), lineHeight: 1.375 },
    semibold: { fontWeight: 600 },
    regular: { fontWeight: 400 },
    medium: { fontWeight: 500 },
    title: {
      fontSize: r(18),
      lineHeight: 1.333,
      fontWeight: 700,
      letterSpacing: r(1.44),
      textTransform: "uppercase",
    },
    parties: { flexDirection: "row", paddingVertical: y(15) },
    heading: {
      fontSize: r(9),
      lineHeight: 1.333,
      fontWeight: 600,
      letterSpacing: r(0.54),
      textTransform: "uppercase",
      color: MUTED,
    },
    muted: { color: MUTED },
    mono: { fontFamily: "JetBrains Mono" },
    accountRow: { flexDirection: "row", fontSize: r(10.5), lineHeight: 1.4286 },
    table: { fontSize: r(8.5), lineHeight: 1.333 },
    headRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      borderTopWidth: r(0.75),
      borderBottomWidth: r(0.75),
      borderColor: FG,
    },
    headCell: { paddingVertical: y(4.5), fontWeight: 600 },
    body: { flexDirection: "row", borderBottomWidth: r(0.75), borderBottomColor: BORDER },
    cell: { paddingVertical: y(4.5) },
    rows: { flexDirection: "column" },
    row: { flexGrow: 1, flexDirection: "row", alignItems: "center" },
    terms: { lineHeight: 1.333, color: MUTED },
    partyLine: { marginTop: y(1.5) },
    accountGap: { marginTop: y(1.5) },
    rep: { marginTop: y(9), fontSize: r(10.5), lineHeight: 1.4286 },
    note: { marginBottom: y(12) },
    customerNotes: { marginTop: y(3) },
    palletCounts: { paddingBottom: y(4.5) },
    paragraphGap: { marginTop: y(6) },
    closingTop: { marginTop: y(18) },
    approval: {
      flexDirection: "row",
      justifyContent: "flex-end",
      alignItems: "flex-end",
      borderTopWidth: r(0.75),
      borderTopColor: BORDER,
      paddingTop: y(12),
      fontSize: r(10.5),
      lineHeight: 1.4286,
    },
    specialAfterApproval: { marginTop: y(12) },
    closing: { marginTop: y(15), fontSize: r(9), lineHeight: 1.4286 },
    termsTop: { marginTop: y(15) },
    termsHeading: { marginBottom: y(6) },
    headingGap: { marginBottom: y(3) },
  });
};
type Styles = ReturnType<typeof makeStyles>;
/** How much of each gap a tight page keeps. */
const TIGHT = 0.5;
const STYLES = { normal: makeStyles(false), tight: makeStyles(true) };

/** How a page is set: its scale, its spacing and the styles for them. */
interface Look {
  readonly scale: number;
  readonly tight: boolean;
  readonly carry: Carry;
  readonly split: number | null;
  readonly loose: boolean;
  readonly s: Styles;
}

export function QuotePdf({ pages, title, onLayout }: QuotePdfProps) {
  return (
    <PdfDocument title={title ?? pages[0]?.data.title ?? "Quotation"} onLayout={onLayout}>
      {pages.map(({ data, scale, tight, carry, split, loose }, i) => (
        // A page has no identity but its place.
        <QuotePage
          key={i}
          data={data}
          look={{
            scale,
            tight: tight ?? false,
            carry: carry ?? "item",
            split: split ?? null,
            loose: loose ?? false,
            s: tight ? STYLES.tight : STYLES.normal,
          }}
        />
      ))}
    </PdfDocument>
  );
}

function QuotePage({ data, look }: { readonly data: QuotePdfData; readonly look: Look }) {
  const { s, scale } = look;
  // Laid out across the width the page has at full size: a page at 80% is laid out 25% wider.
  const width = CONTENT / scale;
  const columns = tableColumns(data, width);
  const accountWidth = accountColumnWidth(data, width);
  const first = data.items[0];
  // What of the first item must fit under the header: up to where it may part, if anywhere.
  const firstSplit = !first
    ? null
    : look.loose
      ? 2
      : look.split === first.key
        ? itemSplitAt(first)
        : null;
  return (
    <PdfPage
      fontSize={BASE * scale}
      lineHeight={s.page.lineHeight}
      footer={
        <PageFooter label={`${data.items.length > 1 ? "Quotes" : "Quote"} ${data.reference}`} />
      }
    >
      <Letterhead data={data} s={s} />
      <Parties data={data} accountWidth={accountWidth} s={s} />
      {data.note !== "" && <Text style={s.note}>{data.note}</Text>}
      {/* The table starts where its header and first item fit together. */}
      <View minPresenceAhead={tableStartHeight(data, columns, firstSplit) * scale} />
      <ItemTable data={data} columns={columns} look={look} />
    </PdfPage>
  );
}

/** The people at RL Packaging a quote names: the customer's rep, and who prepared it. */
const peopleOf = (data: QuotePdfData) => [
  ...(data.rep ? [{ heading: "Your contact at RL Packaging", ...data.rep }] : []),
  ...(data.preparedBy ? [{ heading: "Prepared by", ...data.preparedBy }] : []),
];

/** The account column is as wide as its widest line, and never narrower than `min-w-52`. */
const accountColumnWidth = (data: QuotePdfData, width: number) => {
  const label = Math.max(
    ...data.account.map((row) =>
      measureText(row.label, { family: "Inter", weight: 400, size: 10.5 }),
    ),
  );
  const value = Math.max(
    ...data.account.map((row) =>
      measureText(
        row.value,
        row.mono
          ? { family: "JetBrains Mono", weight: row.mono === "medium" ? 500 : 400, size: 10.5 }
          : { family: "Inter", weight: 400, size: 10.5 },
      ),
    ),
  );
  const people = Math.max(
    0,
    ...peopleOf(data).flatMap((p) => [
      measureText(p.heading.toUpperCase(), {
        family: "Inter",
        weight: 600,
        size: 9,
        letterSpacing: 0.54,
      }),
      measureText(p.name, { family: "Inter", weight: 500, size: 10.5 }),
      ...p.lines.map((l) => measureText(l, { family: "Inter", weight: 400, size: 10.5 })),
    ]),
  );
  // Chrome's `auto` grid track takes its longest line while the two `1fr` columns keep room
  // for their own; here it stops at half the page, and a longer line wraps.
  return Math.min(width / 2, Math.max(ACCOUNT_MIN, label + 9 + value + 0.5, people + 0.5));
};

/** The logo, `h-16` (64px) tall. */
function Logo() {
  return <PdfLogo height={r(48)} />;
}

function Letterhead({ data, s }: { readonly data: QuotePdfData; readonly s: Styles }) {
  return (
    <View style={s.header}>
      <View>
        <Logo />
        {data.company && (
          <View style={s.company}>
            <Text style={s.semibold}>{data.company.name}</Text>
            {data.company.lines.map((l) => (
              <Text key={l}>{l}</Text>
            ))}
          </View>
        )}
      </View>
      <Text style={s.title}>Quotation</Text>
    </View>
  );
}

function PartyLines({
  party,
  s,
}: {
  readonly party: { name: string; lines: ReadonlyArray<string> };
  readonly s: Styles;
}) {
  return (
    <View>
      <Text style={s.semibold}>{party.name}</Text>
      {party.lines.map((l) => (
        <Text key={l} style={s.partyLine}>
          {l}
        </Text>
      ))}
    </View>
  );
}

function Parties({
  data,
  accountWidth,
  s,
}: {
  readonly data: QuotePdfData;
  readonly accountWidth: number;
  readonly s: Styles;
}) {
  return (
    <View style={s.parties}>
      <View style={{ flex: 1, marginRight: r(GAP) }}>
        <Text style={[s.heading, s.headingGap]}>Bill to</Text>
        {data.billTo.kind === "none" ? (
          <Text style={s.muted}>{data.billTo.text}</Text>
        ) : (
          <>
            {data.billTo.attention !== null && (
              <Text style={s.partyLine}>
                <Text style={s.muted}>Attn: </Text>
                {data.billTo.attention}
              </Text>
            )}
            <PartyLines party={data.billTo.party} s={s} />
          </>
        )}
      </View>
      <View style={{ flex: 1, marginRight: r(GAP) }}>
        <Text style={[s.heading, s.headingGap]}>Ship to</Text>
        {data.shipTo && <PartyLines party={data.shipTo} s={s} />}
      </View>
      <View style={{ width: r(accountWidth) }}>
        {data.account.map((row, i) => (
          <View key={row.label} style={[s.accountRow, i > 0 ? s.accountGap : {}]}>
            <Text style={[s.muted, { marginRight: r(9) }]}>{row.label}</Text>
            <Text
              style={[
                { flex: 1, textAlign: "right" },
                row.mono ? s.mono : {},
                row.mono === "medium" ? s.medium : {},
              ]}
            >
              {row.value}
            </Text>
          </View>
        ))}
        {peopleOf(data).map((p) => (
          <View key={p.heading} style={s.rep}>
            <Text style={[s.heading, { marginBottom: r(1.5) }]}>{p.heading}</Text>
            <Text style={s.medium}>{p.name}</Text>
            {p.lines.map((l) => (
              <Text key={l}>{l}</Text>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

/** A cell's width and right padding (`pr-2` on every cell but the table's last). */
const cellBox = (width: number, padded: boolean): PdfStyle => ({
  width: r(width),
  paddingRight: padded ? r(6) : 0,
});

/**
 * The table, then the closing and terms, as `look.carry` and `look.split` say: an item never
 * breaks but where `split` allows, and the closing never breaks.
 */
function ItemTable({
  data,
  columns,
  look,
}: {
  readonly data: QuotePdfData;
  readonly columns: ReadonlyArray<Column>;
  readonly look: Look;
}) {
  const { s } = look;
  const last = data.items.at(-1);
  return (
    <View style={s.table}>
      {/* On every page the table runs onto. */}
      <View style={s.headRow} fixed>
        {columns.map((c, i) => (
          <View key={c.key} style={[s.headCell, cellBox(c.width, i < columns.length - 1)]}>
            {c.head.split("\n").map((line) => (
              <Text key={line} style={{ textAlign: c.align }}>
                {line}
              </Text>
            ))}
          </View>
        ))}
      </View>
      {data.items.map((item) =>
        item === last && look.carry === "item" ? null : (
          <Item key={item.key} item={item} columns={columns} look={look} />
        ),
      )}
      <View wrap={look.carry !== "item" || look.loose}>
        {last && look.carry === "item" && <Item item={last} columns={columns} look={look} />}
        {/* Kept together on one page in any case. */}
        <View wrap={look.loose} {...pdfTag(BLOCK_TAG.closing)}>
          <Closing data={data} look={look} />
        </View>
      </View>
    </View>
  );
}

/**
 * Where an item's rows may part across a page: after its price breaks, which never part, when
 * at least two rows stay on each side (a pallet price and its counts are one row). Null when
 * they can't.
 */
export const itemSplitAt = (item: PdfItem): number | null => {
  const at = item.rows.findIndex((row) => row.kind !== "break");
  if (at < 2) return null;
  const after = item.rows.slice(at).filter((row) => row.kind !== "palletCounts").length;
  return after >= 2 ? at : null;
};

/** An item, whole; or, when it is `look.split`, as its price breaks and then the rest. */
function Item({
  item,
  columns,
  look,
}: {
  readonly item: PdfItem;
  readonly columns: ReadonlyArray<Column>;
  readonly look: Look;
}) {
  const at = look.split === item.key ? itemSplitAt(item) : null;
  const { s, loose } = look;
  if (at === null)
    return <ItemRows item={item} rows={item.rows} columns={columns} s={s} loose={loose} tagged />;
  return (
    <>
      <ItemRows item={item} rows={item.rows.slice(0, at)} columns={columns} s={s} tagged />
      <ItemRows item={item} rows={item.rows.slice(at)} columns={columns} s={s} continued />
    </>
  );
}

function ItemRows({
  item,
  rows,
  columns,
  s,
  loose = false,
  tagged = false,
  continued = false,
}: {
  readonly item: PdfItem;
  readonly rows: ReadonlyArray<PdfRow>;
  readonly columns: ReadonlyArray<Column>;
  readonly s: Styles;
  /** May break between its rows (`loose`). */
  readonly loose?: boolean;
  readonly tagged?: boolean;
  /** The rest of an item parted across a page: its refs, its title "(continued)", its rows. */
  readonly continued?: boolean;
}) {
  const w = (key: Column["key"]) => columns.find((c) => c.key === key)?.width ?? 0;
  const lead = (key: Column["key"]) => [s.cell, cellBox(w(key), true)];
  const priceColumns = columns.slice(4);
  const blockTag = continued
    ? BLOCK_TAG.continued(item.key)
    : tagged
      ? BLOCK_TAG.item(item.key)
      : null;
  return (
    <View style={[s.body, TNUM]} wrap={loose} {...(blockTag !== null ? pdfTag(blockTag) : {})}>
      <View style={lead("ref")}>
        <Text style={item.ourRef.mono ? s.mono : {}}>{item.ourRef.text}</Text>
        {item.yourRef !== "" && <Text>{item.yourRef}</Text>}
      </View>
      <View style={lead("product")}>
        <Text style={s.semibold}>
          {item.index !== null && <Text style={s.muted}>{indexText(item.index)}</Text>}
          {timesSigns(item.title)}
          {continued && <Text style={[s.muted, s.regular]}> (continued)</Text>}
        </Text>
        {!continued &&
          item.lines.map((l, i) => (
            // Lines can repeat; their position keeps them distinct.
            <Text key={i} style={s.muted}>
              {timesSigns(l)}
            </Text>
          ))}
        {!continued && item.customerNotes !== "" && (
          <Text style={s.customerNotes}>{item.customerNotes}</Text>
        )}
      </View>
      <View style={lead("join")}>
        <Text>{continued ? "" : item.join}</Text>
      </View>
      <View style={lead("printed")}>
        <Text>{continued ? "" : item.printed}</Text>
      </View>
      <View style={[s.rows, { width: r(priceColumns.reduce((t, c) => t + c.width, 0)) }]}>
        {rows.map((row, i) => (
          // A loose item's rows keep their own height and part only between them.
          <View key={i} wrap={false}>
            <PriceRow row={row} columns={priceColumns} s={loose ? looseRows(s) : s} />
          </View>
        ))}
      </View>
    </View>
  );
}

const looseRows = (s: Styles): Styles => ({ ...s, row: { ...s.row, flexGrow: 0 } });

/** One row of the price columns (Quantity to Total). */
function PriceRow({
  row,
  columns,
  s,
}: {
  readonly row: PdfRow;
  readonly columns: ReadonlyArray<Column>;
  readonly s: Styles;
}) {
  const last = columns.length - 1;
  const cell = (i: number, text: string) => {
    const c = columns[i];
    if (!c) return null;
    return (
      <View key={c.key} style={[s.cell, cellBox(c.width, i < last)]}>
        <Text style={{ textAlign: c.align }}>{text}</Text>
      </View>
    );
  };
  const at = (key: Column["key"]) => columns.findIndex((c) => c.key === key);
  const span = (from: number, to: number) =>
    columns.slice(from, to + 1).reduce((t, c) => t + c.width, 0);
  switch (row.kind) {
    case "break":
      return (
        <View style={s.row}>{columns.map((c, i) => cell(i, row[c.key as "quantity"] ?? ""))}</View>
      );
    case "freight":
      return (
        <View style={s.row}>
          <View style={[s.cell, cellBox(span(0, last), false)]}>
            <Text>{row.text}</Text>
          </View>
        </View>
      );
    case "span":
      return (
        <View style={s.row}>
          <View style={[s.cell, cellBox(span(0, last), false)]}>
            <Text style={row.muted ? s.muted : {}}>{row.text}</Text>
          </View>
        </View>
      );
    case "pallet":
      return (
        <View style={s.row}>
          <View style={[s.cell, cellBox(columns[0]?.width ?? 0, true)]}>
            <Text style={{ textAlign: "right" }}>
              {row.label} <Text style={s.muted}>(extra)</Text>
            </Text>
          </View>
          {cell(at("price"), row.price)}
          {at("delivered") >= 0 && cell(at("delivered"), "")}
          {at("usd") >= 0 && cell(at("usd"), row.usd)}
          <View style={[s.cell, cellBox(span(at("unit"), last), false)]}>
            <Text>per pallet</Text>
          </View>
        </View>
      );
    case "palletCounts":
      return (
        <View
          style={[
            s.row,
            s.palletCounts,
            { flexWrap: "wrap", justifyContent: "flex-end", color: MUTED },
          ]}
        >
          {row.counts.map((c) => (
            <Text key={c} style={{ marginLeft: r(9) }}>
              {c}
            </Text>
          ))}
        </View>
      );
    case "oneTime":
      return (
        <View style={s.row}>
          <View style={[s.cell, cellBox(columns[0]?.width ?? 0, true)]}>
            <Text style={{ textAlign: "right" }}>
              {row.label} <Text style={s.muted}>(one-time)</Text>
            </Text>
          </View>
          {row.price === null ? (
            <View style={[s.cell, cellBox(span(1, last), false)]}>
              <Text style={{ textAlign: "right" }}>{row.says}</Text>
            </View>
          ) : (
            <>
              {cell(at("price"), row.price)}
              {at("delivered") >= 0 && cell(at("delivered"), "")}
              {at("usd") >= 0 && cell(at("usd"), row.usd)}
              {cell(at("unit"), "lot")}
              {cell(at("total"), row.price)}
              {at("totalUsd") >= 0 && cell(at("totalUsd"), row.usd)}
            </>
          )}
        </View>
      );
  }
}

/** Terms or the closing, line for line as typed (quote-terms.tsx); `size` is its font size. */
function PrintedText({
  paragraphs,
  size,
  style,
  s,
}: {
  readonly paragraphs: ReadonlyArray<ReadonlyArray<TextLine>>;
  readonly size: number;
  readonly style: PdfStyle | ReadonlyArray<PdfStyle>;
  readonly s: Styles;
}) {
  return (
    <View style={style as PdfStyle}>
      {paragraphs.map((lines, p) => (
        <View key={p} style={p > 0 ? s.paragraphGap : {}}>
          {lines.map((line, i) => (
            <View
              key={i}
              wrap={false}
              style={line.indent > 0 ? { paddingLeft: r(line.indent * 1.25 * size) } : {}}
            >
              {line.marker === null ? (
                <Text>{line.text}</Text>
              ) : (
                <View style={{ flexDirection: "row" }}>
                  <Text style={[TNUM, { marginRight: r(4.5) }]}>{line.marker}</Text>
                  <Text style={{ flex: 1 }}>{line.text}</Text>
                </View>
              )}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

/** The smallest the terms print, in points, however small the page is set. */
const MIN_TERMS_PT = 6.5;

/** Approval, special instructions, the closing and the terms, in the document's own type. */
function Closing({ data, look }: { readonly data: QuotePdfData; readonly look: Look }) {
  const { s, scale } = look;
  // The terms are 8pt, but never smaller than MIN_TERMS_PT on paper.
  const termsSize = Math.max(8, MIN_TERMS_PT / scale);
  return (
    <View style={{ fontSize: r(BASE), lineHeight: s.page.lineHeight }}>
      {(data.approval !== null || data.special !== "") && (
        <View style={s.closingTop}>
          {data.approval !== null && (
            <View style={s.approval}>
              <Text style={[s.semibold, { marginRight: r(9) }]}>Approved by:</Text>
              <Text
                style={{
                  minWidth: r(144),
                  borderBottomWidth: r(0.75),
                  borderBottomColor: FG,
                  paddingHorizontal: r(3),
                  paddingBottom: r(1.5),
                }}
              >
                {data.approval.name}
              </Text>
            </View>
          )}
          {data.special !== "" && (
            <View style={data.approval !== null ? s.specialAfterApproval : {}}>
              <Text style={[s.heading, s.headingGap]}>Special instructions</Text>
              <Text>{data.special}</Text>
            </View>
          )}
        </View>
      )}
      {data.closing.length > 0 && (
        <PrintedText paragraphs={data.closing} size={9} style={s.closing} s={s} />
      )}
      {data.termsHeading !== null && (
        <View style={s.termsTop}>
          <Text style={[s.heading, s.termsHeading]}>{data.termsHeading}</Text>
          <PrintedText
            paragraphs={data.terms}
            size={termsSize}
            style={[s.terms, { fontSize: r(termsSize) }]}
            s={s}
          />
        </View>
      )}
    </View>
  );
}
