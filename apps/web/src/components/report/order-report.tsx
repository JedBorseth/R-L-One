import type { IsoDate, OutstandingOrderLine, PurchaseOrderBookLine } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { OrderLink, PartLink, PurchaseOrderLink, SpecLink, SupplierLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine } from "@/components/one-line";
import { hasNoPrice, homeValue, NO_PRICE, outstandingValue } from "@/components/purchasing/po-meta";
import { date, label } from "@/lib/format";
import { countWord, perWord } from "@/lib/units";
import type { ReportColumn } from "./report";
import {
  amount,
  customerColumn,
  dateColumn,
  money,
  partColumn,
  quantity,
  unitPrice,
  worksOrderColumn,
} from "./report-columns";
import { type DateRange, DateRangeFilter, rangeText } from "./report-filters";

/** An account code typed into a filter, upper-cased; undefined unless it can be one. */
export const codeOf = (value: string | undefined) => {
  const code = value?.trim().toUpperCase();
  return code && /^[A-Z0-9]{1,10}$/.test(code) ? code : undefined;
};

type Outstanding = OutstandingOrderLine;

interface OutstandingSearch {
  readonly dueFrom?: string | undefined;
  readonly dueTo?: string | undefined;
  readonly customerFrom?: string | undefined;
  readonly customerTo?: string | undefined;
}

export const outstandingFilters = (search: OutstandingSearch) => {
  const { dueFrom, dueTo } = search;
  const customerFrom = codeOf(search.customerFrom);
  const customerTo = codeOf(search.customerTo);
  return {
    input: {
      ...(dueFrom ? { dueFrom: dueFrom as IsoDate } : {}),
      ...(dueTo ? { dueTo: dueTo as IsoDate } : {}),
      ...(customerFrom ? { customerFrom } : {}),
      ...(customerTo ? { customerTo } : {}),
    },
    due: ["Due", rangeText({ from: dueFrom, to: dueTo })],
    customers: [
      "Customers",
      customerFrom || customerTo ? `${customerFrom ?? "first"} to ${customerTo ?? "last"}` : "All",
    ],
  } as const;
};

export function DueFilter({
  search,
  setSearch,
}: {
  readonly search: OutstandingSearch;
  readonly setSearch: (patch: OutstandingSearch) => void;
}) {
  return (
    <DateRangeFilter
      label="Due"
      range={{ from: search.dueFrom, to: search.dueTo }}
      onChange={(next: DateRange) =>
        setSearch({
          ...("from" in next ? { dueFrom: next.from } : {}),
          ...("to" in next ? { dueTo: next.to } : {}),
        })
      }
      clearable
    />
  );
}

/** "10 CORR done · 20 DIE 03/20/33", the job's routing on one line. */
export const routingText = (line: Outstanding) =>
  line.routing
    .map((step) =>
      [
        step.seq,
        step.machineCode,
        step.operationCode,
        step.complete ? "done" : step.plannedOn ? date(step.plannedOn) : null,
      ]
        .filter((part) => part !== null && part !== "")
        .join(" "),
    )
    .join(" · ");

export const outstandingColumns = {
  due: dateColumn("Due", (l) => l.dueOn),
  ordered: { ...dateColumn("Ordered", (l) => l.orderDate), priority: 2 },
  order: {
    header: "Order",
    value: (l) => `${l.orderNo}/${l.lineNo}`,
    cell: (l) => (
      <OrderLink orderNo={l.orderNo}>
        {l.orderNo}/{l.lineNo}
      </OrderLink>
    ),
  },
  customer: customerColumn,
  customerName: {
    header: "Customer name",
    value: (l) => l.customerName,
    className: "max-w-48 truncate",
  },
  customerPo: { header: "Customer PO", priority: 2, value: (l) => l.customerPo },
  part: { ...partColumn, header: "Item" },
  description: {
    header: "Description",
    priority: 1,
    value: (l) => l.description,
    className: "max-w-56 truncate",
  },
  quantity: {
    header: "Ordered qty",
    priority: 1,
    value: (l) => l.quantity,
    ...quantity,
  },
  despatched: {
    header: "Shipped",
    priority: 2,
    value: (l) => l.despatchedQty,
    ...quantity,
  },
  outstanding: {
    header: "Outstanding",
    value: (l) => l.outstandingQty,
    ...quantity,
    total: "sum",
  },
  freeStock: {
    header: "Free stock",
    priority: 1,
    value: (l) => l.freeStock,
    ...quantity,
  },
  value: {
    header: "Value (C$)",
    priority: 2,
    value: (l) => l.outstandingValue,
    ...money,
  },
  job: { ...worksOrderColumn, priority: 1 },
  routing: {
    header: "Routing",
    priority: 2,
    value: routingText,
    className: fillColumn,
    cell: (l) => (
      <OneLine fill className="min-w-48">
        {routingText(l)}
      </OneLine>
    ),
  },
} satisfies Record<string, ReportColumn<Outstanding>>;

export const outstandingKey = (l: Outstanding) => String(l.lineId);

type PoLine = PurchaseOrderBookLine;

/** A total of the lines' `value` in Canadian dollars; lines with no rate to convert at are left out. */
const homeTotal = (value: (l: PoLine) => number | null) => (lines: ReadonlyArray<PoLine>) =>
  lines.reduce((sum, l) => {
    const home = homeValue(l);
    return sum + (home && l.value ? ((value(l) ?? 0) * home) / l.value : 0);
  }, 0);

/** Said by the reports that total `poColumns`' money; `purchaseOrderNotes` says what is left out. */
export const PO_TOTALS_NOTE = "Totals are in C$ at each PO's exchange rate.";

export const poColumns = {
  po: {
    header: "PO",
    value: (l) => `${l.poNo}/${l.lineNo}`,
    cell: (l) => (
      <PurchaseOrderLink poNo={l.poNo}>
        {l.poNo}/{l.lineNo}
      </PurchaseOrderLink>
    ),
  },
  ordered: { ...dateColumn("Ordered", (l) => l.orderDate), priority: 2 },
  due: dateColumn("Due", (l) => l.dueOn),
  supplier: {
    header: "Supplier",
    value: (l) => l.supplierCode,
    cell: (l) => <SupplierLink code={l.supplierCode} />,
  },
  supplierName: {
    header: "Supplier name",
    priority: 1,
    value: (l) => l.supplierName,
    className: "max-w-48 truncate",
  },
  category: { header: "Category", priority: 3, value: (l) => label(l.category) },
  part: {
    header: "Part",
    value: (l) => l.partNo,
    cell: (l) => (l.partId ? <PartLink partId={l.partId}>{l.partNo ?? l.partId}</PartLink> : "—"),
  },
  description: {
    header: "Description",
    priority: 1,
    value: (l) => l.description,
    className: "max-w-56 truncate",
  },
  quantity: {
    header: "Qty",
    priority: 2,
    value: (l) => l.quantity,
    ...quantity,
  },
  received: {
    header: "Received",
    priority: 2,
    value: (l) => l.receivedQty,
    ...quantity,
  },
  outstanding: {
    header: "Outstanding",
    value: (l) => l.outstandingQty,
    ...quantity,
  },
  unit: { header: "Unit", priority: 3, value: (l) => countWord(l.unitCode) },
  price: {
    header: "Price",
    priority: 2,
    value: (l) => (hasNoPrice(l) ? NO_PRICE : l.price),
    ...unitPrice,
  },
  pricePer: {
    header: "Per",
    priority: 2,
    value: (l) =>
      l.priceBasis === "per_msf" ? "MSF" : l.priceBasis === "per_ton" ? "ton" : perWord(l.unitCode),
  },
  discount: {
    header: "Disc %",
    priority: 3,
    value: (l) => (l.discountPct > 0 ? l.discountPct : null),
    ...quantity,
  },
  value: {
    header: "Value",
    priority: 2,
    value: (l) => (hasNoPrice(l) ? NO_PRICE : l.value),
    cell: (l) => (hasNoPrice(l) ? NO_PRICE : moneyIn(l.value, l)),
    ...amount,
    total: homeTotal((l) => l.value),
  },
  outstandingValue: {
    header: "Outstanding value",
    priority: 2,
    value: (l) => {
      if (hasNoPrice(l)) return NO_PRICE;
      const value = outstandingValue(l);
      return value === null ? null : Math.round(value * 100) / 100;
    },
    cell: (l) => (hasNoPrice(l) ? NO_PRICE : moneyIn(outstandingValue(l), l)),
    ...amount,
    total: homeTotal(outstandingValue),
  },
  receivedValue: {
    header: "Received value",
    priority: 3,
    value: (l) => l.receivedValue,
    cell: (l) => moneyIn(l.receivedValue, l),
    ...amount,
    total: homeTotal((l) => l.receivedValue),
  },
  currency: { header: "Currency", priority: 3, value: (l) => l.currencyCode },
  job: { ...worksOrderColumn, priority: 2 },
  customer: { ...customerColumn, priority: 2 },
  spec: {
    header: "Item",
    priority: 2,
    value: (l) => (l.specNo === null ? null : itemNumber(l.specNo, l.specVersionNo)),
    cell: (l) =>
      l.specNo === null ? "—" : <SpecLink specNo={l.specNo} versionNo={l.specVersionNo} />,
  },
  status: { header: "Status", priority: 1, value: (l) => label(l.status) },
} satisfies Record<string, ReportColumn<PoLine>>;

export const poKey = (l: PoLine) => String(l.id);
