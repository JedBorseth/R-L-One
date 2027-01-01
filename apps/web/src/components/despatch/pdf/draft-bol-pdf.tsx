import { Text, View } from "@react-pdf/renderer";
import { type DraftDespatch, deliveryTimeText, tripLabel } from "@rl-one/domain";
import { draftBolFileName, palletBreakdown } from "@/components/despatch/bol-copy";
import { draftLabel } from "@/components/despatch/model";
import type { Fit } from "@/components/pdf/kit/fit";
import { itemText } from "@/components/pdf/kit/item-text";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { autoTableWidths, measureText, type PdfFont } from "@/components/pdf/kit/measure";
import { PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import { TNUM } from "@/components/pdf/kit/text";
import { COLORS, FONT, LEADING, LETTER } from "@/components/pdf/kit/theme";
import { formatDate, qty } from "@/lib/format";
import { AddressBlock, type Fact, FactList, Letterhead, SectionHeading, z } from "./bol-pdf-parts";

/**
 * The draft BOL (OrderlineBOX PCKt027) as a PDF: what the warehouse picks and loads before the
 * BOL is confirmed. It is not a bill of lading: nothing has shipped and no invoice is raised
 * until the draft is confirmed. Shop-floor paperwork, so always one letter page, with a column
 * to write in what was loaded and the sign-off at the foot of the page; a long draft is
 * tightened and then shrunk to fit (bol-pdf-fit.tsx). Pure: no hooks, no RPC, no `window`.
 */
export function DraftBolPdf({
  draft,
  fit,
  onLayout,
}: {
  readonly draft: DraftDespatch;
  /** Its scale and spacing on its one page. */
  readonly fit: Fit;
  readonly onLayout?: OnLayout | undefined;
}) {
  const k = fit.scale;
  /** Vertical slack, down to 40% when tight. */
  const v = (n: number) => z(n, k) * (fit.tight ? 0.4 : 1);
  const address = draft.deliveryAddress;
  const time = deliveryTimeText(draft);
  const facts: Array<Fact> = [
    ["Draft", draftLabel(draft.draftNo), { mono: true }],
    ["To go", formatDate(draft.despatchDate)],
    ...(time === null ? [] : [["Window", time] as const]),
    ["Customer", draft.customerCode],
    ...(draft.tripNo === null ? [] : [["Trip", tripLabel(draft.tripNo), { mono: true }] as const]),
    ...(draft.haulier ? [["Carrier", draft.haulier] as const] : []),
  ];
  return (
    <PdfDocument title={draftBolFileName(draft)} onLayout={onLayout}>
      <PdfPage fontSize={z(14, k)} lineHeight={LEADING.snug} onePage>
        {/* The page's height, so the sign-off sits at its foot. */}
        <View style={{ minHeight: LETTER.contentHeight }}>
          <Letterhead
            title="Draft BOL"
            subtitle="For picking and loading. Not a BOL."
            k={k}
            squeeze={fit.tight ? 0.4 : 1}
          >
            <FactList facts={facts} align="right" width="stretch" k={k} />
          </Letterhead>

          <View style={{ marginTop: v(16), flexDirection: "row", gap: z(24, k) }}>
            <View style={{ flexGrow: 1, flexBasis: 0 }}>
              <SectionHeading k={k}>Deliver to</SectionHeading>
              <AddressBlock
                address={
                  address
                    ? {
                        name: address.name || draft.customerName,
                        lines: address.addressLines,
                        city: address.city,
                        region: address.region,
                        postcode: address.postcode,
                        country: address.country,
                        phone: address.phone,
                        contactName: address.contactName,
                      }
                    : draft.invoiceAddress
                }
              />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 0 }}>
              <SectionHeading k={k}>Customer</SectionHeading>
              <Text style={{ fontWeight: 500 }}>{draft.customerName}</Text>
              {draft.orderInstructions.map((o) => (
                <Text
                  key={o.orderNo}
                  style={{ marginTop: z(8, k), fontSize: z(12, k), lineHeight: 16 / 12 }}
                >
                  <Text style={{ fontWeight: 600 }}>Order {o.orderNo}: </Text>
                  {o.text}
                </Text>
              ))}
              {draft.deliveryInstructions && (
                <Text style={{ marginTop: z(8, k), fontSize: z(12, k), lineHeight: 16 / 12 }}>
                  {draft.deliveryInstructions}
                </Text>
              )}
            </View>
          </View>

          <DraftLines draft={draft} k={k} tight={fit.tight} />

          {draft.narrative && (
            <Text style={{ marginTop: v(16) }}>
              <Text style={{ color: COLORS.muted }}>Notes: </Text>
              {draft.narrative}
            </Text>
          )}

          <View style={{ flexGrow: 1 }} />
          <View
            style={{
              marginTop: v(32),
              flexDirection: "row",
              gap: z(24, k),
              fontSize: z(12, k),
              lineHeight: 16 / 12,
            }}
          >
            {["Picked by", "Loaded by", "Date"].map((label) => (
              <View
                key={label}
                style={{
                  flexGrow: 1,
                  flexBasis: 0,
                  borderTopWidth: z(1, k),
                  borderTopColor: COLORS.foreground,
                  paddingTop: z(4, k),
                }}
              >
                <Text>{label}</Text>
              </View>
            ))}
          </View>
        </View>
      </PdfPage>
    </PdfDocument>
  );
}

type Line = DraftDespatch["lines"][number];

/** The pallets a line lists one under another: more go together, or its one page is past reading. */
const PICKS_LISTED = 8;

/**
 * The pallets to pick a line from, in walking order, every one named: each on a line of its own,
 * or, for a load of dozens, those of one place and quantity together ("A-12, 400 each: #1 #2").
 */
export const pickLines = (picks: Line["picks"]): ReadonlyArray<string> => {
  // The words of a place stay together, and so do a number and its count.
  const place = (p: Line["picks"][number]) =>
    (p.locationCode || "No location").replaceAll(" ", "\u00a0");
  if (picks.length <= PICKS_LISTED) {
    return picks.map((p) => `#${p.palletId}\u00a0×\u00a0${qty(p.quantity)} ${place(p)}`);
  }
  const groups: Array<{ readonly heading: string; readonly nos: Array<number> }> = [];
  for (const p of picks) {
    const heading = `${place(p)}, ${qty(p.quantity)}\u00a0each:`;
    const last = groups.at(-1);
    if (last?.heading === heading) last.nos.push(p.palletId);
    else groups.push({ heading, nos: [p.palletId] });
  }
  return groups.map(({ heading, nos }) => `${heading} ${nos.map((no) => `#${no}`).join(" ")}`);
};

/** A line of a cell: its text, and whether it is muted, semibold, monospace or tabular. */
interface DraftPiece {
  readonly text: string;
  readonly muted?: boolean;
  readonly semibold?: boolean;
  readonly mono?: boolean;
  readonly tnum?: boolean;
}

interface DraftColumn {
  readonly header: string;
  readonly align?: "right";
  /** A fixed width in CSS pixels (`w-20`). */
  readonly fixed?: number;
  readonly cell: (l: Line) => ReadonlyArray<DraftPiece>;
  readonly footer?: DraftPiece;
}

/** The lines (`text-xs`, a rule under the headings and under each line, `px-1 py-1`). */
function DraftLines({
  draft,
  k,
  tight,
}: {
  readonly draft: DraftDespatch;
  readonly k: number;
  readonly tight: boolean;
}) {
  const size = z(12, k);
  const pad = z(4, k);
  const columns: ReadonlyArray<DraftColumn> = [
    {
      header: "Order / line",
      cell: (l) => [
        { text: `${l.orderNo}/${l.lineNo}`, tnum: true },
        ...(l.callOffSeq !== null ? [{ text: `Call-off ${l.callOffSeq}`, muted: true }] : []),
      ],
      footer: { text: "Total", semibold: true },
    },
    {
      header: "Job #",
      cell: (l) => [{ text: l.woNo === null ? "—" : String(l.woNo), tnum: true }],
    },
    { header: "Customer PO", cell: (l) => [{ text: l.customerPo || "—" }] },
    {
      header: "Item",
      cell: (l) => [
        { text: l.partNo, mono: true },
        ...(l.customerRef ? [{ text: l.customerRef, muted: true }] : []),
        ...(l.deliveryRef ? [{ text: `Delivery ref. ${l.deliveryRef}`, muted: true }] : []),
      ],
    },
    {
      header: "Description",
      cell: (l) => [
        { text: itemText(l.description) },
        ...(l.palletGroups.length > 0 ? [{ text: `Pallets: ${palletBreakdown(l)}` }] : []),
        ...(l.dropShip ? [{ text: "Ships direct from the supplier", semibold: true }] : []),
      ],
    },
    {
      header: "Pick from",
      cell: (l) => pickLines(l.picks).map((text) => ({ text })),
    },
    {
      header: "Qty",
      align: "right",
      cell: (l) => [{ text: qty(l.quantity), tnum: true }],
      footer: { text: qty(draft.totalQuantity), semibold: true, tnum: true },
    },
    {
      header: "Pallets",
      align: "right",
      cell: (l) => [{ text: l.palletCount === null ? "" : String(l.palletCount), tnum: true }],
      footer: {
        text: draft.palletCount === null ? "" : String(draft.palletCount),
        semibold: true,
        tnum: true,
      },
    },
    { header: "Loaded", fixed: 80, cell: () => [] },
  ];
  const font = (p: DraftPiece): PdfFont => ({
    family: p.mono ? FONT.mono : FONT.sans,
    weight: p.semibold ? 600 : 400,
    size,
    tnum: p.tnum === true,
  });
  const widths = autoTableWidths(
    columns.map((c) => {
      if (c.fixed !== undefined) return { min: z(c.fixed, k), max: z(c.fixed, k) };
      const pieces: Array<DraftPiece> = [
        { text: c.header, semibold: true },
        ...draft.lines.flatMap((l) => c.cell(l)),
        ...(c.footer ? [c.footer] : []),
      ];
      let min = 0;
      let max = 0;
      for (const p of pieces) {
        if (p.text === "") continue;
        max = Math.max(max, measureText(p.text, font(p)));
        for (const word of p.text.split(/\s+/)) min = Math.max(min, measureText(word, font(p)));
      }
      return { min: min + 2 * pad, max: max + 2 * pad };
    }),
    LETTER.contentWidth,
  );
  const cellBox = (i: number, rule: string) => ({
    width: widths[i] ?? 0,
    paddingHorizontal: pad,
    paddingVertical: pad * (tight ? 0.4 : 1),
    borderBottomWidth: z(1, k),
    borderBottomColor: rule,
  });
  const pieceText = (p: DraftPiece, j: number, align: "right" | undefined) => (
    <Text
      key={j}
      style={{
        textAlign: align ?? "left",
        ...(p.muted ? { color: COLORS.muted } : {}),
        ...(p.semibold ? { fontWeight: 600 } : {}),
        ...(p.mono ? { fontFamily: FONT.mono } : {}),
        ...(p.tnum ? TNUM : {}),
      }}
    >
      {p.text}
    </Text>
  );
  return (
    <View style={{ marginTop: z(20, k) * (tight ? 0.4 : 1), fontSize: size, lineHeight: 16 / 12 }}>
      <View style={{ flexDirection: "row" }}>
        {columns.map((c, i) => (
          <View key={c.header} style={cellBox(i, COLORS.foreground)}>
            <Text style={{ fontWeight: 600, textAlign: c.align ?? "left" }}>{c.header}</Text>
          </View>
        ))}
      </View>
      {draft.lines.map((l) => (
        <View key={l.salesOrderLineId} style={{ flexDirection: "row" }}>
          {columns.map((c, i) => (
            <View key={c.header} style={cellBox(i, COLORS.border)}>
              {c.cell(l).map((p, j) => (p.text === "" ? null : pieceText(p, j, c.align)))}
            </View>
          ))}
        </View>
      ))}
      <View style={{ flexDirection: "row" }}>
        {columns.map((c, i) => (
          <View key={c.header} style={cellBox(i, COLORS.border)}>
            {c.footer && c.footer.text !== "" && pieceText(c.footer, 0, c.align)}
          </View>
        ))}
      </View>
    </View>
  );
}
