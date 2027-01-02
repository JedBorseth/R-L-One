import { Text, View } from "@react-pdf/renderer";
import { type DraftDespatch, deliveryTimeText, tripLabel } from "@rl-one/domain";
import { draftBolFileName, palletBreakdown } from "@/components/despatch/bol-copy";
import { draftLabel } from "@/components/despatch/model";
import type { Fit } from "@/components/pdf/kit/fit";
import { itemText } from "@/components/pdf/kit/item-text";
import type { OnLayout } from "@/components/pdf/kit/layout";
import {
  figure,
  type LinesColumn,
  type LinesLook,
  LinesTable,
  type Piece,
  PLAIN_LOOK,
} from "@/components/pdf/kit/lines-table";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  fact,
  MUTED,
  PdfAddress,
  PdfFactList,
  PdfLetterhead,
  SheetPage,
  SideBySide,
  SignOff,
  XS,
} from "@/components/pdf/kit/parts";
import { LEADING, LETTER, u } from "@/components/pdf/kit/theme";
import { formatDate, qty } from "@/lib/format";
import { bolGaps, Section } from "./bol-pdf";

const LOOK: LinesLook = {
  ...PLAIN_LOOK,
  headFont: { ...PLAIN_LOOK.headFont, tnum: false },
  rowsAlign: "stretch",
  inset: 4,
};

/**
 * The draft BOL (OrderlineBOX PCKt027) as a PDF: what the warehouse picks and loads before the
 * BOL is confirmed. It is not a bill of lading: nothing has shipped and no invoice is raised
 * until the draft is confirmed. Shop-floor paperwork, so always one letter page, with a column
 * to write in what was loaded and the sign-off at the foot of the page. Pure: no hooks, no RPC.
 */
export function DraftBolPdf({
  draft,
  fit,
  onLayout,
}: {
  readonly draft: DraftDespatch;
  readonly fit: Fit;
  readonly onLayout: OnLayout;
}) {
  const v = bolGaps(fit);
  const address = draft.deliveryAddress;
  return (
    <PdfDocument title={draftBolFileName(draft)} onLayout={onLayout}>
      <SheetPage fit={fit} size={14} leading={LEADING.snug} onePage>
        {/* The page's height, so the sign-off sits at its foot. */}
        <View style={{ minHeight: LETTER.contentHeight }}>
          <PdfLetterhead
            title="Draft BOL"
            subtitle="For picking and loading. Not a BOL."
            below={v(12)}
          >
            <PdfFactList
              scale={fit.scale}
              size={14}
              width="stretch"
              facts={[
                ["Draft", draftLabel(draft.draftNo), { mono: true }],
                ["To go", formatDate(draft.despatchDate)],
                ...fact("Window", deliveryTimeText(draft)),
                ["Customer", draft.customerCode],
                ...fact("Trip", draft.tripNo === null ? "" : tripLabel(draft.tripNo), {
                  mono: true,
                }),
                ...fact("Carrier", draft.haulier),
              ]}
            />
          </PdfLetterhead>
          <SideBySide gap={24} style={{ marginTop: v(16) }}>
            <Section heading="Deliver to">
              <PdfAddress
                address={
                  address
                    ? {
                        ...address,
                        name: address.name || draft.customerName,
                        lines: address.addressLines,
                      }
                    : draft.invoiceAddress
                }
              />
            </Section>
            <Section heading="Customer">
              <Text style={{ fontWeight: 500 }}>{draft.customerName}</Text>
              {draft.orderInstructions.map((o) => (
                <Text key={o.orderNo} style={{ ...XS, marginTop: u(8) }}>
                  <Text style={{ fontWeight: 600 }}>Order {o.orderNo}: </Text>
                  {o.text}
                </Text>
              ))}
              {draft.deliveryInstructions && (
                <Text style={{ ...XS, marginTop: u(8) }}>{draft.deliveryInstructions}</Text>
              )}
            </Section>
          </SideBySide>
          <LinesTable
            columns={COLUMNS}
            lines={[...draft.lines, draft]}
            look={LOOK}
            fit={{ scale: fit.scale, carry: 0, loose: false }}
            headPad={v(4)}
            rowPad={v(4)}
            style={{ ...XS, marginTop: v(20) }}
          />
          {draft.narrative && (
            <Text style={{ marginTop: v(16) }}>
              <Text style={MUTED}>Notes: </Text>
              {draft.narrative}
            </Text>
          )}
          <View style={{ flexGrow: 1 }} />
          <SignOff
            gap={24}
            labels={["Picked by", "Loaded by", "Date"]}
            style={{ ...XS, marginTop: v(32) }}
          />
        </View>
      </SheetPage>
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

/** A column of the lines: what a line prints in it, and under them all what the whole draft does. */
const column = (
  head: string,
  cell: (l: Line) => ReadonlyArray<Piece>,
  total: (draft: DraftDespatch) => string = () => "",
  more: Partial<LinesColumn<Line | DraftDespatch>> = {},
): LinesColumn<Line | DraftDespatch> => ({
  head,
  cell: (row) => ("lines" in row ? [figure(total(row), 600)] : cell(row)),
  ...more,
});
const count = (value: number | null) => (value === null ? "" : String(value));

const COLUMNS: ReadonlyArray<LinesColumn<Line | DraftDespatch>> = [
  column(
    "Order / line",
    (l) => [
      figure(`${l.orderNo}/${l.lineNo}`),
      { text: l.callOffSeq === null ? "" : `Call-off ${l.callOffSeq}`, muted: true },
    ],
    () => "Total",
  ),
  column("Job #", (l) => [figure(l.woNo === null ? "—" : String(l.woNo))]),
  column("Customer PO", (l) => [{ text: l.customerPo || "—" }]),
  column("Item", (l) => [
    { text: l.partNo, mono: true },
    { text: l.customerRef, muted: true },
    { text: l.deliveryRef ? `Delivery ref. ${l.deliveryRef}` : "", muted: true },
  ]),
  column("Description", (l) => [
    { text: itemText(l.description) },
    { text: l.palletGroups.length > 0 ? `Pallets: ${palletBreakdown(l)}` : "" },
    { text: l.dropShip ? "Ships direct from the supplier" : "", weight: 600 },
  ]),
  column("Pick from", (l) => pickLines(l.picks).map((text) => ({ text }))),
  column(
    "Qty",
    (l) => [figure(qty(l.quantity))],
    (d) => qty(d.totalQuantity),
    { right: true },
  ),
  column(
    "Pallets",
    (l) => [figure(count(l.palletCount))],
    (d) => count(d.palletCount),
    { right: true },
  ),
  column("Loaded", () => [], undefined, { fixed: 80 }),
];
