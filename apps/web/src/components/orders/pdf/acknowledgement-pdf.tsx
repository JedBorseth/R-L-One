import { Text, View } from "@react-pdf/renderer";
import type { CompanySettings, OrderAcknowledgement } from "@rl-one/domain";
import {
  CANCELLED_TEXT,
  changeTexts,
  chargeNote,
  chargeRows,
  closingText,
  enclosedText,
  isCancelled,
  lineDetails,
  linePrice,
  NO_PO_TEXT,
  notInTotal,
  palletRows,
  palletsUnder,
  revisedText,
  shipDateText,
  termsText,
} from "@/components/orders/acknowledgement-wording";
import { documentStart, type Fitting } from "@/components/pdf/kit/fit";
import type { TableFit } from "@/components/pdf/kit/fit-table";
import { itemText } from "@/components/pdf/kit/item-text";
import type { OnLayout } from "@/components/pdf/kit/layout";
import {
  capitalsLook,
  figure,
  type LinesColumn,
  LinesTable,
  under,
} from "@/components/pdf/kit/lines-table";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  boxed,
  ClosingColumns,
  closingStyle,
  type Fact,
  fact,
  MUTED,
  PdfAddress,
  PdfBanner,
  PdfFactList,
  PdfLetterhead,
  PdfSection,
  SheetPage,
  SideBySide,
  TotalRow,
} from "@/components/pdf/kit/parts";
import { timesSigns } from "@/components/pdf/kit/text";
import { LEADING, px, textSize, u } from "@/components/pdf/kit/theme";
import { WRAP_ANYWHERE } from "@/components/pdf/kit/wrap";
import { amount, date, qty } from "@/lib/format";
import { acknowledgementsTitle } from "./make-acknowledgement-pdf";

/** `text-brand`, which asks for the PO. */
const BRAND = "#d67523";

/**
 * Order acknowledgements as the customer gets them, a PDF drawn by react-pdf with no browser, each
 * from a new page, set as its `TableFit` says (acknowledgement-pdf-file.tsx). Staff without
 * `prices.view` get them with the prices and total blank (the server leaves them out). Pure: no
 * hooks, no RPC; the fonts must be registered first, Inter's italic too (kit/fonts-italic.ts).
 */
export function AcknowledgementPdf({
  pages,
  company,
  onLayout,
}: {
  readonly pages: ReadonlyArray<Fitting<OrderAcknowledgement, TableFit>>;
  readonly company: CompanySettings | null;
  readonly onLayout: OnLayout;
}) {
  return (
    <PdfDocument
      title={acknowledgementsTitle(pages.map((p) => p.doc))}
      subject="Order acknowledgement"
      onLayout={onLayout}
    >
      {pages.map(({ doc, fit }, i) => (
        <AcknowledgementPage key={doc.orderNo} ack={doc} company={company} fit={fit} index={i} />
      ))}
    </PdfDocument>
  );
}

// The gap before a figure's unit was a margin, wider than the space drawn there.
const LOOK = { ...capitalsLook(), anywhere: true, noteGap: px(4) };

/** One acknowledgement, from a new page. `index` is its place in a batch. */
function AcknowledgementPage({
  ack,
  company,
  fit,
  index,
}: {
  readonly ack: OrderAcknowledgement;
  readonly company: CompanySettings | null;
  readonly fit: TableFit;
  readonly index: number;
}) {
  /** A gap (CSS px), half of it when the page is closed up. */
  const t = (usual: number) => u(fit.tight ? usual / 2 : usual);
  const gap = t(20);
  const cancelled = isCancelled(ack);
  const revised = cancelled ? null : revisedText(ack);
  const pallets = palletRows(ack);
  const leftOut = notInTotal(
    chargeRows(ack).some((c) => c.recurring),
    pallets.length > 0,
  );
  const facts: ReadonlyArray<Fact> = [
    ack.customerPo
      ? ["Your PO", ack.customerPo, { weight: 600 }]
      : ["Your PO", NO_PO_TEXT, { italic: true, color: BRAND }],
    ["Our order", String(ack.orderNo), { mono: true }],
    ["Order date", date(ack.orderDate)],
    ["Account", ack.customerCode],
    ...fact("Ordered by", ack.orderedBy),
    ...fact(ack.quoteNos.length === 1 ? "Our quote" : "Our quotes", ack.quoteNos.join(", ")),
  ];
  const notes = (
    <>
      <PdfSection heading="Special instructions">
        {ack.specialInstructions ? <Text {...WRAP_ANYWHERE}>{ack.specialInstructions}</Text> : null}
      </PdfSection>
      <PdfSection heading="Enclosed" above={ack.specialInstructions ? t(8) : 0}>
        {ack.documents.length > 0
          ? ack.documents.map((d) => (
              <Text key={`${d.reference}-${d.lineNos.join(",")}`}>{enclosedText(d)}</Text>
            ))
          : null}
      </PdfSection>
    </>
  );
  return (
    <SheetPage fit={fit} label={`Order acknowledgement ${ack.orderNo}`}>
      <View {...documentStart(index)}>
        <PdfLetterhead
          title={revised === null ? "Order acknowledgement" : "Revised order acknowledgement"}
          company={company}
        >
          <PdfFactList width="capped" facts={facts} />
        </PdfLetterhead>
      </View>
      {cancelled ? <PdfBanner above={gap}>{CANCELLED_TEXT}</PdfBanner> : null}
      {revised !== null ? (
        <View style={{ ...boxed(1.5), marginTop: gap }}>
          <Text style={{ fontWeight: 600 }}>
            {revised}: this replaces the acknowledgement we sent you before.
          </Text>
          {changeTexts(ack).map((change) => (
            <Text key={change} {...WRAP_ANYWHERE}>
              {change}
            </Text>
          ))}
        </View>
      ) : null}
      <SideBySide gap={24} style={{ marginTop: gap }}>
        <PdfSection heading="Bill to">
          <PdfAddress anywhere address={ack.invoiceAddress} />
        </PdfSection>
        <PdfSection heading="Ship to">
          <PdfAddress anywhere address={ack.deliveryAddress ?? ack.invoiceAddress} />
        </PdfSection>
        <>
          <PdfSection heading="Ship date">
            <Text style={{ fontWeight: 600 }}>{shipDateText(ack)}</Text>
          </PdfSection>
          <PdfSection heading="Terms" above={t(12)}>
            <Text>{termsText(ack)}</Text>
          </PdfSection>
        </>
      </SideBySide>
      <LinesTable
        columns={COLUMNS}
        lines={tableRows(ack, pallets)}
        look={LOOK}
        fit={fit}
        headPad={u(4)}
        rowPad={t(6)}
        style={{ marginTop: gap }}
        underLast={(row) => row.underLine === true}
      >
        {ack.lines.length === 0 ? (
          <Text style={{ ...MUTED, paddingVertical: u(12) }}>No lines on this order.</Text>
        ) : null}
        <ClosingColumns above={gap} scale={fit.scale} notes={notes}>
          <TotalRow total above={0} label={`Total ${ack.currencyCode}`} value={amount(ack.total)} />
          {cancelled ? null : <TotalRow label="Taxes" value="extra as applicable" />}
          {leftOut ? (
            <Text style={{ marginTop: u(4), ...MUTED, ...textSize(u(10), LEADING.normal) }}>
              {leftOut}
            </Text>
          ) : null}
        </ClosingColumns>
        <View style={closingStyle(11, gap, t(8))}>
          <Text>{closingText(ack)}</Text>
          <Text style={{ marginTop: u(2), ...textSize(u(10), LEADING.normal) }}>
            RL Packaging · Order acknowledgement {ack.orderNo}
          </Text>
        </View>
      </LinesTable>
    </SheetPage>
  );
}

/** A row as the table prints it: an order line, its pallets or a charge. */
interface Row {
  /** The order's line number, which the closing words go by; "" on a charge or pallets. */
  readonly no?: string;
  readonly title: string;
  readonly notes: ReadonlyArray<string>;
  readonly qty: string;
  readonly price: string;
  readonly priceUnit?: string;
  readonly amount: string;
  readonly amountNote?: string;
  /** A line's pallets: never on another page than the line, which is the row before. */
  readonly underLine?: boolean;
}

const tableRows = (
  ack: OrderAcknowledgement,
  pallets: ReturnType<typeof palletRows>,
): ReadonlyArray<Row> => [
  ...ack.lines.flatMap((l): ReadonlyArray<Row> => {
    const p = linePrice(ack, l);
    return [
      {
        no: String(l.lineNo),
        title: itemText(l.description || "—"),
        notes: lineDetails(ack, l).map(timesSigns),
        qty: qty(l.quantity),
        price: p.price,
        priceUnit: p.unit,
        amount: p.amount,
      },
      ...palletsUnder(pallets, l).map((row) => ({
        title: row.title,
        notes: [row.note],
        qty: row.pallets === null ? "—" : qty(row.pallets),
        price: amount(row.price),
        priceUnit: "a pallet",
        amount: row.total === null ? "—" : amount(row.total),
        underLine: true,
      })),
    ];
  }),
  ...chargeRows(ack).map((c) => ({
    title: c.description,
    notes: [chargeNote(c)],
    qty: "1",
    price: amount(c.value),
    amount: amount(c.value),
    amountNote: c.recurring ? "each shipment" : "",
  })),
];

const COLUMNS: ReadonlyArray<LinesColumn<Row>> = [
  { head: "#", nowrap: 1, cell: (row) => [{ ...figure(row.no ?? ""), muted: true }] },
  {
    head: "Description",
    cell: (row) => [{ text: row.title, weight: 500 }, ...row.notes.map((note) => under(note))],
  },
  { head: "Qty", right: true, nowrap: 1, cell: (row) => [figure(row.qty)] },
  {
    head: "Unit price",
    right: true,
    nowrap: 1,
    cell: (row) => [{ ...figure(row.price), note: row.priceUnit }],
  },
  {
    head: "Amount",
    right: true,
    nowrap: 1,
    cell: (row) => [{ ...figure(row.amount, 500), note: row.amountNote }],
  },
];
