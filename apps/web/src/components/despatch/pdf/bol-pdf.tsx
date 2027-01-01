import { Text, View } from "@react-pdf/renderer";
import {
  type CompanySettings,
  DELIVERY_METHOD_LABELS,
  type DespatchDetail,
  deliveryTimeText,
  FREIGHT_TERMS_LABELS,
} from "@rl-one/domain";
import { LINE_INSTRUCTION_LABELS } from "@rl-one/domain/literals";
import type { ReactNode } from "react";
import {
  blindShipTo,
  bolLabel,
  bolsTitle,
  linePallets,
  needsWeight,
  palletBreakdown,
  palletCount,
  shipTo,
} from "@/components/despatch/bol-copy";
import { PdfBarcode } from "@/components/pdf/kit/barcode";
import type { Fit } from "@/components/pdf/kit/fit";
import { itemText } from "@/components/pdf/kit/item-text";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { autoTableWidths, type ColumnContent, measureText } from "@/components/pdf/kit/measure";
import { PageFooter, PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import { TNUM } from "@/components/pdf/kit/text";
import { COLORS, FONT, type FontWeight, LEADING, LETTER } from "@/components/pdf/kit/theme";
import { UnbrandedPdfDocument } from "@/components/pdf/kit/unbranded";
import { companyAddressLines } from "@/lib/company-address";
import { formatDate, formatInteger, formatMoney, formatNumber } from "@/lib/format";
import {
  AddressBlock,
  DocTitle,
  type Fact,
  FactList,
  FOREGROUND_40,
  FOREGROUND_50,
  Letterhead,
  SectionHeading,
  Subtitle,
  z,
} from "./bol-pdf-parts";
import { CustomsPage } from "./customs-pdf";

/**
 * The BOL (despatch note, which is also the bill of lading and packing slip) as a PDF: who
 * shipped what to where, on which pallets, with room for the carrier's and the consignee's
 * signatures, and no prices (the invoice has them). Several BOLs in one PDF each start a new
 * page. How each is set to fit its page comes from bol-pdf-fit.tsx. Pure: no hooks, no RPC, no
 * `window`; the fonts must be registered first (components/pdf/kit/fonts.ts).
 *
 * A blind BOL (`despatch.blind`) is a "Packing slip" with no RL Packaging logo, name, address
 * or references (bol-copy.ts), and a PDF whose metadata names nobody (`UnbrandedPdfDocument`).
 */

/** How one BOL is set: its scale and spacing (kit/fit.ts), and how it runs over pages. */
export interface BolSetting extends Fit {
  /**
   * Over several pages at full size: the table's headings at the top of every page, and the
   * page count in the footer.
   */
  readonly paged: boolean;
  /** The last lines that go with the total and the signatures, so they never stand alone. */
  readonly keep: number;
}

export const BOL_FULL_SIZE: BolSetting = { scale: 1, tight: false, paged: false, keep: 3 };

export interface BolPdfProps {
  /** Each BOL and how it is set, in order. */
  readonly bols: ReadonlyArray<{
    readonly despatch: DespatchDetail;
    readonly setting: BolSetting;
    /** Print its commercial invoice for customs after it. */
    readonly customs?: boolean;
  }>;
  /** RL Packaging's details (Setup > Company) for "Shipped from"; never on a blind BOL. */
  readonly company: CompanySettings | null;
  /** Given react-pdf's laid-out pages, to measure them (kit/layout.ts). */
  readonly onLayout?: OnLayout | undefined;
}

/**
 * One or more BOLs as one PDF. With any blind BOL among them the file names nobody: no author,
 * no maker.
 */
export function BolPdf({ bols, company, onLayout }: BolPdfProps) {
  const title = bolsTitle(bols.map((b) => b.despatch));
  const pages = bols.flatMap(({ despatch, setting, customs }) => [
    <BolPage key={despatch.despatchNo} despatch={despatch} company={company} setting={setting} />,
    ...(customs && despatch.customs
      ? [
          <CustomsPage
            key={`${despatch.despatchNo}-customs`}
            despatch={despatch}
            customs={despatch.customs}
            company={company}
          />,
        ]
      : []),
  ]);
  return bols.some((b) => b.despatch.blind) ? (
    <UnbrandedPdfDocument title={title} onLayout={onLayout}>
      {pages}
    </UnbrandedPdfDocument>
  ) : (
    <PdfDocument title={title} onLayout={onLayout}>
      {pages}
    </PdfDocument>
  );
}

/** What every part of a BOL is drawn with: its scale and how its slack is taken in. */
interface Scaled {
  readonly k: number;
  /** A size in CSS pixels at the BOL's scale. */
  readonly s: (cssPx: number) => number;
  /** Vertical slack (gaps between sections, row padding): down to 40% when tight. */
  readonly v: (cssPx: number) => number;
  /** Room to write in (signature lines, the exceptions box): down to 70% when tight. */
  readonly room: (cssPx: number) => number;
}

export const scaled = ({ scale: k, tight }: Fit): Scaled => ({
  k,
  s: (n) => z(n, k),
  v: (n) => z(n, k) * (tight ? 0.4 : 1),
  room: (n) => z(n, k) * (tight ? 0.7 : 1),
});

/** One BOL's page (it may run over several), set on the sheet's `text-[12px] leading-snug`. */
function BolPage({
  despatch,
  company,
  setting,
}: {
  readonly despatch: DespatchDetail;
  readonly company: CompanySettings | null;
  readonly setting: BolSetting;
}) {
  const sc = scaled(setting);
  return (
    <PdfPage
      fontSize={sc.s(12)}
      lineHeight={LEADING.snug}
      footer={<PageFooter label={bolLabel(despatch)} />}
    >
      {despatch.blind ? (
        <BlindBol despatch={despatch} sc={sc} setting={setting} />
      ) : (
        <StandardBol despatch={despatch} company={company} sc={sc} setting={setting} />
      )}
    </PdfPage>
  );
}

function StandardBol({
  despatch: d,
  company,
  sc,
  setting,
}: {
  readonly despatch: DespatchDetail;
  readonly company: CompanySettings | null;
  readonly sc: Scaled;
  readonly setting: BolSetting;
}) {
  const { k, s, v } = sc;
  const pallets = palletCount(d);
  const mono11 = { size: s(11), mono: true } as const;
  return (
    <>
      <Letterhead
        title="BOL"
        subtitle="Bill of lading · packing slip"
        k={k}
        squeeze={setting.tight ? 0.4 : 1}
      >
        <View
          style={{
            marginTop: s(4),
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "flex-end",
            gap: s(16),
          }}
        >
          <FactList
            k={k}
            size={12}
            align="right"
            width="content"
            facts={[
              ["BOL no.", String(d.despatchNo), { mono: true }],
              ["Date", formatDate(d.despatchDate)],
              ["Invoice no.", d.invoiceNo === null ? "—" : String(d.invoiceNo)],
              ["Account", d.customerCode],
            ]}
          />
          <PdfBarcode value={String(d.despatchNo)} width={s(160)} height={s(56)} />
        </View>
      </Letterhead>

      <View style={{ marginTop: v(16), flexDirection: "row", gap: s(16) }}>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <SectionHeading k={k}>Shipped from</SectionHeading>
          <Text style={{ fontWeight: 500 }}>{company?.name || "RL Packaging"}</Text>
          {company && (
            <>
              {companyAddressLines(company).map((line) => (
                <Text key={line}>{line}</Text>
              ))}
              {company.phone && <Text>Tel. {company.phone}</Text>}
            </>
          )}
        </View>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <SectionHeading k={k}>Sold to</SectionHeading>
          <AddressBlock address={d.invoiceAddress} />
        </View>
        <View style={{ flexGrow: 1, flexBasis: 0 }}>
          <SectionHeading k={k}>Ship to</SectionHeading>
          <AddressBlock address={shipTo(d)} />
        </View>
      </View>

      <ShippingFacts despatch={d} pallets={pallets} sc={sc} />

      <LinesTable
        sc={sc}
        setting={setting}
        columns={[
          {
            header: "Customer PO",
            cells: d.lines.map((l) => [piece(sc, l.customerPo || "—", { weight: 500 })]),
          },
          {
            header: "Our order",
            cells: d.lines.map((l) => [piece(sc, `${l.orderNo}/${l.lineNo}`, mono11)]),
          },
          {
            header: "Job #",
            cells: d.lines.map((l) => [piece(sc, l.woNo === null ? "—" : String(l.woNo), mono11)]),
          },
          {
            header: "Item",
            cells: d.lines.map((l) => {
              const sub = [
                l.partNo,
                l.customerRef && `Your ref. ${l.customerRef}`,
                l.deliveryRef && `Delivery ref. ${l.deliveryRef}`,
                l.callOff &&
                  `Call-off ${l.callOff.seq}${l.callOff.reference ? ` (${l.callOff.reference})` : ""}`,
                l.disposablePallets && LINE_INSTRUCTION_LABELS.disposablePallets,
              ]
                .filter(Boolean)
                .join(" · ");
              return [
                piece(sc, itemText(l.description), { weight: 500 }),
                piece(sc, sub, { size: s(11), color: COLORS.muted }),
                piece(
                  sc,
                  l.pallets.map((p) => `#${p.palletId} × ${formatNumber(p.quantity)}`).join(" "),
                  { size: s(10), mono: true, color: COLORS.muted },
                ),
                onPallets(sc, l),
              ];
            }),
          },
          {
            header: "Ordered",
            align: "right",
            cells: d.lines.map((l) => orderedCell(sc, l)),
          },
          {
            header: "Shipped",
            align: "right",
            cells: d.lines.map((l) => [
              piece(sc, formatNumber(l.quantity), { weight: 600, tnum: true }),
              piece(sc, l.completeLine ? "Complete" : "Part", { size: s(10), color: COLORS.muted }),
              toFollow(sc, l),
            ]),
            footer: piece(sc, formatNumber(d.totalQuantity), { weight: 600, tnum: true }),
          },
          {
            header: "Pallets",
            align: "right",
            cells: palletCells(sc, d),
            footer: piece(sc, formatInteger(pallets), { weight: 600, tnum: true }),
          },
        ]}
      />
    </>
  );
}

/** The blind BOL: no RL Packaging name, logo, address or internal references. */
function BlindBol({
  despatch: d,
  sc,
  setting,
}: {
  readonly despatch: DespatchDetail;
  readonly sc: Scaled;
  readonly setting: BolSetting;
}) {
  const { k, s, v } = sc;
  const pallets = palletCount(d);
  const blindTo = blindShipTo(d);
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: s(16),
          borderBottomWidth: s(2),
          borderBottomColor: COLORS.foreground,
          paddingBottom: v(12),
        }}
      >
        <View>
          <DocTitle title="Packing slip" k={k} />
          <Subtitle k={k}>Bill of lading</Subtitle>
        </View>
        <FactList
          k={k}
          size={12}
          width="content"
          facts={[
            ["Note no.", String(d.despatchNo), { mono: true }],
            ["Date", formatDate(d.despatchDate)],
          ]}
        />
      </View>

      <View style={{ marginTop: v(16) }}>
        <SectionHeading k={k}>Ship to</SectionHeading>
        {blindTo ? <AddressBlock address={blindTo} /> : <Text>—</Text>}
      </View>

      <ShippingFacts despatch={d} pallets={pallets} sc={sc} />

      <LinesTable
        sc={sc}
        setting={setting}
        columns={[
          { header: "PO", cells: d.lines.map((l) => [piece(sc, l.customerPo || "—")]) },
          {
            header: "Item",
            cells: d.lines.map((l) => [
              piece(sc, itemText(l.description), { weight: 500 }),
              piece(
                sc,
                [
                  l.customerRef && `Ref. ${l.customerRef}`,
                  l.deliveryRef && `Delivery ref. ${l.deliveryRef}`,
                ]
                  .filter(Boolean)
                  .join(" · "),
                { size: s(11), color: COLORS.muted },
              ),
              onPallets(sc, l),
            ]),
          },
          {
            header: "Ordered",
            align: "right",
            cells: d.lines.map((l) => orderedCell(sc, l)),
          },
          {
            header: "Shipped",
            align: "right",
            cells: d.lines.map((l) => [
              piece(sc, formatNumber(l.quantity), { weight: 600, tnum: true }),
              toFollow(sc, l),
            ]),
            footer: piece(sc, formatNumber(d.totalQuantity), { weight: 600, tnum: true }),
          },
          {
            header: "Pallets",
            align: "right",
            cells: palletCells(sc, d),
            footer: piece(sc, formatInteger(pallets), { weight: 600, tnum: true }),
          },
        ]}
      />
    </>
  );
}

type Line = DespatchDetail["lines"][number];

/** The order line's quantity, and what earlier BOLs shipped of it. */
const orderedCell = (sc: Scaled, l: Line) => [
  piece(sc, formatNumber(l.orderedQty), TABULAR),
  piece(sc, l.shippedBefore > 0 ? `${formatNumber(l.shippedBefore)} before` : "", {
    size: sc.s(10),
    color: COLORS.muted,
  }),
];

/** "Pallets: 3 × 3,200, 1 × 3,204": how the line sits on its pallets, when it is known. */
const onPallets = (sc: Scaled, l: Line) =>
  piece(sc, l.palletGroups.length > 0 ? `Pallets: ${palletBreakdown(l)}` : "", {
    size: sc.s(11),
  });

/**
 * The Pallets column: it adds up to the total under it. A line whose pallets are all counted on
 * another says "Shared"; one nobody counted, on a BOL that only knows its total, says nothing.
 */
const palletCells = (sc: Scaled, d: DespatchDetail) =>
  linePallets(d).map(({ count, shared }) => [
    piece(sc, count === null || (count === 0 && shared > 0) ? "" : formatInteger(count), TABULAR),
    piece(sc, shared === 0 ? "" : count === 0 ? "Shared" : `+ ${formatInteger(shared)} shared`, {
      size: sc.s(10),
      color: COLORS.muted,
    }),
  ]);

/** What is still to come of the order line after this BOL; nothing once it is complete. */
const toFollow = (sc: Scaled, l: Line) =>
  piece(sc, l.toFollow > 0 ? `${formatNumber(l.toFollow)} to follow` : "", {
    size: sc.s(10),
    color: COLORS.muted,
  });

/**
 * What a carrier's BOL asks for (docs/transport.md, "Carrier BOLs"). A blind one leaves out who
 * pays the freight and what the goods are worth: neither is the consignee's business.
 */
const carrierFacts = (d: DespatchDetail): ReadonlyArray<Fact> =>
  d.deliveryMethod !== "carrier"
    ? []
    : [
        ...(d.freightBillTo && !d.blind
          ? [["Bill freight to", oneLine(d.freightBillTo)] as const]
          : []),
        ...(d.proNumber ? [["PRO no.", d.proNumber] as const] : []),
        ...(d.freightClass ? [["Freight class", d.freightClass] as const] : []),
        ...(d.declaredValue !== null && !d.blind
          ? [["Declared value", formatMoney(d.declaredValue)] as const]
          : []),
      ];

/** A <p> shows a run of spaces and line breaks as one space; react-pdf keeps them. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The carrier, terms, pallets and weights, with the delivery instructions beside them. */
function ShippingFacts({
  despatch: d,
  pallets,
  sc,
}: {
  readonly despatch: DespatchDetail;
  readonly pallets: number;
  readonly sc: Scaled;
}) {
  const { k, s, v } = sc;
  const time = deliveryTimeText(d);
  const facts: Array<Fact> = [
    // A freight company named on a BOL set to our truck takes the goods: it is not ours too. Nor is
    // the supplier's, which the customer need not hear of: the goods are just shipped direct.
    ...(d.deliveryMethod !== "own_truck"
      ? [["Delivery", DELIVERY_METHOD_LABELS[d.deliveryMethod]] as const]
      : d.supplierDelivers
        ? [["Delivery", "Shipped direct"] as const]
        : d.haulier
          ? []
          : [["Delivery", DELIVERY_METHOD_LABELS.own_truck] as const]),
    ...(d.haulier ? [["Carrier", d.haulier] as const] : []),
    ["Freight", FREIGHT_TERMS_LABELS[d.freightTerms]],
    ...carrierFacts(d),
    ...(time === null ? [] : [["Window", time] as const]),
    ["Pallets", formatInteger(pallets)],
    ...(d.palletGroups.length > 0 ? [["Pallet sizes", palletBreakdown(d)] as const] : []),
    ...(d.grossWeight !== null
      ? [["Gross weight", `${formatNumber(d.grossWeight)} lb`] as const]
      : needsWeight(d)
        ? [["Gross weight", "____________ lb"] as const]
        : []),
    ...(d.netWeight !== null ? [["Net weight", `${formatNumber(d.netWeight)} lb`] as const] : []),
    ...(d.volume !== null ? [["Volume", `${formatNumber(d.volume)} ft³`] as const] : []),
  ];
  // A blind BOL leaves off our order numbers, so there two orders' instructions just follow on.
  const instructions = d.orderInstructions
    .map((o) =>
      d.orderInstructions.length > 1 && !d.blind
        ? `${o.orderNo}: ${oneLine(o.text)}`
        : oneLine(o.text),
    )
    .join(" · ");
  const notes: Array<readonly [string, string]> = [
    ...(instructions ? [["Special instructions: ", instructions] as const] : []),
    ...(d.deliveryInstructions
      ? [["Delivery instructions: ", oneLine(d.deliveryInstructions)] as const]
      : []),
    ...(d.callAhead
      ? [["Call ahead: ", oneLine(d.callAheadNote) || "phone before arriving"] as const]
      : []),
    ...(d.narrative ? [["Note: ", oneLine(d.narrative)] as const] : []),
  ];
  return (
    <View
      style={{
        marginTop: v(16),
        flexDirection: "row",
        gap: s(16),
        borderWidth: s(1),
        borderColor: COLORS.foreground30,
        borderRadius: s(2),
        paddingHorizontal: s(12),
        paddingVertical: v(8),
      }}
    >
      <View style={{ flexGrow: 1, flexBasis: 0 }}>
        <FactList size={12} facts={facts} k={k} />
      </View>
      <View style={{ flexGrow: 1, flexBasis: 0 }}>
        <FactList
          k={k}
          size={12}
          facts={[
            ["Lines", formatInteger(d.lineCount)],
            ["Total quantity", formatNumber(d.totalQuantity)],
          ]}
        />
      </View>
      <View style={{ flexGrow: 1, flexBasis: 0 }}>
        {notes.map(([label, text], i) => (
          <Text key={label} style={{ marginTop: i === 0 ? 0 : s(4) }}>
            <Text style={{ color: COLORS.muted }}>{label}</Text>
            {text}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** A line of a table cell and how it is set (sizes in points). */
interface Piece {
  readonly text: string;
  readonly size: number;
  readonly weight: FontWeight;
  readonly mono: boolean;
  readonly color: string;
  /** Tabular figures. */
  readonly tnum: boolean;
}

const TABULAR = { tnum: true } as const;

export const piece = (sc: Scaled, text: string, o: Partial<Omit<Piece, "text">> = {}): Piece => ({
  text,
  size: o.size ?? sc.s(12),
  weight: o.weight ?? 400,
  mono: o.mono ?? false,
  color: o.color ?? COLORS.foreground,
  tnum: o.tnum ?? false,
});

const pieceFont = (p: Piece) => ({
  family: p.mono ? FONT.mono : FONT.sans,
  weight: p.weight,
  size: p.size,
  tnum: p.tnum,
});

interface Column {
  readonly header: string;
  readonly align?: "left" | "right";
  /** Each row's cell: its lines, top to bottom; an empty line prints nothing. */
  readonly cells: ReadonlyArray<ReadonlyArray<Piece>>;
  /** The totals row's cell; the columns before the first one with a footer read "Total". */
  readonly footer?: Piece;
}

/**
 * How wide a column would like to be and how narrow it can go, padding included, as a browser
 * measures a table column: its widest line unbroken, and its widest word.
 */
const columnContent = (
  lines: ReadonlyArray<readonly [string, Parameters<typeof measureText>[1]]>,
  padding: number,
): ColumnContent => {
  let min = 0;
  let max = 0;
  for (const [text, font] of lines) {
    if (text === "") continue;
    max = Math.max(max, measureText(text, font));
    for (const word of text.split(/\s+/)) min = Math.max(min, measureText(word, font));
  }
  return { min: min + padding, max: max + padding };
};

/**
 * The lines table: a 2px rule under the headings, a light rule under each line, a 2px rule over
 * the total. Columns are sized as a browser sizes the HTML table. A line never parts between
 * pages; over several pages the headings repeat at the top of each, and the last `keep` lines
 * go with the total and the signatures.
 */
export function LinesTable({
  columns,
  sc,
  setting,
  closing = <ReceiptSection sc={sc} />,
}: {
  readonly columns: ReadonlyArray<Column>;
  /** What goes under the total, on the same page as the last lines: the BOL's signatures. */
  readonly closing?: ReactNode;
  readonly sc: Scaled;
  readonly setting: BolSetting;
}) {
  const { s, v } = sc;
  const header = {
    family: FONT.sans,
    weight: 600,
    size: s(11),
    letterSpacing: s(11) * 0.04,
    uppercase: true,
  } as const;
  /** `pr-2` on every column but the last. */
  const cellPad = s(8);
  const last = columns.length - 1;
  const pad = (i: number) => (i === last ? 0 : cellPad);
  const widths = autoTableWidths(
    columns.map((c, i) =>
      columnContent(
        [
          [c.header, header],
          ...c.cells.flatMap((cell) => cell.map((p) => [p.text, pieceFont(p)] as const)),
          ...(c.footer ? [[c.footer.text, pieceFont(c.footer)] as const] : []),
        ],
        pad(i),
      ),
    ),
    LETTER.contentWidth,
  );
  const firstFooter = columns.findIndex((c) => c.footer !== undefined);
  const totalWidth = widths.slice(0, firstFooter).reduce((sum, w) => sum + w, 0);
  const rows = columns[0]?.cells.length ?? 0;
  const row = (r: number) => (
    <View
      key={r}
      wrap={false}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        borderBottomWidth: s(1),
        borderBottomColor: COLORS.foreground20,
      }}
    >
      {columns.map((c, i) => (
        <View
          key={c.header}
          style={{
            width: widths[i] ?? 0,
            paddingVertical: v(6),
            paddingRight: pad(i),
            alignItems: c.align === "right" ? "flex-end" : "flex-start",
          }}
        >
          {(c.cells[r] ?? []).map((p, j) =>
            p.text === "" ? null : <PieceText key={j} piece={p} align={c.align} />,
          )}
        </View>
      ))}
    </View>
  );
  const kept = Math.max(0, rows - setting.keep);
  return (
    <View style={{ marginTop: v(16) }}>
      <View
        fixed={setting.paged}
        style={{
          flexDirection: "row",
          borderBottomWidth: s(2),
          borderBottomColor: COLORS.foreground,
        }}
      >
        {columns.map((c, i) => (
          <Text
            key={c.header}
            style={{
              width: widths[i] ?? 0,
              paddingVertical: v(4),
              paddingRight: pad(i),
              textAlign: c.align ?? "left",
              fontSize: header.size,
              lineHeight: LEADING.snug,
              fontWeight: 600,
              letterSpacing: header.letterSpacing,
              textTransform: "uppercase",
            }}
          >
            {c.header}
          </Text>
        ))}
      </View>
      {Array.from({ length: kept }, (_, r) => row(r))}
      <View wrap={false}>
        {Array.from({ length: rows - kept }, (_, r) => row(kept + r))}
        <View
          style={{ flexDirection: "row", borderTopWidth: s(2), borderTopColor: COLORS.foreground }}
        >
          <Text
            style={{
              width: totalWidth,
              paddingVertical: v(6),
              paddingRight: cellPad,
              textAlign: "right",
              fontWeight: 600,
            }}
          >
            Total
          </Text>
          {/* A column with no total of its own is left empty under the rule. */}
          {columns.slice(firstFooter).map((c, n) => (
            <View
              key={c.header}
              style={{
                width: widths[firstFooter + n] ?? 0,
                paddingVertical: v(6),
                paddingRight: pad(firstFooter + n),
                alignItems: "flex-end",
              }}
            >
              {c.footer && <PieceText piece={c.footer} align="right" />}
            </View>
          ))}
        </View>
        {closing}
      </View>
    </View>
  );
}

function PieceText({
  piece: p,
  align,
}: {
  readonly piece: Piece;
  readonly align?: "left" | "right" | undefined;
}) {
  return (
    <Text
      style={{
        fontSize: p.size,
        // A unitless line height resolves against the font size beside it (kit/theme.ts).
        lineHeight: LEADING.snug,
        fontWeight: p.weight,
        ...(p.tnum ? TNUM : {}),
        color: p.color,
        textAlign: align ?? "left",
        ...(p.mono ? { fontFamily: FONT.mono } : {}),
      }}
    >
      {p.text}
    </Text>
  );
}

/** Received in good order, an exceptions box, and three signature boxes. */
function ReceiptSection({ sc }: { readonly sc: Scaled }) {
  const { s, v, room } = sc;
  const small = { color: COLORS.muted, fontSize: s(11), lineHeight: LEADING.snug } as const;
  return (
    <View style={{ marginTop: v(16), paddingTop: v(8) }}>
      <Text style={small}>
        Received the goods above in good order and condition unless noted below.
      </Text>
      <View
        style={{
          marginTop: v(12),
          height: room(48),
          borderWidth: s(1),
          borderColor: FOREGROUND_40,
          borderRadius: s(2),
          paddingHorizontal: s(8),
          paddingVertical: s(4),
        }}
      >
        <Text style={small}>Exceptions (shortages, damage)</Text>
      </View>
      <View style={{ marginTop: v(12), flexDirection: "row", gap: s(16) }}>
        <SignatureBox sc={sc} title="Shipped by" lines={["Name", "Signature", "Date"]} />
        <SignatureBox sc={sc} title="Carrier" lines={["Driver", "Signature", "Trailer no."]} />
        <SignatureBox sc={sc} title="Received by" lines={["Name", "Signature", "Date and time"]} />
      </View>
    </View>
  );
}

function SignatureBox({
  title,
  lines,
  sc,
}: {
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
  readonly sc: Scaled;
}): ReactNode {
  const { k, s, v, room } = sc;
  return (
    <View style={{ flexGrow: 1, flexBasis: 0 }}>
      <SectionHeading k={k}>{title}</SectionHeading>
      {lines.map((l, i) => (
        <View
          key={l}
          style={{
            marginTop: i === 0 ? 0 : v(12),
            paddingTop: room(16),
            borderBottomWidth: s(1),
            borderBottomColor: FOREGROUND_50,
          }}
        >
          <Text style={{ color: COLORS.muted, fontSize: s(10), lineHeight: LEADING.snug }}>
            {l}
          </Text>
        </View>
      ))}
    </View>
  );
}
