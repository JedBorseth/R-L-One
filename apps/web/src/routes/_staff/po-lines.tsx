import { useAtomValue } from "@effect/atom-react";
import { type IsoDate, type PurchaseOrderBookLine, PurchaseOrderType } from "@rl-one/domain";
import { purchaseOrderCategories, purchaseOrderTypes } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, DownloadIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { SupplierFilter } from "@/components/account-filter";
import { EmptyMessage } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { MoreRowsToCome } from "@/components/data-table/growing";
import { DataTableLoadMore } from "@/components/data-table/infinite";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import {
  CustomerLink,
  JobLink,
  OrderLink,
  PartLink,
  PurchaseOrderLink,
  SpecLink,
} from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { SupplierCell } from "@/components/purchasing/cells";
import { AcknowledgedToggle, ExpectedValueInput } from "@/components/purchasing/order-book";
import { OrderBookTabs } from "@/components/purchasing/order-book-tabs";
import { hasNoPrice, NO_PRICE } from "@/components/purchasing/po-meta";
import { LoadingRows } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { type RateFor, useCadRates } from "@/lib/cad-rates";
import { cents, downloadCsv, toCsv } from "@/lib/csv";
import { describeCause } from "@/lib/errors";
import { date, formatMoneyIn, label, money, price, qty, rowsSoFar } from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { boolean, day, literal, searchParams, string } from "@/lib/search-params";
import { perWord, purchaseLineText } from "@/lib/units";
import { purchasingKey } from "@/rpc/purchasing";
import { buyersAtom } from "@/rpc/suppliers";

/** The order book loads a page of lines at a time as it is scrolled, however long it is. */
const orderBookPaging = {
  reactivityKeys: [purchasingKey],
  rowKey: (line: PurchaseOrderBookLine) => line.id,
};

const poLinesSearch = searchParams({
  supplier: string,
  buyer: string,
  type: literal(purchaseOrderTypes),
  /** OrderlineBOX's order range: raw material, out work, bought in, sundries. */
  category: literal(purchaseOrderCategories),
  orderedFrom: day,
  orderedTo: day,
  /** Outstanding only is the default; `all: true` lifts it. */
  all: boolean,
  dueFrom: day,
  dueTo: day,
  job: string,
  /** Only lines the supplier has not acknowledged. */
  unacked: boolean,
  /** Due date is the default order. */
  sort: literal(["ordered"] as const),
});

export const Route = createFileRoute("/_staff/po-lines")({
  validateSearch: poLinesSearch,
  component: PoLinesPage,
});

/**
 * What a buyer works from has no priority or the lowest: the line, its supplier, what it is, when
 * it is due, how many and at what price. Who it is for comes next, and the money received and
 * invoiced is the first to go.
 */
const baseColumns: ReadonlyArray<Column<PurchaseOrderBookLine>> = [
  {
    header: "PO / line",
    cell: (l) => (
      <PurchaseOrderLink poNo={l.poNo}>
        {l.poNo}/{l.lineNo}
      </PurchaseOrderLink>
    ),
    sort: (l) => `${l.poNo}/${l.lineNo}`,
  },
  {
    header: "Supplier",
    cell: (l) => <SupplierCell code={l.supplierCode} name={l.supplierName} />,
    sort: (l) => l.supplierName,
  },
  { header: "Buyer", priority: 3, cell: (l) => l.buyerCode ?? "—", sort: (l) => l.buyerCode },
  { header: "Type", priority: 3, cell: (l) => label(l.poType), sort: (l) => l.poType },
  {
    header: "Part",
    priority: 2,
    cell: (l) => (
      <OneLine text={l.partNo ?? (l.partId === null ? null : String(l.partId))}>
        {l.partId !== null && <PartLink partId={l.partId}>{l.partNo ?? l.partId}</PartLink>}
      </OneLine>
    ),
    sort: (l) => l.partNo,
  },
  {
    header: "Description",
    priority: 0,
    className: fillColumn,
    cell: (l) => <OneLine fill text={purchaseLineText(l)} />,
    sort: purchaseLineText,
  },
  {
    header: "Customer",
    priority: 2,
    cell: (l) => (l.customerCode ? <CustomerLink code={l.customerCode} /> : "—"),
    sort: (l) => l.customerCode,
  },
  {
    header: "Item",
    priority: 2,
    cell: (l) =>
      l.specNo === null ? "—" : <SpecLink specNo={l.specNo} versionNo={l.specVersionNo} />,
    sort: (l) => l.specNo,
  },
  {
    header: "Sales order",
    priority: 2,
    cell: (l) =>
      l.linkedOrderNo === null ? (
        "—"
      ) : (
        <OrderLink orderNo={l.linkedOrderNo}>
          {l.linkedOrderNo}
          {l.linkedOrderLineNo === null ? "" : `/${l.linkedOrderLineNo}`}
        </OrderLink>
      ),
    sort: (l) => l.linkedOrderNo,
  },
  {
    header: "Customer PO",
    priority: 3,
    cell: (l) => <OneLine text={l.customerPo} className="max-w-32" />,
    sort: (l) => l.customerPo,
  },
  { header: "Ordered", priority: 2, cell: (l) => date(l.orderDate), sort: (l) => l.orderDate },
  { header: "Due", cell: (l) => date(l.dueOn), sort: (l) => l.dueOn },
  { header: "Qty", cell: (l) => qty(l.quantity), numeric: true, sort: (l) => l.quantity },
  {
    header: "Received",
    priority: 2,
    cell: (l) => qty(l.receivedQty),
    numeric: true,
    sort: (l) => l.receivedQty,
  },
  {
    header: "Outstanding",
    cell: (l) => qty(l.outstandingQty),
    numeric: true,
    sort: (l) => l.outstandingQty,
  },
  {
    header: "Job",
    priority: 2,
    cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—"),
    sort: (l) => l.worksOrderNo,
  },
];

const statusColumn: Column<PurchaseOrderBookLine> = {
  header: "Status",
  cell: (l) => <StatusBadge kind="purchaseOrderLine" status={l.status} />,
  sort: (l) => l.status,
};

/** What a line's price is for: "/ MSF" (board), "/ ton" (rolls), else its unit ("/ each"). */
const priceBasisText = (l: PurchaseOrderBookLine) =>
  l.priceBasis === "per_msf"
    ? "/ MSF"
    : l.priceBasis === "per_ton"
      ? "/ ton"
      : `/ ${perWord(l.unitCode) || "unit"}`;

/**
 * What `quantity` of a line comes to, written by `show`. On a line with no price that is not
 * known, so "No price" and not $0.00; none received or left to invoice is $0.00 either way.
 */
const worth = <T,>(
  line: PurchaseOrderBookLine,
  value: number | null,
  show: (value: number | null) => T,
  quantity = line.quantity,
) => (hasNoPrice(line) && value === 0 && quantity > 0 ? NO_PRICE : show(value));

const costColumns = (
  canEdit: boolean,
  buying: RateFor,
): ReadonlyArray<Column<PurchaseOrderBookLine>> => [
  {
    // OrderlineBOX's PO lines by supplier (`PCKe007`) list each line's price and unit. The
    // price is before the line's discount; Value beside it is after.
    header: "Price",
    cell: (l) =>
      l.price === null ? (
        "—"
      ) : hasNoPrice(l) ? (
        NO_PRICE
      ) : (
        <span className="whitespace-nowrap">
          {formatMoneyIn(l.price, buying(l), price)}{" "}
          <span className="text-muted-foreground">{priceBasisText(l)}</span>
          {l.discountPct > 0 && (
            <span className="text-muted-foreground"> less {qty(l.discountPct)}%</span>
          )}
        </span>
      ),
    numeric: true,
    sort: (l) => l.price,
  },
  {
    header: "Value",
    priority: 1,
    cell: (l) => worth(l, l.value, (v) => formatMoneyIn(v, buying(l), money)),
    numeric: true,
    sort: (l) => l.value,
  },
  {
    header: "Expected",
    priority: 2,
    cell: (l) => <ExpectedValueInput line={l} canEdit={canEdit} />,
    numeric: true,
  },
  // Received + billed not received = invoiced - credited + left to invoice, price differences apart.
  {
    header: "Received value",
    priority: 1,
    wrapHeading: true,
    hint: "What came, at the line's price",
    cell: (l) =>
      worth(l, l.receivedValue, (v) => formatMoneyIn(v, buying(l), money), l.receivedQty),
    numeric: true,
    sort: (l) => l.receivedValue,
  },
  {
    header: "Invoiced",
    priority: 1,
    wrapHeading: true,
    hint: "What the supplier has billed for the line",
    cell: (l) => formatMoneyIn(l.invoicedValue, buying(l), money),
    numeric: true,
    sort: (l) => l.invoicedValue,
  },
  {
    header: "Credited",
    priority: 1,
    wrapHeading: true,
    hint: "What the supplier's credit notes gave back",
    cell: (l) => (l.creditedValue ? formatMoneyIn(l.creditedValue, buying(l), money) : "—"),
    numeric: true,
    sort: (l) => l.creditedValue,
  },
  {
    header: "Left to invoice",
    priority: 1,
    wrapHeading: true,
    hint: "Received and on no supplier invoice yet",
    cell: (l) =>
      l.unbilledQty > 0
        ? worth(l, l.unbilledValue, (v) => formatMoneyIn(v, buying(l), money))
        : "—",
    numeric: true,
    sort: (l) => l.unbilledValue,
  },
  {
    header: "Billed not received",
    priority: 1,
    wrapHeading: true,
    hint: "Billed and not here: still to come, or sent back and not credited yet",
    cell: (l) =>
      l.billedNotReceivedQty > 0 ? (
        <span className="text-warning-ink font-medium">
          {formatMoneyIn(l.billedNotReceivedValue, buying(l), money)}
        </span>
      ) : (
        "—"
      ),
    numeric: true,
    sort: (l) => l.billedNotReceivedValue,
  },
];

/**
 * The supplier invoices matched to the line (OrderlineBOX `InvNo`, `PCKt008a`), linked for
 * staff who may open them, and "Inv Comp".
 */
const invoiceColumns = (showCosts: boolean): ReadonlyArray<Column<PurchaseOrderBookLine>> => [
  {
    header: "Supplier invoice",
    wrapHeading: true,
    priority: 1,
    sort: (l) => l.invoices[0]?.invoiceNo,
    cell: (l) => (
      <OneLine text={l.invoices.map((invoice) => invoice.invoiceNo).join(", ")}>
        <span className="space-x-1">
          {l.invoices.map((invoice) =>
            showCosts ? (
              <Link
                key={invoice.id}
                to="/supplier-invoices/$id"
                params={{ id: String(invoice.id) }}
                className="hover:underline"
              >
                {invoice.invoiceNo}
              </Link>
            ) : (
              <span key={invoice.id}>{invoice.invoiceNo}</span>
            ),
          )}
        </span>
      </OneLine>
    ),
  },
  {
    header: "Inv comp",
    priority: 3,
    wrapHeading: true,
    cell: (l) => (l.invoiceComplete ? "Yes" : ""),
  },
];

/** The order book's columns: values only for staff who see costs; entries for editors. */
const columnsFor = (
  showCosts: boolean,
  canEdit: boolean,
  buying: RateFor,
): ReadonlyArray<Column<PurchaseOrderBookLine>> => [
  ...baseColumns,
  ...(showCosts ? costColumns(canEdit, buying) : []),
  ...invoiceColumns(showCosts),
  { header: "Ack", cell: (l) => <AcknowledgedToggle line={l} canEdit={canEdit} /> },
  statusColumn,
];

/** The order book as CSV (OrderlineBOX `Export`): values only for staff who see costs. */
const orderBookCsv = (rows: ReadonlyArray<PurchaseOrderBookLine>, showCosts: boolean) =>
  toCsv(
    [
      "PO",
      "Line",
      "Supplier",
      "Supplier name",
      "Buyer",
      "Type",
      "Category",
      "Part",
      "Description",
      "Customer",
      "Item",
      "Sales order",
      "SO line",
      "Customer PO",
      "Job",
      "Ordered",
      "Due",
      "Quantity",
      "Unit",
      "Received",
      "Outstanding",
      ...(showCosts
        ? [
            "Price",
            "Price per",
            "Discount %",
            "Value",
            "Expected value",
            "Received value",
            "Invoiced value",
            "Credited value",
            "Left to invoice",
            "Billed not received",
          ]
        : []),
      "Supplier invoices",
      "Invoiced quantity",
      "Invoice complete",
      "Acknowledged",
      "Status",
    ],
    rows.map((l) => [
      l.poNo,
      l.lineNo,
      l.supplierCode,
      l.supplierName,
      l.buyerCode,
      l.poType,
      l.category,
      l.partNo,
      l.description,
      l.customerCode,
      l.specNo,
      l.linkedOrderNo,
      l.linkedOrderLineNo,
      l.customerPo,
      l.worksOrderNo,
      l.orderDate,
      l.dueOn,
      l.quantity,
      l.unitCode,
      l.receivedQty,
      l.outstandingQty,
      ...(showCosts
        ? [
            hasNoPrice(l) ? NO_PRICE : l.price,
            priceBasisText(l).slice(2),
            l.discountPct,
            worth(l, l.value, cents),
            cents(l.expectedValue),
            worth(l, l.receivedValue, cents, l.receivedQty),
            cents(l.invoicedValue),
            cents(l.creditedValue),
            worth(l, l.unbilledValue, cents, l.unbilledQty),
            cents(l.billedNotReceivedValue),
          ]
        : []),
      l.invoices.map((invoice) => invoice.invoiceNo).join(" "),
      l.invoicedQty,
      l.invoiceComplete ? "Yes" : "No",
      l.acknowledgedAt ? "Yes" : "No",
      l.status,
    ]),
  );

function PoLinesPage() {
  const access = useAccess();
  const showCosts = access.can("costs.view");
  const canEdit = access.can("purchasing.edit");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const buyers = useAtomValue(buyersAtom);
  const buyerOptions = AsyncResult.isSuccess(buyers)
    ? buyers.value.map(
        (b) => [b.code, b.description ? `${b.code} · ${b.description}` : b.code] as const,
      )
    : [];

  return (
    <Page
      tabs={<OrderBookTabs current="book" />}
      title="PO order book"
      description="Every purchase order line: the order book, what is still outstanding and what to chase. Tick Ack when the supplier confirms a line."
    >
      <Section title="Lines">
        <div className="space-y-4">
          <FilterBar>
            <SupplierFilter
              value={search.supplier}
              onChange={(supplier) => setSearch({ supplier })}
            />
            <SelectFilter
              label="Buyer"
              value={search.buyer}
              options={buyerOptions}
              onChange={(buyer) => setSearch({ buyer })}
            />
            <SelectFilter
              label="Type"
              value={search.type}
              options={PurchaseOrderType.literals}
              onChange={(type) => setSearch({ type })}
            />
            <SelectFilter
              label="Category"
              value={search.category}
              options={purchaseOrderCategories}
              onChange={(category) => setSearch({ category })}
            />
            <DateFilter
              label="Ordered from"
              value={search.orderedFrom}
              onChange={(orderedFrom) => setSearch({ orderedFrom })}
            />
            <DateFilter
              label="Ordered to"
              value={search.orderedTo}
              onChange={(orderedTo) => setSearch({ orderedTo })}
            />
            <PeriodFilter
              from={search.orderedFrom}
              to={search.orderedTo}
              onChange={({ from, to }) => setSearch({ orderedFrom: from, orderedTo: to })}
              onClear={() => setSearch({ orderedFrom: undefined, orderedTo: undefined })}
              label="Ordered period"
            />
            <DateFilter
              label="Due from"
              value={search.dueFrom}
              onChange={(dueFrom) => setSearch({ dueFrom })}
            />
            <DateFilter
              label="Due to"
              value={search.dueTo}
              onChange={(dueTo) => setSearch({ dueTo })}
            />
            <PeriodFilter
              from={search.dueFrom}
              to={search.dueTo}
              onChange={({ from, to }) => setSearch({ dueFrom: from, dueTo: to })}
              onClear={() => setSearch({ dueFrom: undefined, dueTo: undefined })}
              label="Due period"
            />
            <SearchFilter
              label="Job no."
              className="grid w-32 gap-1.5"
              value={search.job ?? ""}
              onChange={(v) => setSearch({ job: v.trim() || undefined })}
            />
            <CheckboxFilter
              label="Outstanding only"
              checked={!search.all}
              onChange={(checked) => setSearch({ all: checked ? undefined : true })}
            />
            <CheckboxFilter
              label="Unacknowledged only"
              checked={search.unacked ?? false}
              onChange={(checked) => setSearch({ unacked: checked || undefined })}
            />
            <SelectFilter
              label="Sort by"
              value={search.sort}
              options={[["ordered", "Order date"]]}
              allLabel="Due date"
              onChange={(sort) => setSearch({ sort })}
            />
          </FilterBar>
          <ClientOnly fallback={<LoadingRows />}>
            <OrderBookLines search={search} showCosts={showCosts} canEdit={canEdit} />
          </ClientOnly>
        </div>
      </Section>
    </Page>
  );
}

/**
 * The lines that match, a page at a time as the list is scrolled (queries run in the browser
 * only, so this sits in `ClientOnly`).
 */
function OrderBookLines({
  search,
  showCosts,
  canEdit,
}: {
  readonly search: ReturnType<typeof Route.useSearch>;
  readonly showCosts: boolean;
  readonly canEdit: boolean;
}) {
  const { buying } = useCadRates();
  const job = Number(search.job);
  const payload: PagedPayload<"pagePurchaseOrderLines"> = {
    ...(search.supplier ? { supplierCode: search.supplier } : {}),
    ...(search.buyer ? { buyerCode: search.buyer } : {}),
    ...(search.type ? { type: search.type } : {}),
    ...(search.all ? {} : { outstandingOnly: true }),
    ...(search.category ? { category: search.category } : {}),
    ...(search.orderedFrom ? { orderedFrom: search.orderedFrom as IsoDate } : {}),
    ...(search.orderedTo ? { orderedTo: search.orderedTo as IsoDate } : {}),
    ...(search.dueFrom ? { dueFrom: search.dueFrom as IsoDate } : {}),
    ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
    ...(Number.isInteger(job) && job > 0 ? { worksOrderNo: job } : {}),
    ...(search.unacked ? { unacknowledgedOnly: true } : {}),
    ...(search.sort ? { sortBy: search.sort } : {}),
  };
  const list = useInfiniteList("pagePurchaseOrderLines", payload, orderBookPaging);
  // The file holds every line that matches, not only the ones scrolled to.
  const [exporting, setExporting] = useState(false);
  const [fetched, setFetched] = useState<number | null>(null);
  const exportCsv = async () => {
    setExporting(true);
    try {
      downloadCsv("po-order-book.csv", orderBookCsv(await list.fetchAll(setFetched), showCosts));
    } catch {
      toast.error("Couldn't export the order book. Try again.");
    } finally {
      setExporting(false);
      setFetched(null);
    }
  };

  return AsyncResult.builder(list.result)
    .onInitial(() => <LoadingRows />)
    .onFailure((cause) => (
      <EmptyMessage
        icon={CircleAlertIcon}
        title="Couldn't load the order book"
        description={describeCause(cause)}
      />
    ))
    .onSuccess(({ rows }) => (
      <div className="space-y-3">
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            className="tabular-nums"
            disabled={rows.length === 0 || exporting}
            onClick={() => void exportCsv()}
          >
            {exporting ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
            {fetched === null ? "Download CSV" : `Exporting… ${rowsSoFar(fetched)}`}
          </Button>
        </div>
        {/* The headings sort once every line is loaded; until then "Sort by" asks the server. */}
        <MoreRowsToCome value={list.hasMore}>
          <DataTable
            rows={rows}
            columns={columnsFor(showCosts, canEdit, buying)}
            rowKey={(l) => l.id}
            empty="No purchase order lines match."
          />
        </MoreRowsToCome>
        {rows.length > 0 && <DataTableLoadMore list={list} noun="lines" />}
      </div>
    ))
    .render();
}
