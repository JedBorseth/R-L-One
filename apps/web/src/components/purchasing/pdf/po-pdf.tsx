import { Text, View } from "@react-pdf/renderer";
import { combinationText, type PurchaseOrderLine } from "@rl-one/domain";
import type { ReactNode } from "react";
import type { Fitting } from "@/components/pdf/kit/fit";
import type { TableFit } from "@/components/pdf/kit/fit-table";
import type { OnLayout } from "@/components/pdf/kit/layout";
import {
  capitalsLook,
  figure,
  type LinesColumn,
  LinesTable,
  linesContent,
  totalRow,
} from "@/components/pdf/kit/lines-table";
import { PdfDocument } from "@/components/pdf/kit/page";
import {
  closingStyle,
  fact,
  MUTED,
  PdfAddress,
  PdfFacts,
  PdfLetterhead,
  PdfSection,
  SheetPage,
  SideBySide,
} from "@/components/pdf/kit/parts";
import { timesSigns } from "@/components/pdf/kit/text";
import { COLORS, FONT, gaps, LEADING, LETTER, px, textSize, u } from "@/components/pdf/kit/theme";
import { millScoresText } from "@/components/purchasing/mill-scores";
import {
  closingText,
  companyAddress,
  deliverToText,
  deliveryAddress,
  enclosedFileText,
  filesToSend,
  formatAmount,
  isUnpriced,
  itemText,
  lineDetailText,
  lineLoadTagRef,
  lineMsf,
  linePriceText,
  linesToPrint,
  orderAddress,
  orderPoRef,
  quantityText,
  TAX_TEXT,
  totalText,
  unpricedText,
} from "@/components/purchasing/po-wording";
import { formatDate, formatNumber } from "@/lib/format";
import { purchaseUnit } from "@/lib/units";
import { type PoPdfInput, poPdfTitle } from "./po-pdf-data";

/** A docket's top and bottom margin (`DOCKET_PAGE`), in points: a quarter inch. */
const DOCKET_MARGIN_Y = 18;
const LOOK = capitalsLook();
const SMALL = textSize(u(11), LEADING.normal);

/**
 * Purchase orders as the supplier gets them, a PDF drawn by react-pdf with no browser, each from a
 * new page, set as its `TableFit` says (po-pdf-file.tsx). Cancelled lines are left off; prices
 * print only when the order carries them (the server blanks them for staff who can't see costs),
 * and a line nobody priced says so, never $0.00. The words are po-wording.ts's. Pure: no hooks, no
 * RPC; the fonts must be registered first.
 */
export function PurchaseOrderPdf({
  pages,
  onLayout,
}: {
  readonly pages: ReadonlyArray<Fitting<PoPdfInput, TableFit>>;
  readonly onLayout: OnLayout;
}) {
  const [first, second] = pages;
  return (
    <PdfDocument
      title={poPdfTitle(pages.map((p) => p.doc))}
      {...(first && !second ? { subject: `To ${first.doc.order.supplierName}` } : {})}
      onLayout={onLayout}
    >
      {pages.map(({ doc, fit }) => (
        <OrderPage key={doc.order.poNo} input={doc} fit={fit} />
      ))}
    </PdfDocument>
  );
}

function OrderPage({ input, fit }: { readonly input: PoPdfInput; readonly fit: TableFit }) {
  const { order, supplier, addresses, company, files } = input;
  const g = gaps(fit.tight);
  const lines = linesToPrint(order);
  const showPrices = order.totalValue !== null;
  const showMsf = lines.some((l) => lineMsf(l) !== null);
  const from = companyAddress(company);
  const poRef = orderPoRef(order);
  const enclosed = order.type === "tooling" ? filesToSend(files) : [];
  const unpriced = unpricedText(order);
  const deliverTo = deliverToText(order);
  const columns = lineColumns(order, lines, { msf: showMsf, prices: showPrices });
  const value = columns.length - 1;
  // Each column as wide as its widest cell; the item takes the rest.
  const widths = linesContent(columns, lines, LOOK).map(({ max }, i) =>
    i === 0 ? max : i === 1 ? 0 : Math.ceil(max + 1),
  );
  // With no prices the last column keeps the gap it has before one.
  if (!showPrices) widths[value] = (widths[value] ?? 0) + px(8);
  widths[1] = LETTER.contentWidth / fit.scale - widths.reduce((sum, w) => sum + w, 0);
  return (
    <SheetPage
      fit={fit}
      leading={fit.tight ? 1.4 : LEADING.normal}
      label={`Purchase order ${poRef}`}
      // On one page a board order keeps the docket's margins, as its HTML print did.
      style={
        order.type === "board" && !fit.paged
          ? { paddingTop: DOCKET_MARGIN_Y, paddingBottom: DOCKET_MARGIN_Y }
          : {}
      }
    >
      <PdfLetterhead
        below={g(12)}
        title="Purchase order"
        from={
          <View style={{ ...textSize(u(11), LEADING.tight), ...MUTED }}>
            <PdfAddress address={from} />
            {company?.email ? <Text>{company.email}</Text> : null}
          </View>
        }
      >
        <PdfFacts
          facts={[
            ["PO no.", poRef, { mono: true }],
            ["Date", formatDate(order.orderDate)],
            ["Account", order.supplierCode],
            ["Currency", order.currencyCode],
            ...fact("Our order", order.salesOrderNo === null ? "" : String(order.salesOrderNo)),
            ...fact("Buyer", order.createdByName),
          ]}
        />
      </PdfLetterhead>
      <SideBySide gap={16} style={{ marginTop: g(16) }}>
        <PdfSection heading="To">
          <PdfAddress address={orderAddress(order, supplier, addresses)} />
          {supplier?.poEmail ? <Text style={MUTED}>{supplier.poEmail}</Text> : null}
        </PdfSection>
        <PdfSection heading="Deliver to">
          {order.customerDeliveryAddress !== null ? (
            <>
              <PdfAddress address={deliveryAddress(order.customerDeliveryAddress)} />
              {order.customerPo ? <Text>Their PO: {order.customerPo}</Text> : null}
            </>
          ) : deliverTo === null ? (
            <PdfAddress address={from} />
          ) : (
            <Text>{deliverTo}</Text>
          )}
        </PdfSection>
      </SideBySide>
      <LinesTable
        columns={columns}
        lines={lines}
        look={LOOK}
        fit={fit}
        widths={widths}
        headPad={g(4)}
        rowPad={g(6)}
        style={{ marginTop: g(16) }}
        sums={[
          ...order.charges.map((charge) => ({
            label: charge.description,
            from: 4,
            cell: (c: number) =>
              c === value && charge.value !== null
                ? { text: formatAmount(charge.value, order.currencyCode) }
                : undefined,
            style: { borderBottomWidth: u(1), borderBottomColor: COLORS.foreground20 },
          })),
          ...(showMsf || showPrices
            ? [
                {
                  ...totalRow(columns, showPrices ? `Total (${order.currencyCode})` : "Total", 4),
                  above: u(-1),
                },
              ]
            : []),
        ]}
      >
        {showPrices && unpriced !== null ? (
          <Text style={{ ...SMALL, fontWeight: 600, textAlign: "right", marginTop: g(4) }}>
            {unpriced}
          </Text>
        ) : null}
        {showPrices ? (
          <Text style={{ ...SMALL, ...MUTED, textAlign: "right", marginTop: g(4) }}>
            {TAX_TEXT}
          </Text>
        ) : null}
        <PdfSection heading="Notes" above={g(16)}>
          {order.notes ? <Text>{order.notes}</Text> : null}
        </PdfSection>
        <PdfSection heading="Files sent with this order" above={g(16)}>
          {enclosed.length > 0
            ? enclosed.map((f) => (
                <View key={f.id} wrap={false} style={{ flexDirection: "row", paddingLeft: u(8) }}>
                  <Text style={{ width: u(12) }}>•</Text>
                  <Text style={{ flex: 1 }}>{enclosedFileText(f)}</Text>
                </View>
              ))
            : null}
        </PdfSection>
        <Text wrap={false} style={closingStyle(11, g(16), u(8))}>
          {closingText(order)}
        </Text>
      </LinesTable>
    </SheetPage>
  );
}

type Order = PoPdfInput["order"];

const lineColumns = (
  order: Order,
  lines: ReadonlyArray<PurchaseOrderLine>,
  show: { readonly msf: boolean; readonly prices: boolean },
): ReadonlyArray<LinesColumn<PurchaseOrderLine>> => {
  const msf = lines.reduce((sum, l) => sum + (lineMsf(l) ?? 0), 0);
  const number = (value: number | null) => (value === null ? "—" : formatNumber(value));
  return [
    { head: "#", cell: (l) => [{ text: String(l.lineNo), mono: true }] },
    { head: "Item", cell: () => [], draw: (l) => <LineItem line={l} order={order} /> },
    { head: "Due", cell: (l) => [figure(l.dueOn ? formatDate(l.dueOn) : "—")] },
    {
      head: "Quantity",
      right: true,
      // Outside work before the job is cut: the supplier counts sheets.
      cell: (l) => [
        figure(l.inSheets ? `${formatNumber(l.quantity)} ${purchaseUnit(l)}` : quantityText(l)),
      ],
    },
    ...(show.msf
      ? [
          {
            head: "MSF",
            right: true,
            cell: (l: PurchaseOrderLine) => [figure(number(lineMsf(l)))],
            total: figure(`${formatNumber(msf)} MSF`, 600),
          },
        ]
      : []),
    ...(show.prices
      ? [
          {
            head: "Price",
            right: true,
            cell: (l: PurchaseOrderLine) => [figure(linePriceText(l, order.currencyCode))],
          },
          {
            head: "Value",
            right: true,
            cell: (l: PurchaseOrderLine) => [
              figure(isUnpriced(l) ? "—" : formatAmount(l.value, order.currencyCode), 500),
            ],
            total: figure(totalText(order), 600),
          },
        ]
      : []),
  ];
};

/** What the line buys, the detail under it, and a board line's extras. */
function LineItem({ line: l, order }: { readonly line: PurchaseOrderLine; readonly order: Order }) {
  const detail = lineDetailText(l);
  const loadTag = lineLoadTagRef(order, l);
  const scores = millScoresText(l);
  const labelled = (label: string, value: ReactNode) => (
    <Text style={SMALL}>
      <Text style={{ fontWeight: 600 }}>{label}</Text> {value}
    </Text>
  );
  return (
    <>
      <Text style={{ fontWeight: 500 }}>{timesSigns(itemText(l).title)}</Text>
      {detail ? <Text style={{ ...SMALL, ...MUTED }}>{timesSigns(detail)}</Text> : null}
      {loadTag !== null
        ? labelled(
            "PO no. for load tag:",
            <Text style={{ fontFamily: FONT.mono, fontWeight: 600 }}>{loadTag}</Text>,
          )
        : null}
      {l.boardCombination
        ? labelled("Linerboard combination:", combinationText(l.boardCombination))
        : null}
      {scores !== null ? <Text style={{ ...SMALL, fontWeight: 600 }}>{scores}</Text> : null}
    </>
  );
}
