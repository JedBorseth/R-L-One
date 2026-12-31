import { Text, View } from "@react-pdf/renderer";
import { combinationText, type PurchaseOrderLine } from "@rl-one/domain";
import type { Fit } from "@/components/pdf/kit/fit";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { measureText, widest } from "@/components/pdf/kit/measure";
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
import { COLORS, FONT, LEADING, px, textSize } from "@/components/pdf/kit/theme";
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
import type { PoPdfInput } from "./po-pdf-data";

/**
 * The purchase order as the supplier gets it, as a PDF drawn by react-pdf with no browser:
 * who it is from and to, where to deliver (our works, the customer's delivery address in full,
 * or as arranged), each line still wanted with its quantity, due date and price, the notes,
 * the files sent with a tooling order, and the line asking the supplier to quote the PO number.
 * Cancelled lines are left off; prices print only when the order carries them (the server
 * blanks them for staff who can't see costs), and a line nobody priced prints "Price to be
 * confirmed", never $0.00, with a note that the total leaves it out. The words are po-wording.ts's.
 *
 * How each order is set (one page at full size, closed up, or shrunk; else full size over
 * several pages) comes from po-pdf-fit.tsx. On one page a board order keeps the docket's
 * quarter-inch top and bottom margins, as its HTML print did; over several pages every order
 * has the letter page's half inch, the table's headings repeat on each page, no line is split,
 * the last lines go over with the totals, notes and closing, and the footer says
 * "Purchase order 90101 · Page 2 of 3". Several orders printed together each start a page.
 *
 * Sizes are Chrome's from the HTML this replaced (`text-[12px]` is 9 pt), written in rem
 * (`r`), so one `fontSize` on the page shrinks the whole order while the margins stay put.
 * Pure: no hooks, no RPC. The fonts must be registered first (components/pdf/kit/fonts.ts).
 */

/** How one order is set. */
export interface PoSetting extends Fit {
  /** Full size over several pages, on the letter page, with "Page n of m" at the foot. */
  readonly paged: boolean;
  /** How many of the last lines go over to a new page with the totals, notes and closing. */
  readonly carry: number;
  /**
   * The last resort, when the closing block is taller than a page by itself (very long notes):
   * it may break anywhere, so nothing runs off the page.
   */
  readonly loose: boolean;
}

export const ONE_PAGE: PoSetting = { scale: 1, tight: false, paged: false, carry: 0, loose: false };

/** Body text at full size (`text-[12px]`), in points: the size of a rem at scale 1. */
export const PO_BASE = px(12);
/** The small print (`text-[11px]`): headings, the detail under an item, the closing line. */
const SMALL = px(11);
/** A docket's top and bottom margin (`DOCKET_PAGE`): a quarter inch. */
const DOCKET_MARGIN_Y = 18;
/** How much of each gap a tightened page keeps. */
const TIGHT = 0.5;
/** The cell padding between columns (`pr-2`). */
const PAD = px(8);

const r = remOf(PO_BASE);

export function PurchaseOrderPdf({
  orders,
  title,
  onLayout,
}: {
  /** Each order, in order, and how it is set. */
  readonly orders: ReadonlyArray<{ readonly input: PoPdfInput; readonly setting: PoSetting }>;
  readonly title: string;
  readonly onLayout?: OnLayout | undefined;
}) {
  return (
    <PdfDocument
      title={title}
      {...(orders.length === 1 && orders[0]
        ? { subject: `To ${orders[0].input.order.supplierName}` }
        : {})}
      onLayout={onLayout}
    >
      {orders.map(({ input, setting }) => (
        <OrderPage key={input.order.poNo} input={input} setting={setting} />
      ))}
    </PdfDocument>
  );
}

/** One column of the lines table. */
interface Column {
  readonly key: "no" | "item" | "due" | "qty" | "msf" | "price" | "value";
  readonly heading: string;
  readonly right: boolean;
  /** Points at full size; 0 for the item, which takes the rest. */
  readonly width: number;
}

/** A line's cells as printed. */
interface Row {
  readonly line: PurchaseOrderLine;
  readonly no: string;
  readonly due: string;
  readonly qty: string;
  readonly msf: string;
  readonly price: string;
  readonly value: string;
}

const HEADING_FONT = {
  family: FONT.sans,
  weight: 600,
  size: SMALL,
  letterSpacing: SMALL * 0.04,
  uppercase: true,
} as const;
const body = (weight: 400 | 500 | 600) =>
  ({ family: FONT.sans, weight, size: PO_BASE, tnum: true }) as const;

/**
 * Every column but the item as wide as its widest cell, as the HTML table sized them (its cells
 * don't wrap); the item takes the rest.
 */
const tableColumns = (
  rows: ReadonlyArray<Row>,
  totals: { readonly msf: string | null; readonly value: string | null },
  show: { readonly msf: boolean; readonly prices: boolean },
): ReadonlyArray<Column> => {
  const fit = (heading: string, cells: ReadonlyArray<string>, bold: ReadonlyArray<string> = []) =>
    Math.ceil(
      Math.max(
        measureText(heading, HEADING_FONT),
        widest(cells, body(400)),
        widest(bold, body(600)),
      ) + 1,
    );
  const no = Math.max(
    measureText("#", HEADING_FONT),
    widest(
      rows.map((x) => x.no),
      { family: FONT.mono, weight: 400, size: PO_BASE },
    ),
  );
  return [
    { key: "no", heading: "#", right: false, width: no + PAD },
    { key: "item", heading: "Item", right: false, width: 0 },
    {
      key: "due",
      heading: "Due",
      right: false,
      width:
        fit(
          "Due",
          rows.map((x) => x.due),
        ) + PAD,
    },
    {
      key: "qty",
      heading: "Quantity",
      right: true,
      width:
        fit(
          "Quantity",
          rows.map((x) => x.qty),
        ) + PAD,
    },
    ...(show.msf
      ? [
          {
            key: "msf" as const,
            heading: "MSF",
            right: true,
            width:
              fit(
                "MSF",
                rows.map((x) => x.msf),
                totals.msf === null ? [] : [totals.msf],
              ) + PAD,
          },
        ]
      : []),
    ...(show.prices
      ? [
          {
            key: "price" as const,
            heading: "Price",
            right: true,
            width:
              fit(
                "Price",
                rows.map((x) => x.price),
              ) + PAD,
          },
          {
            key: "value" as const,
            heading: "Value",
            right: true,
            width: fit(
              "Value",
              rows.map((x) => x.value),
              totals.value === null ? [] : [totals.value],
            ),
          },
        ]
      : []),
  ];
};

function OrderPage({
  input,
  setting,
}: {
  readonly input: PoPdfInput;
  readonly setting: PoSetting;
}) {
  const { order, supplier, addresses, company, files } = input;
  // Gaps and padding, closed up on a tightened page.
  const g: Rem = (points) => r(setting.tight ? points * TIGHT : points);
  const lines = linesToPrint(order);
  const showPrices = order.totalValue !== null;
  const msfs = lines.map(lineMsf);
  const showMsf = msfs.some((m) => m !== null);
  const totalMsf = msfs.reduce<number>((sum, m) => sum + (m ?? 0), 0);
  const from = companyAddress(company);
  const poRef = orderPoRef(order);
  const board = order.type === "board";
  const enclosed = order.type === "tooling" ? filesToSend(files) : [];
  const rows: ReadonlyArray<Row> = lines.map((l, i) => ({
    line: l,
    no: String(l.lineNo),
    due: l.dueOn ? formatDate(l.dueOn) : "—",
    // Outside work before the job is cut: the supplier counts sheets.
    qty: l.inSheets ? `${formatNumber(l.quantity)} ${purchaseUnit(l)}` : quantityText(l),
    msf: msfs[i] == null ? "—" : formatNumber(msfs[i] ?? 0),
    price: linePriceText(l, order.currencyCode),
    value: isUnpriced(l) ? "—" : formatAmount(l.value, order.currencyCode),
  }));
  const totals = {
    msf: showMsf ? `${formatNumber(totalMsf)} MSF` : null,
    value: showPrices ? totalText(order) : null,
  };
  const unpriced = unpricedText(order);
  const columns = tableColumns(rows, totals, { msf: showMsf, prices: showPrices });
  const last = columns.length - 1;
  const cellStyle = (c: Column, i: number) => ({
    ...(c.key === "item" ? { flexGrow: 1, flexShrink: 1, flexBasis: 0 } : { width: r(c.width) }),
    paddingRight: i === last ? 0 : r(PAD),
    textAlign: c.right ? ("right" as const) : ("left" as const),
  });
  const carry = Math.min(setting.carry, rows.length);
  const small = textSize(r(SMALL), LEADING.normal);
  // Over several pages: the letter page's margins, room for the footer under them.
  const marginY = board && !setting.paged ? DOCKET_MARGIN_Y : undefined;

  const lineRow = (row: Row) => (
    <View
      key={row.line.id}
      wrap={false}
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        borderBottomWidth: r(px(1)),
        borderBottomColor: COLORS.foreground20,
      }}
    >
      {columns.map((c, i) => (
        <View key={c.key} style={{ ...cellStyle(c, i), paddingVertical: g(px(6)) }}>
          {c.key === "item" ? (
            <LineItem row={row} order={order} small={small} />
          ) : (
            <Text
              style={{
                ...TNUM,
                ...(c.key === "no" ? { fontFamily: FONT.mono } : {}),
                ...(c.key === "value" ? { fontWeight: 500 } : {}),
              }}
            >
              {row[c.key as Exclude<Column["key"], "item">]}
            </Text>
          )}
        </View>
      ))}
    </View>
  );

  return (
    <PdfPage
      fontSize={PO_BASE * setting.scale}
      lineHeight={setting.tight ? 1.4 : LEADING.normal}
      footer={<PageFooter label={`Purchase order ${poRef}`} />}
      {...(marginY === undefined ? {} : { style: { paddingTop: marginY, paddingBottom: marginY } })}
    >
      <PdfLetterhead
        r={r}
        gap={g}
        title="Purchase order"
        from={
          <View style={{ ...textSize(r(SMALL), LEADING.tight), color: COLORS.muted }}>
            <PdfAddress address={from} />
            {company?.email ? <Text>{company.email}</Text> : null}
          </View>
        }
      >
        <PdfFacts
          r={r}
          size={PO_BASE}
          facts={[
            ["PO no.", <Text style={{ fontFamily: FONT.mono, fontWeight: 500 }}>{poRef}</Text>],
            ["Date", formatDate(order.orderDate)],
            ["Account", order.supplierCode],
            ["Currency", order.currencyCode],
            ...(order.salesOrderNo !== null
              ? [["Our order", String(order.salesOrderNo)] as const]
              : []),
            ...(order.createdByName ? [["Buyer", order.createdByName] as const] : []),
          ]}
        />
      </PdfLetterhead>

      {/* To and Deliver to, side by side (`grid-cols-2 gap-4`). */}
      <View style={{ flexDirection: "row", marginTop: g(px(16)) }}>
        <View style={{ flex: 1, marginRight: r(px(8)) }}>
          <PdfSectionHeading r={r}>To</PdfSectionHeading>
          <PdfAddress address={orderAddress(order, supplier, addresses)} />
          {supplier?.poEmail ? (
            <Text style={{ color: COLORS.muted }}>{supplier.poEmail}</Text>
          ) : null}
        </View>
        <View style={{ flex: 1, marginLeft: r(px(8)) }}>
          <PdfSectionHeading r={r}>Deliver to</PdfSectionHeading>
          {order.customerDeliveryAddress !== null ? (
            <>
              <PdfAddress address={deliveryAddress(order.customerDeliveryAddress)} />
              {order.customerPo ? <Text>Their PO: {order.customerPo}</Text> : null}
            </>
          ) : (
            (() => {
              const text = deliverToText(order);
              return text === null ? <PdfAddress address={from} /> : <Text>{text}</Text>;
            })()
          )}
        </View>
      </View>

      {/* The lines; over several pages the headings repeat on each. */}
      <View style={{ marginTop: g(px(16)) }}>
        <View
          fixed
          style={{
            flexDirection: "row",
            borderBottomWidth: r(px(2)),
            borderBottomColor: COLORS.foreground,
            ...textSize(r(SMALL), LEADING.normal),
            fontWeight: 600,
            letterSpacing: r(SMALL * 0.04),
            textTransform: "uppercase",
          }}
        >
          {columns.map((c, i) => (
            <Text key={c.key} style={{ ...cellStyle(c, i), paddingVertical: g(px(4)) }}>
              {c.heading}
            </Text>
          ))}
        </View>
        {rows.slice(0, rows.length - carry).map(lineRow)}
        {/* The last lines go over with the totals, notes and closing line, which stay together. */}
        <View wrap={setting.loose}>
          {rows.slice(rows.length - carry).map(lineRow)}
          {order.charges.map((charge) => (
            <View
              key={`charge-${charge.id}`}
              wrap={false}
              style={{
                flexDirection: "row",
                borderBottomWidth: r(px(1)),
                borderBottomColor: COLORS.foreground20,
                ...TNUM,
              }}
            >
              <Text
                style={{
                  flexGrow: 1,
                  flexBasis: 0,
                  textAlign: "right",
                  paddingRight: r(PAD),
                  paddingVertical: g(px(6)),
                }}
              >
                {charge.description}
              </Text>
              {columns.slice(4).map((c, i) => (
                <Text key={c.key} style={{ ...cellStyle(c, i + 4), paddingVertical: g(px(6)) }}>
                  {c.key === "value" && charge.value !== null
                    ? formatAmount(charge.value, order.currencyCode)
                    : ""}
                </Text>
              ))}
            </View>
          ))}
          {showMsf || showPrices ? (
            <View
              wrap={false}
              style={{
                flexDirection: "row",
                borderTopWidth: r(px(2)),
                borderTopColor: COLORS.foreground,
                marginTop: r(-px(1)),
                fontWeight: 600,
                ...TNUM,
              }}
            >
              <Text
                style={{
                  flexGrow: 1,
                  flexBasis: 0,
                  textAlign: "right",
                  paddingRight: r(PAD),
                  paddingVertical: g(px(6)),
                }}
              >
                {showPrices ? `Total (${order.currencyCode})` : "Total"}
              </Text>
              {columns.slice(4).map((c, i) => (
                <Text key={c.key} style={{ ...cellStyle(c, i + 4), paddingVertical: g(px(6)) }}>
                  {c.key === "msf" ? totals.msf : c.key === "value" ? totals.value : ""}
                </Text>
              ))}
            </View>
          ) : null}

          {showPrices && unpriced !== null ? (
            <Text style={{ ...small, fontWeight: 600, textAlign: "right", marginTop: g(px(4)) }}>
              {unpriced}
            </Text>
          ) : null}
          {showPrices ? (
            <Text
              style={{ ...small, color: COLORS.muted, textAlign: "right", marginTop: g(px(4)) }}
            >
              {TAX_TEXT}
            </Text>
          ) : null}

          {order.notes ? (
            <View style={{ marginTop: g(px(16)) }}>
              <PdfSectionHeading r={r}>Notes</PdfSectionHeading>
              <Text>{order.notes}</Text>
            </View>
          ) : null}

          {enclosed.length > 0 ? (
            <View style={{ marginTop: g(px(16)) }}>
              <PdfSectionHeading r={r}>Files sent with this order</PdfSectionHeading>
              {enclosed.map((f) => (
                <View key={f.id} wrap={false} style={{ flexDirection: "row", paddingLeft: r(6) }}>
                  <Text style={{ width: r(9) }}>•</Text>
                  <Text style={{ flex: 1 }}>{enclosedFileText(f)}</Text>
                </View>
              ))}
            </View>
          ) : null}

          <Text
            wrap={false}
            style={{
              ...small,
              marginTop: g(px(16)),
              color: COLORS.muted,
              borderTopWidth: r(px(1)),
              borderTopColor: COLORS.foreground30,
              paddingTop: r(px(8)),
            }}
          >
            {closingText(order)}
          </Text>
        </View>
      </View>
    </PdfPage>
  );
}

/** The item cell: what the line buys, the detail under it, and a board line's extras. */
function LineItem({
  row,
  order,
  small,
}: {
  readonly row: Row;
  readonly order: PoPdfInput["order"];
  readonly small: ReturnType<typeof textSize>;
}) {
  const l = row.line;
  const detail = lineDetailText(l);
  const loadTag = lineLoadTagRef(order, l);
  const scores = millScoresText(l);
  return (
    <View>
      <Text style={{ fontWeight: 500 }}>{timesSigns(itemText(l).title)}</Text>
      {detail ? <Text style={{ ...small, color: COLORS.muted }}>{timesSigns(detail)}</Text> : null}
      {loadTag !== null ? (
        <Text style={small}>
          <Text style={{ fontWeight: 600 }}>PO no. for load tag:</Text>{" "}
          <Text style={{ fontFamily: FONT.mono, fontWeight: 600 }}>{loadTag}</Text>
        </Text>
      ) : null}
      {l.boardCombination ? (
        <Text style={small}>
          <Text style={{ fontWeight: 600 }}>Linerboard combination:</Text>{" "}
          {combinationText(l.boardCombination)}
        </Text>
      ) : null}
      {scores !== null ? <Text style={{ ...small, fontWeight: 600 }}>{scores}</Text> : null}
    </View>
  );
}
