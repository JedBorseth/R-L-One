import { Text, View } from "@react-pdf/renderer";
import {
  type CompanySettings,
  DELIVERY_METHOD_LABELS,
  type DespatchDetail,
  deliveryTimeText,
  FREIGHT_TERMS_LABELS,
} from "@rl-one/domain";
import { LINE_INSTRUCTION_LABELS } from "@rl-one/domain/literals";
import type { ComponentProps } from "react";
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
import type { Fitting } from "@/components/pdf/kit/fit";
import type { TableFit } from "@/components/pdf/kit/fit-table";
import { itemText } from "@/components/pdf/kit/item-text";
import type { OnLayout } from "@/components/pdf/kit/layout";
import {
  capitalsLook,
  figure,
  type LinesColumn,
  LinesTable,
  type Piece,
  totalRow,
  under,
} from "@/components/pdf/kit/lines-table";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  DocTitle,
  type Fact,
  fact,
  letterheadRow,
  MUTED,
  PdfAddress,
  PdfCompany,
  PdfFactList,
  PdfLetterhead,
  PdfSection,
  SheetPage,
  SideBySide,
} from "@/components/pdf/kit/parts";
import { COLORS, gaps, LEADING, px, textSize, u } from "@/components/pdf/kit/theme";
import { formatDate, formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { CustomsPage } from "./customs-pdf";

/** `border-foreground/40` and `/50` on white, for the receipt's boxes and writing lines. */
const FOREGROUND_40 = "#a3a2a1";
const FOREGROUND_50 = "#8d8b8a";

export const BOL_LOOK = capitalsLook(LEADING.snug);

/** How one BOL is set, and whether its commercial invoice for customs prints after it. */
export interface BolSetting extends TableFit {
  readonly customs?: boolean;
}

/**
 * BOLs (despatch note, bill of lading and packing slip in one) as a PDF, each from a new page, set
 * as its `BolSetting` says (bol-pdf-file.tsx), with no prices: the invoice has them. Pure: no
 * hooks, no RPC; the fonts must be registered first.
 *
 * A blind BOL (`despatch.blind`) is a "Packing slip" with no RL Packaging logo, name, address or
 * references (bol-copy.ts), and a PDF with one in it names nobody as its author or maker.
 */
export function BolPdf({
  pages,
  company,
  onLayout,
}: {
  readonly pages: ReadonlyArray<Fitting<DespatchDetail, BolSetting>>;
  /** RL Packaging's details (Setup > Company) for "Shipped from"; never on a blind BOL. */
  readonly company: CompanySettings | null;
  readonly onLayout: OnLayout;
}) {
  return (
    <PdfDocument
      title={bolsTitle(pages.map((p) => p.doc))}
      unbranded={pages.some((p) => p.doc.blind)}
      onLayout={onLayout}
    >
      {pages.flatMap(({ doc, fit }) => [
        <BolPage key={doc.despatchNo} despatch={doc} company={company} fit={fit} />,
        ...(fit.customs && doc.customs
          ? [
              <CustomsPage
                key={`${doc.despatchNo}-customs`}
                despatch={doc}
                customs={doc.customs}
                company={company}
              />,
            ]
          : []),
      ])}
    </PdfDocument>
  );
}

/** A section of a BOL or a sheet set like one (`leading-snug`). */
export const Section = (props: ComponentProps<typeof PdfSection>) => (
  <PdfSection leading={LEADING.snug} {...props} />
);

/** Vertical slack on a BOL (gaps between sections, row padding): down to 40% when tight. */
export const bolGaps = (fit: { readonly tight: boolean }) => gaps(fit.tight, 0.4);

interface PartProps {
  readonly despatch: DespatchDetail;
  readonly fit: TableFit;
}

/** One BOL's page (it may run over several), on the sheet's `text-[12px] leading-snug`. */
function BolPage({
  despatch: d,
  company,
  fit,
}: PartProps & { readonly company: CompanySettings | null }) {
  const v = bolGaps(fit);
  const blindTo = blindShipTo(d);
  return (
    <SheetPage fit={fit} leading={LEADING.snug} label={bolLabel(d)}>
      {d.blind ? (
        <>
          <View style={letterheadRow(v(12))}>
            <View>
              <DocTitle title="Packing slip" subtitle="Bill of lading" align="left" />
            </View>
            <PdfFactList
              scale={fit.scale}
              align="left"
              width="content"
              facts={[
                ["Note no.", String(d.despatchNo), { mono: true }],
                ["Date", formatDate(d.despatchDate)],
              ]}
            />
          </View>
          <Section heading="Ship to" above={v(16)}>
            {blindTo ? <PdfAddress address={blindTo} /> : <Text>—</Text>}
          </Section>
        </>
      ) : (
        <>
          <PdfLetterhead title="BOL" subtitle="Bill of lading · packing slip" below={v(12)}>
            <View style={{ marginTop: u(4), flexDirection: "row", alignItems: "flex-start" }}>
              <PdfFactList
                scale={fit.scale}
                width="content"
                facts={[
                  ["BOL no.", String(d.despatchNo), { mono: true }],
                  ["Date", formatDate(d.despatchDate)],
                  ["Invoice no.", d.invoiceNo === null ? "—" : String(d.invoiceNo)],
                  ["Account", d.customerCode],
                ]}
              />
              <View style={{ marginLeft: u(16) }}>
                <PdfBarcode
                  value={String(d.despatchNo)}
                  width={px(160) * fit.scale}
                  height={px(56) * fit.scale}
                />
              </View>
            </View>
          </PdfLetterhead>
          <SideBySide gap={16} style={{ marginTop: v(16) }}>
            <Section heading="Shipped from">
              <PdfCompany company={company} />
            </Section>
            <Section heading="Sold to">
              <PdfAddress address={d.invoiceAddress} />
            </Section>
            <Section heading="Ship to">
              <PdfAddress address={shipTo(d)} />
            </Section>
          </SideBySide>
        </>
      )}
      <ShippingFacts despatch={d} fit={fit} />
      <BolLines despatch={d} fit={fit} />
    </SheetPage>
  );
}

type Line = DespatchDetail["lines"][number];

function BolLines({ despatch: d, fit }: PartProps) {
  const v = bolGaps(fit);
  const columns = d.blind ? blindColumns(d) : bolColumns(d);
  return (
    <LinesTable
      columns={columns}
      lines={d.lines}
      look={BOL_LOOK}
      fit={fit}
      headPad={v(4)}
      rowPad={v(6)}
      style={{ marginTop: v(16) }}
      sums={[totalRow(columns)]}
    >
      <ReceiptSection fit={fit} />
    </LinesTable>
  );
}

const bolColumns = (d: DespatchDetail): ReadonlyArray<LinesColumn<Line>> => [
  { head: "Customer PO", cell: (l) => [{ text: l.customerPo || "—", weight: 500 }] },
  { head: "Our order", cell: (l) => [{ text: `${l.orderNo}/${l.lineNo}`, size: 11, mono: true }] },
  {
    head: "Job #",
    cell: (l) => [{ text: l.woNo === null ? "—" : String(l.woNo), size: 11, mono: true }],
  },
  {
    head: "Item",
    cell: (l) => [
      { text: itemText(l.description), weight: 500 },
      under(
        [
          l.partNo,
          l.customerRef && `Your ref. ${l.customerRef}`,
          l.deliveryRef && `Delivery ref. ${l.deliveryRef}`,
          l.callOff &&
            `Call-off ${l.callOff.seq}${l.callOff.reference ? ` (${l.callOff.reference})` : ""}`,
          l.disposablePallets && LINE_INSTRUCTION_LABELS.disposablePallets,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
      {
        ...under(
          l.pallets.map((p) => `#${p.palletId} × ${formatNumber(p.quantity)}`).join(" "),
          10,
        ),
        mono: true,
      },
      onPallets(l),
    ],
  },
  ...countColumns(d, (l) => [under(l.completeLine ? "Complete" : "Part", 10)]),
];

/** A blind BOL's: none of our own references. */
const blindColumns = (d: DespatchDetail): ReadonlyArray<LinesColumn<Line>> => [
  { head: "PO", cell: (l) => [{ text: l.customerPo || "—" }] },
  {
    head: "Item",
    cell: (l) => [
      { text: itemText(l.description), weight: 500 },
      under(
        [
          l.customerRef && `Ref. ${l.customerRef}`,
          l.deliveryRef && `Delivery ref. ${l.deliveryRef}`,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
      onPallets(l),
    ],
  },
  ...countColumns(d, () => []),
];

/** "Pallets: 3 × 3,200, 1 × 3,204": how the line sits on its pallets, when it is known. */
const onPallets = (l: Line): Piece => ({
  text: l.palletGroups.length > 0 ? `Pallets: ${palletBreakdown(l)}` : "",
  size: 11,
});

/** Ordered (and what earlier BOLs shipped), shipped (and what is still to come) and pallets. */
const countColumns = (
  d: DespatchDetail,
  shipped: (l: Line) => ReadonlyArray<Piece>,
): ReadonlyArray<LinesColumn<Line>> => {
  const pallets = new Map(linePallets(d).map((counted, i) => [d.lines[i], counted]));
  return [
    {
      head: "Ordered",
      right: true,
      cell: (l) => [
        figure(formatNumber(l.orderedQty)),
        under(l.shippedBefore > 0 ? `${formatNumber(l.shippedBefore)} before` : "", 10),
      ],
    },
    {
      head: "Shipped",
      right: true,
      cell: (l) => [
        figure(formatNumber(l.quantity), 600),
        ...shipped(l),
        under(l.toFollow > 0 ? `${formatNumber(l.toFollow)} to follow` : "", 10),
      ],
      total: figure(formatNumber(d.totalQuantity), 600),
    },
    {
      // It adds up to the total under it. A line whose pallets are all counted on another says
      // "Shared"; one nobody counted, on a BOL that only knows its total, says nothing.
      head: "Pallets",
      right: true,
      cell: (l) => {
        const { count = null, shared = 0 } = pallets.get(l) ?? {};
        return [
          figure(count === null || (count === 0 && shared > 0) ? "" : formatInteger(count)),
          under(
            shared === 0 ? "" : count === 0 ? "Shared" : `+ ${formatInteger(shared)} shared`,
            10,
          ),
        ];
      },
      total: figure(formatInteger(palletCount(d)), 600),
    },
  ];
};

/**
 * What a carrier's BOL asks for (docs/transport.md, "Carrier BOLs"). A blind one leaves out who
 * pays the freight and what the goods are worth: neither is the consignee's business.
 */
const carrierFacts = (d: DespatchDetail): ReadonlyArray<Fact> =>
  d.deliveryMethod !== "carrier"
    ? []
    : [
        ...fact("Bill freight to", d.freightBillTo && !d.blind ? oneLine(d.freightBillTo) : ""),
        ...fact("PRO no.", d.proNumber),
        ...fact("Freight class", d.freightClass),
        ...fact(
          "Declared value",
          d.declaredValue === null || d.blind ? "" : formatMoney(d.declaredValue),
        ),
      ];

/** A <p> shows a run of spaces and line breaks as one space; react-pdf keeps them. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

const pounds = (weight: number | null) => (weight === null ? "" : `${formatNumber(weight)} lb`);

/** The carrier, terms, pallets and weights, with the delivery instructions beside them. */
function ShippingFacts({ despatch: d, fit }: PartProps) {
  const v = bolGaps(fit);
  // A freight company named on a BOL set to our truck takes the goods: it is not ours too. Nor is
  // the supplier's, which the customer need not hear of: the goods are just shipped direct.
  const delivery =
    d.deliveryMethod !== "own_truck"
      ? DELIVERY_METHOD_LABELS[d.deliveryMethod]
      : d.supplierDelivers
        ? "Shipped direct"
        : d.haulier
          ? ""
          : DELIVERY_METHOD_LABELS.own_truck;
  const facts: ReadonlyArray<Fact> = [
    ...fact("Delivery", delivery),
    ...fact("Carrier", d.haulier),
    ["Freight", FREIGHT_TERMS_LABELS[d.freightTerms]],
    ...carrierFacts(d),
    ...fact("Window", deliveryTimeText(d)),
    ["Pallets", formatInteger(palletCount(d))],
    ...fact("Pallet sizes", d.palletGroups.length > 0 ? palletBreakdown(d) : ""),
    ...fact("Gross weight", pounds(d.grossWeight) || (needsWeight(d) ? "____________ lb" : "")),
    ...fact("Net weight", pounds(d.netWeight)),
    ...fact("Volume", d.volume === null ? "" : `${formatNumber(d.volume)} ft³`),
  ];
  // A blind BOL leaves off our order numbers, so there two orders' instructions just follow on.
  const instructions = d.orderInstructions
    .map((o) =>
      d.orderInstructions.length > 1 && !d.blind
        ? `${o.orderNo}: ${oneLine(o.text)}`
        : oneLine(o.text),
    )
    .join(" · ");
  const notes = [
    ["Special instructions: ", instructions],
    ["Delivery instructions: ", oneLine(d.deliveryInstructions)],
    ["Call ahead: ", d.callAhead ? oneLine(d.callAheadNote) || "phone before arriving" : ""],
    ["Note: ", oneLine(d.narrative)],
  ].filter(([, text]) => text);
  return (
    <SideBySide
      gap={16}
      style={{
        marginTop: v(16),
        borderWidth: u(1),
        borderColor: COLORS.foreground30,
        borderRadius: u(2),
        paddingHorizontal: u(12),
        paddingVertical: v(8),
      }}
    >
      <PdfFactList scale={fit.scale} align="left" width="fill" facts={facts} />
      <PdfFactList
        scale={fit.scale}
        align="left"
        width="fill"
        facts={[
          ["Lines", formatInteger(d.lineCount)],
          ["Total quantity", formatNumber(d.totalQuantity)],
        ]}
      />
      <View>
        {notes.map(([label, text], i) => (
          <Text key={label} style={{ marginTop: i === 0 ? 0 : u(4) }}>
            <Text style={MUTED}>{label}</Text>
            {text}
          </Text>
        ))}
      </View>
    </SideBySide>
  );
}

const small = (size: number) => ({ ...MUTED, ...textSize(u(size), LEADING.snug) });

/** Received in good order, an exceptions box, and three signature boxes. */
function ReceiptSection({ fit }: { readonly fit: TableFit }) {
  const v = bolGaps(fit);
  /** Room to write in: down to 70% when tight. */
  const room = gaps(fit.tight, 0.7);
  return (
    <View style={{ marginTop: v(16), paddingTop: v(8) }}>
      <Text style={small(11)}>
        Received the goods above in good order and condition unless noted below.
      </Text>
      <View
        style={{
          marginTop: v(12),
          height: room(48),
          borderWidth: u(1),
          borderColor: FOREGROUND_40,
          borderRadius: u(2),
          paddingHorizontal: u(8),
          paddingVertical: u(4),
        }}
      >
        <Text style={small(11)}>Exceptions (shortages, damage)</Text>
      </View>
      <SideBySide gap={16} style={{ marginTop: v(12) }}>
        {Object.entries({
          "Shipped by": ["Name", "Signature", "Date"],
          Carrier: ["Driver", "Signature", "Trailer no."],
          "Received by": ["Name", "Signature", "Date and time"],
        }).map(([who, lines]) => (
          <Section key={who} heading={who}>
            {lines.map((line, i) => (
              <View
                key={line}
                style={{
                  marginTop: i === 0 ? 0 : v(12),
                  paddingTop: room(16),
                  borderBottomWidth: u(1),
                  borderBottomColor: FOREGROUND_50,
                }}
              >
                <Text style={small(10)}>{line}</Text>
              </View>
            ))}
          </Section>
        ))}
      </SideBySide>
    </View>
  );
}
