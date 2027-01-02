import { Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import type { Fitting } from "@/components/pdf/kit/fit";
import { type OnLayout, pdfTag } from "@/components/pdf/kit/layout";
import { type PdfFont, widest } from "@/components/pdf/kit/measure";
import { PdfDocument, PdfLogo } from "@/components/pdf/kit/page";
import { capitals, letterheadRow, MUTED, SheetPage, XS } from "@/components/pdf/kit/parts";
import { TNUM, timesSigns } from "@/components/pdf/kit/text";
import {
  COLORS,
  FONT,
  gaps,
  LETTER,
  type PdfStyle,
  px,
  textSize,
  u,
} from "@/components/pdf/kit/theme";
import type { Party, TextLine } from "@/components/quotes/quote-copy";
import type { PdfItem, PdfRow, QuotePdfData } from "./quote-pdf-data";
import { itemSplitAt, itemTag, type QuoteSetting } from "./quote-pdf-fit";
import {
  type Column,
  chargeNote,
  indexText,
  priceCells,
  TABLE_SIZE,
  tableColumns,
  tableStartHeight,
} from "./quote-pdf-layout";

/** Points at the page's scale, for what is measured in them. */
const pt = (points: number) => u(points / px(1));
/** The document's own font size (`print:text-[9.5pt]`), in points. */
const BASE = 9.5;
/** The body's leading (`leading-relaxed`), a little closer when tight. */
const leading = (tight: boolean) => (tight ? 1.45 : 1.625);

const SEMIBOLD: PdfStyle = { fontWeight: 600 };
const MEDIUM: PdfStyle = { fontWeight: 500 };
const MONO: PdfStyle = { fontFamily: FONT.mono };
const TEXT = textSize(u(14), 20 / 14);

/**
 * The customer's copy of one or more quotes: every quote starts a page of its own, set as its
 * `QuoteSetting` says (quote-pdf-fit.ts).
 */
export function QuotePdf({
  pages,
  title = pages[0]?.doc.title ?? "Quotation",
  onLayout,
}: {
  readonly pages: ReadonlyArray<Fitting<QuotePdfData, QuoteSetting>>;
  /** The PDF's title. */
  readonly title?: string | undefined;
  readonly onLayout: OnLayout;
}) {
  return (
    <PdfDocument title={title} onLayout={onLayout}>
      {pages.map(({ doc, fit }, i) => (
        // A page has no identity but its place.
        <QuotePage key={i} data={doc} fit={fit} />
      ))}
    </PdfDocument>
  );
}

function QuotePage({ data, fit }: { readonly data: QuotePdfData; readonly fit: QuoteSetting }) {
  const { scale, tight } = fit;
  const y = gaps(tight);
  // Laid out across the width the page has at full size: a page at 80% is laid out 25% wider.
  const width = LETTER.contentWidth / scale;
  const columns = tableColumns(data, width);
  const first = data.items[0];
  // What of the first item must fit under the header: up to where it may part, if anywhere.
  const firstSplit = !first
    ? null
    : fit.loose
      ? 2
      : fit.split === first.key
        ? itemSplitAt(first)
        : null;
  return (
    <SheetPage
      fit={fit}
      size={BASE / px(1)}
      leading={leading(tight)}
      label={`${data.items.length > 1 ? "Quotes" : "Quote"} ${data.reference}`}
    >
      <View style={letterheadRow(y(16))}>
        <View>
          <PdfLogo height={u(64)} />
          {data.company && (
            <View style={{ marginTop: y(8), ...textSize(pt(8.5), 1.375) }}>
              <Text style={SEMIBOLD}>{data.company.name}</Text>
              <Lines of={data.company.lines} />
            </View>
          )}
        </View>
        <Text style={{ ...textSize(u(24), 1.333), fontWeight: 700, ...capitals(24, 0.08) }}>
          Quotation
        </Text>
      </View>
      <Parties data={data} accountWidth={accountColumnWidth(data, width)} y={y} />
      {data.note !== "" && <Text style={{ marginBottom: y(16) }}>{data.note}</Text>}
      {/* The table starts where its header and first item fit together. */}
      <View minPresenceAhead={tableStartHeight(data, columns, firstSplit) * scale} />
      <ItemTable data={data} columns={columns} fit={fit} />
    </SheetPage>
  );
}

const Lines = ({
  of,
  style = {},
}: {
  readonly of: ReadonlyArray<string>;
  readonly style?: PdfStyle;
}) =>
  of.map((line) => (
    <Text key={line} style={style}>
      {line}
    </Text>
  ));

const Heading = ({ below, children }: { readonly below: string; readonly children: string }) => (
  <Text style={{ ...XS, ...MUTED, ...SEMIBOLD, ...capitals(12, 0.06), marginBottom: below }}>
    {children}
  </Text>
);

/** The people at RL Packaging a quote names: the customer's rep, and who prepared it. */
const peopleOf = (data: QuotePdfData) => [
  ...(data.rep ? [{ heading: "Your contact at RL Packaging", ...data.rep }] : []),
  ...(data.preparedBy ? [{ heading: "Prepared by", ...data.preparedBy }] : []),
];

/** The account column: as wide as its widest line, and never narrower than `min-w-52`. */
const accountColumnWidth = (data: QuotePdfData, width: number) => {
  const text: PdfFont = { family: FONT.sans, weight: 400, size: px(14) };
  const label = widest(
    data.account.map((row) => row.label),
    text,
  );
  const value = Math.max(
    ...data.account.map((row) =>
      widest(
        [row.value],
        row.mono ? { ...text, family: FONT.mono, weight: row.mono === "medium" ? 500 : 400 } : text,
      ),
    ),
  );
  const people = Math.max(
    0,
    ...peopleOf(data).flatMap((p) => [
      widest([p.heading], {
        family: FONT.sans,
        weight: 600,
        size: px(12),
        letterSpacing: px(12) * 0.06,
        uppercase: true,
      }),
      widest([p.name], { ...text, weight: 500 }),
      widest(p.lines, text),
    ]),
  );
  // Chrome's `auto` grid track takes its longest line while the two `1fr` columns keep room
  // for their own; here it stops at half the page, and a longer line wraps.
  return Math.min(width / 2, Math.max(px(208), label + px(12) + value + 0.5, people + 0.5));
};

function Parties({
  data: { billTo, shipTo, ...data },
  accountWidth,
  y,
}: {
  readonly data: QuotePdfData;
  readonly accountWidth: number;
  readonly y: (cssPx: number) => string;
}) {
  const party = ({ name, lines }: Party) => (
    <View>
      <Text style={SEMIBOLD}>{name}</Text>
      <Lines of={lines} style={{ marginTop: y(2) }} />
    </View>
  );
  const column: PdfStyle = { flex: 1, marginRight: u(16) };
  return (
    <View style={{ flexDirection: "row", paddingVertical: y(20) }}>
      <View style={column}>
        <Heading below={y(4)}>Bill to</Heading>
        {billTo.kind === "none" ? (
          <Text style={MUTED}>{billTo.text}</Text>
        ) : (
          <>
            {billTo.attention !== null && (
              <Text style={{ marginTop: y(2) }}>
                <Text style={MUTED}>Attn: </Text>
                {billTo.attention}
              </Text>
            )}
            {party(billTo.party)}
          </>
        )}
      </View>
      <View style={column}>
        <Heading below={y(4)}>Ship to</Heading>
        {shipTo && party(shipTo)}
      </View>
      <View style={{ width: pt(accountWidth) }}>
        {data.account.map((row, i) => (
          <View
            key={row.label}
            style={{ flexDirection: "row", ...TEXT, marginTop: i > 0 ? y(2) : 0 }}
          >
            <Text style={{ ...MUTED, marginRight: u(12) }}>{row.label}</Text>
            <Text
              style={{
                flex: 1,
                textAlign: "right",
                ...(row.mono ? MONO : {}),
                ...(row.mono === "medium" ? MEDIUM : {}),
              }}
            >
              {row.value}
            </Text>
          </View>
        ))}
        {peopleOf({ ...data, billTo, shipTo }).map((p) => (
          <View key={p.heading} style={{ marginTop: y(12), ...TEXT }}>
            <Heading below={u(2)}>{p.heading}</Heading>
            <Text style={MEDIUM}>{p.name}</Text>
            <Lines of={p.lines} />
          </View>
        ))}
      </View>
    </View>
  );
}

const ROW: PdfStyle = { flexDirection: "row", alignItems: "center" };

/** A cell's width and padding (`pr-2` on every cell but the table's last). */
const cellBox = (width: number, padded: boolean, paddingVertical: string): PdfStyle => ({
  width: pt(width),
  paddingRight: padded ? u(8) : 0,
  paddingVertical,
});
const totalWidth = (columns: ReadonlyArray<Column>) => columns.reduce((t, c) => t + c.width, 0);

interface TableProps {
  readonly columns: ReadonlyArray<Column>;
  readonly fit: QuoteSetting;
}

/**
 * The table, then the closing and terms, as `fit.carry` and `fit.split` say: an item never
 * breaks but where `split` allows, and the closing never breaks.
 */
function ItemTable({ data, columns, fit }: TableProps & { readonly data: QuotePdfData }) {
  const y = gaps(fit.tight);
  const carried = fit.carry === "item" ? data.items.slice(-1) : [];
  const item = (of: PdfItem) => <Item key={of.key} item={of} columns={columns} fit={fit} />;
  return (
    <View style={textSize(pt(TABLE_SIZE), 1.333)}>
      {/* On every page the table runs onto. */}
      <View
        fixed
        style={{
          flexDirection: "row",
          alignItems: "flex-end",
          borderTopWidth: u(1),
          borderBottomWidth: u(1),
          borderColor: COLORS.foreground,
          ...SEMIBOLD,
        }}
      >
        {columns.map((c, i) => (
          <View key={c.key} style={cellBox(c.width, i < columns.length - 1, y(6))}>
            <Lines of={c.head.split("\n")} style={{ textAlign: c.align }} />
          </View>
        ))}
      </View>
      {data.items.slice(0, data.items.length - carried.length).map(item)}
      <View wrap={fit.carry !== "item" || fit.loose === true}>
        {carried.map(item)}
        {/* Kept together on one page in any case. */}
        <View wrap={fit.loose === true}>
          <Closing data={data} fit={fit} />
        </View>
      </View>
    </View>
  );
}

/** An item, whole; or, when it is `fit.split`, as its price breaks and then the rest. */
function Item({ item, ...table }: TableProps & { readonly item: PdfItem }) {
  const at = table.fit.split === item.key ? itemSplitAt(item) : null;
  if (at === null) return <ItemRows item={item} rows={item.rows} {...table} />;
  return (
    <>
      <ItemRows item={item} rows={item.rows.slice(0, at)} {...table} />
      <ItemRows item={item} rows={item.rows.slice(at)} {...table} continued />
    </>
  );
}

function ItemRows({
  item,
  rows,
  columns,
  fit: { tight, loose = false },
  continued = false,
}: TableProps & {
  readonly item: PdfItem;
  readonly rows: ReadonlyArray<PdfRow>;
  /** The rest of an item parted across a page: its refs, its title "(continued)", its rows. */
  readonly continued?: boolean;
}) {
  const y = gaps(tight);
  const prices = columns.slice(4);
  const lead: ReadonlyArray<ReactNode> = [
    <>
      <Text style={item.ourRef.mono ? MONO : {}}>{item.ourRef.text}</Text>
      {item.yourRef !== "" && <Text>{item.yourRef}</Text>}
    </>,
    <>
      <Text style={SEMIBOLD}>
        {item.index !== null && <Text style={MUTED}>{indexText(item.index)}</Text>}
        {timesSigns(item.title)}
        {continued && <Text style={{ ...MUTED, fontWeight: 400 }}> (continued)</Text>}
      </Text>
      {!continued &&
        item.lines.map((l, i) => (
          // Lines can repeat; their position keeps them distinct.
          <Text key={i} style={MUTED}>
            {timesSigns(l)}
          </Text>
        ))}
      {!continued && item.customerNotes !== "" && (
        <Text style={{ marginTop: y(4) }}>{item.customerNotes}</Text>
      )}
    </>,
    <Text>{continued ? "" : item.join}</Text>,
    <Text>{continued ? "" : item.printed}</Text>,
  ];
  return (
    <View
      style={{
        flexDirection: "row",
        borderBottomWidth: u(1),
        borderBottomColor: COLORS.border,
        ...TNUM,
      }}
      wrap={loose}
      {...pdfTag(itemTag(item.key, continued))}
    >
      {lead.map((content, i) => (
        <View key={columns[i]?.key} style={cellBox(columns[i]?.width ?? 0, true, y(6))}>
          {content}
        </View>
      ))}
      <View style={{ flexDirection: "column", width: pt(totalWidth(prices)) }}>
        {rows.map((row, i) => (
          // A loose item's rows keep their own height and part only between them.
          <View key={i} wrap={false}>
            <PriceRow row={row} columns={prices} grow={loose ? 0 : 1} y={y} />
          </View>
        ))}
      </View>
    </View>
  );
}

/** Words across the price columns from the `from`th to the last. */
const spanOf = (row: PdfRow, columns: ReadonlyArray<Column>) => {
  switch (row.kind) {
    case "span":
      return { from: 0, text: row.text, style: row.muted ? MUTED : {} };
    case "freight":
      return { from: 0, text: row.text, style: {} };
    case "pallet":
      return { from: columns.findIndex((c) => c.key === "unit"), text: "per pallet", style: {} };
    case "oneTime":
      return row.price === null
        ? { from: 1, text: row.says, style: { textAlign: "right" } as const }
        : null;
    default:
      return null;
  }
};

/** One row of the price columns (Quantity to Total). */
function PriceRow({
  row,
  columns,
  grow,
  y,
}: {
  readonly row: PdfRow;
  readonly columns: ReadonlyArray<Column>;
  readonly grow: number;
  readonly y: (cssPx: number) => string;
}) {
  if (row.kind === "palletCounts")
    return (
      <View
        style={{
          ...ROW,
          flexGrow: grow,
          ...MUTED,
          paddingBottom: y(6),
          flexWrap: "wrap",
          justifyContent: "flex-end",
        }}
      >
        <Lines of={row.counts} style={{ marginLeft: u(12) }} />
      </View>
    );
  const cells = priceCells(row);
  const note = chargeNote(row);
  const span = spanOf(row, columns);
  return (
    <View style={{ ...ROW, flexGrow: grow }}>
      {columns.slice(0, span?.from).map((c, i) => (
        <View key={c.key} style={cellBox(c.width, i < columns.length - 1, y(6))}>
          <Text style={{ textAlign: c.align }}>
            {cells[c.key] ?? ""}
            {c.key === "quantity" && note !== null && <Text style={MUTED}> {note}</Text>}
          </Text>
        </View>
      ))}
      {span && (
        <View style={cellBox(totalWidth(columns.slice(span.from)), false, y(6))}>
          <Text style={span.style}>{span.text}</Text>
        </View>
      )}
    </View>
  );
}

/** Terms or the closing, line for line as typed (quote-terms.tsx); `size` is its font size. */
const PrintedText = ({
  paragraphs,
  size,
  gap,
  style,
}: {
  readonly paragraphs: ReadonlyArray<ReadonlyArray<TextLine>>;
  /** Points. */
  readonly size: number;
  /** Between paragraphs. */
  readonly gap: string;
  readonly style: PdfStyle;
}) => (
  <View style={{ ...style, fontSize: pt(size) }}>
    {paragraphs.map((lines, p) => (
      <View key={p} style={{ marginTop: p > 0 ? gap : 0 }}>
        {lines.map((line, i) => (
          <View key={i} wrap={false} style={{ paddingLeft: pt(line.indent * 1.25 * size) }}>
            {line.marker === null ? (
              <Text>{line.text}</Text>
            ) : (
              <View style={{ flexDirection: "row" }}>
                <Text style={{ ...TNUM, marginRight: u(6) }}>{line.marker}</Text>
                <Text style={{ flex: 1 }}>{line.text}</Text>
              </View>
            )}
          </View>
        ))}
      </View>
    ))}
  </View>
);

/** The smallest the terms print, in points, however small the page is set. */
const MIN_TERMS_PT = 6.5;

/** Approval, special instructions, the closing and the terms, in the document's own type. */
function Closing({
  data: { approval, special, closing, terms, termsHeading },
  fit: { tight, scale },
}: {
  readonly data: QuotePdfData;
  readonly fit: QuoteSetting;
}) {
  const y = gaps(tight);
  return (
    <View style={textSize(pt(BASE), leading(tight))}>
      {/* One block: react-pdf parts a closing that runs over a page by its blocks. */}
      <View>
        {approval !== null && (
          <View
            style={{
              flexDirection: "row",
              justifyContent: "flex-end",
              alignItems: "flex-end",
              marginTop: y(24),
              borderTopWidth: u(1),
              borderTopColor: COLORS.border,
              paddingTop: y(16),
              ...TEXT,
            }}
          >
            <Text style={{ ...SEMIBOLD, marginRight: u(12) }}>Approved by:</Text>
            <Text
              style={{
                minWidth: u(192),
                borderBottomWidth: u(1),
                borderBottomColor: COLORS.foreground,
                paddingHorizontal: u(4),
                paddingBottom: u(2),
              }}
            >
              {approval.name}
            </Text>
          </View>
        )}
        {special !== "" && (
          <View style={{ marginTop: y(approval === null ? 24 : 16) }}>
            <Heading below={y(4)}>Special instructions</Heading>
            <Text>{special}</Text>
          </View>
        )}
      </View>
      {closing.length > 0 && (
        <PrintedText
          paragraphs={closing}
          size={9}
          gap={y(8)}
          style={{ marginTop: y(20), lineHeight: 1.4286 }}
        />
      )}
      {termsHeading !== null && (
        <View style={{ marginTop: y(20) }}>
          <Heading below={y(8)}>{termsHeading}</Heading>
          <PrintedText
            paragraphs={terms}
            size={Math.max(8, MIN_TERMS_PT / scale)}
            gap={y(8)}
            style={{ ...MUTED, lineHeight: 1.333 }}
          />
        </View>
      )}
    </View>
  );
}
