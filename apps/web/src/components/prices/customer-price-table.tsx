import type { CustomerPrice, CustomerPriceChange } from "@rl-one/domain";
import { Fragment, useState } from "react";
import { customerColumn } from "@/components/account-column";
import { NeedsRole } from "@/components/app/needs-role";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink, PartLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { StatusBadge } from "@/components/status-badge";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { yesNo } from "@/lib/csv";
import { dateTime, formatDate, formatMoneyIn, priceEach, qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DeliverToPricingButton } from "./deliver-to-pricing-dialog";
import {
  DeliverToPriceButton,
  deliverToLabel,
  EditPricesButton,
  EditPricesDialog,
} from "./edit-prices-dialog";

/** One price from the first piece on: there is no quantity to say. */
const anyQuantity = (p: CustomerPrice) => p.bands.length === 1 && p.bands[0]?.fromQty === 0;

/** A price per piece in its list's currency, with what a US$ one is in Canadian dollars. */
function EachPrice({
  value,
  list,
}: {
  readonly value: number | null;
  readonly list: { readonly currencyCode: string; readonly priceUnitPer: number };
}) {
  const { selling } = useCadRates();
  return formatMoneyIn(value, selling(list), (v) => `$${priceEach(v, list.priceUnitPer)}`);
}

/** A price stays on one line, but on a phone, where a long one breaks between its words. */
const wholePrice = "tabular whitespace-nowrap max-md:whitespace-normal";

/** What a band charges today and, while an approved increase waits, its new price and date. */
function BandPrice({
  band,
  list,
  from,
}: {
  readonly band: CustomerPrice["bands"][number];
  readonly list: CustomerPrice;
  /** Say the quantity it starts at. */
  readonly from?: boolean;
}) {
  const waiting = band.beforeIncrease;
  return (
    <>
      <span data-whole="" className={wholePrice}>
        {from && `from ${qty(band.fromQty)}: `}
        <EachPrice value={waiting?.priceEach ?? band.priceEach} list={list} />
        {anyQuantity(list) && !list.startedByOrder && " at any quantity"}
      </span>
      {waiting && (
        <>
          {" "}
          <span data-whole="" className={cn(wholePrice, "text-muted-foreground")}>
            (<EachPrice value={band.priceEach} list={list} /> from {formatDate(waiting.until)})
          </span>
        </>
      )}
    </>
  );
}

const bandsColumn: Column<CustomerPrice> = {
  header: "Bands",
  // The column with the most to say, so it gets the room the others leave. A list with more
  // bands than fit goes onto another line between two bands, never inside one.
  cell: (p) =>
    p.startedByOrder && p.bands[0] ? (
      <>
        <BandPrice band={p.bands[0]} list={p} />{" "}
        <span className="text-muted-foreground">
          on the first order; the item's quantity breaks go first
        </span>
      </>
    ) : p.bands.length ? (
      p.bands.map((b, i) => (
        <Fragment key={b.fromQty}>
          <span>
            <BandPrice band={b} list={p} from={!anyQuantity(p)} />
            {i < p.bands.length - 1 && " ·"}
          </span>{" "}
        </Fragment>
      ))
    ) : (
      "—"
    ),
  className: "w-full min-w-60 whitespace-normal max-md:min-w-0",
  csv: (p) =>
    p.bands
      .map((b) => {
        const raised = priceEach(b.priceEach, p.priceUnitPer);
        return b.beforeIncrease
          ? `from ${b.fromQty}: ${priceEach(b.beforeIncrease.priceEach, p.priceUnitPer)} (${raised} from ${formatDate(b.beforeIncrease.until)})`
          : `from ${b.fromQty}: ${raised}`;
      })
      .join(" / "),
};

/** On a phone the customer goes in the item's cell: a column of its own leaves the prices no room. */
function PhoneCustomer({
  of: { customerCode, customerName },
}: {
  readonly of: { readonly customerCode: string; readonly customerName: string };
}) {
  return (
    <span className="text-muted-foreground text-xs">
      <CustomerLink code={customerCode} /> {customerName}
    </span>
  );
}

/** On a phone, what the item is in one cell, its description first, so the prices fit beside it. */
const phoneItemColumn = (showCustomer: boolean): Column<CustomerPrice> => ({
  header: "Item",
  cell: (p) => (
    <div className="grid min-w-0 gap-0.5 whitespace-normal">
      <span className="font-medium">{p.description || p.customerPartNo || p.partNo}</span>
      <span data-whole="" className="text-xs">
        <PartLink partId={p.partId}>{p.partNo}</PartLink>
      </span>
      {p.customerPartNo && p.description && (
        <span className="text-muted-foreground text-xs">{p.customerPartNo}</span>
      )}
      {p.deliveryAddressId !== null && (
        <span className="text-muted-foreground text-xs">To {deliverToLabel(p)}</span>
      )}
      {!p.live && (
        <span>
          <StatusBadge status="inactive" />
        </span>
      )}
      {showCustomer && <PhoneCustomer of={p} />}
    </div>
  ),
  sort: (p) => p.description,
  className: "w-full",
});

const priceColumns: ReadonlyArray<Column<CustomerPrice>> = [
  {
    header: "Part",
    cell: (p) => (
      <span data-whole="">
        <PartLink partId={p.partId}>{p.partNo}</PartLink>
      </span>
    ),
    sort: (p) => p.partNo,
  },
  {
    header: "Customer part",
    priority: 2,
    cell: (p) => <OneLine>{p.customerPartNo}</OneLine>,
    sort: (p) => p.customerPartNo,
  },
  {
    header: "Deliver to",
    cell: (p) =>
      p.deliveryAddressId === null ? (
        <span className="text-muted-foreground">Default</span>
      ) : (
        <OneLine className="max-w-36">{deliverToLabel(p)}</OneLine>
      ),
    // The default list first, then the addresses by number.
    sort: (p) => (p.deliveryAddressId === null ? -1 : p.deliveryAddressNumber),
    csv: (p) => (p.deliveryAddressId === null ? "Default" : deliverToLabel(p)),
  },
  {
    header: "Description",
    priority: 2,
    cell: (p) => <OneLine className="max-w-56">{p.description}</OneLine>,
    sort: (p) => p.description,
  },
  { header: "Currency", priority: 3, cell: (p) => p.currencyCode, sort: (p) => p.currencyCode },
  bandsColumn,
  {
    header: "Live",
    priority: 1,
    cell: (p) => <StatusBadge status={p.live ? "live" : "inactive"} />,
    sort: (p) => (p.live ? "live" : "inactive"),
    csv: (p) => yesNo(p.live),
  },
];

function PriceButtons({ price }: { readonly price: CustomerPrice }) {
  return (
    <>
      <EditPricesButton price={price} />
      {price.deliveryAddressId === null ? (
        <DeliverToPriceButton price={price} />
      ) : (
        <DeliverToPricingButton price={price} />
      )}
    </>
  );
}

const editColumn: Column<CustomerPrice> = {
  header: <span className="sr-only">Actions</span>,
  cell: (p) => (
    <div className="flex justify-end gap-1 max-md:flex-col max-md:items-end">
      <PriceButtons price={p} />
    </div>
  ),
  className: "w-0 text-right",
};

/** On a phone the buttons go under the prices: a column of their own ends off the screen. */
const phoneBandsColumn: Column<CustomerPrice> = {
  ...bandsColumn,
  cell: (p) => (
    <div className="grid gap-1">
      <div>{bandsColumn.cell(p)}</div>
      <div className="flex flex-wrap gap-1">
        <PriceButtons price={p} />
      </div>
    </div>
  ),
};

const phoneColumns = (edit: boolean) => {
  const bands = edit ? phoneBandsColumn : bandsColumn;
  return { customer: [phoneItemColumn(true), bands], own: [phoneItemColumn(false), bands] };
};

const columnSets = {
  edit: {
    customer: [customerColumn, ...priceColumns, editColumn],
    own: [...priceColumns, editColumn],
    phone: phoneColumns(true),
  },
  view: {
    customer: [customerColumn, ...priceColumns],
    own: priceColumns,
    phone: phoneColumns(false),
  },
};

/** Customer price lists, each with its Edit prices action for users who may change prices. */
export function CustomerPriceTable({
  rows,
  showCustomer = true,
  exportAs,
}: {
  readonly rows: ReadonlyArray<CustomerPrice>;
  readonly showCustomer?: boolean;
  /** Export CSV above the table, under this file name (`DataTable`). */
  readonly exportAs?: string | undefined;
}) {
  const canEdit = useAccess().canCall("setCustomerPriceBands");
  const sets = canEdit ? columnSets.edit : columnSets.view;
  const rowsOf = showCustomer ? "customer" : "own";
  const phone = useIsMobile();
  // A click anywhere on a row opens its Edit prices, not only the button at the far end.
  const [editing, setEditing] = useState<CustomerPrice | null>(null);
  return (
    <>
      {!canEdit && <NeedsRole what="Changing customer prices" permission="prices.edit" />}
      <DataTable
        rows={rows}
        exportAs={exportAs}
        columns={phone ? sets.phone[rowsOf] : sets[rowsOf]}
        exportColumns={sets[rowsOf]}
        rowKey={(p) => p.id}
        onRowClick={canEdit ? setEditing : undefined}
        empty="No customer prices."
      />
      {canEdit && <EditPricesDialog price={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const historyColumns: ReadonlyArray<Column<CustomerPriceChange>> = [
  {
    header: "Changed",
    cell: (c) => dateTime(c.changedAt),
    sort: (c) => c.changedAt,
  },
  customerColumn,
  {
    header: "Part",
    cell: (c) => (
      <span data-whole="" className="font-mono">
        {c.partNo}
      </span>
    ),
    sort: (c) => c.partNo,
  },
  {
    header: "Customer part",
    priority: 2,
    cell: (c) => <OneLine>{c.customerPartNo}</OneLine>,
    sort: (c) => c.customerPartNo,
  },
  {
    header: "Deliver to",
    priority: 2,
    cell: (c) =>
      c.deliveryAddressNumber === null ? (
        <span className="text-muted-foreground">Default</span>
      ) : (
        `#${c.deliveryAddressNumber}`
      ),
    sort: (c) => c.deliveryAddressNumber ?? -1,
    csv: (c) => (c.deliveryAddressNumber === null ? "Default" : `#${c.deliveryAddressNumber}`),
  },
  {
    header: "From qty",
    priority: 1,
    cell: (c) => qty(c.fromQty),
    numeric: true,
    sort: (c) => c.fromQty,
  },
  {
    header: "Old price",
    cell: (c) => <EachPrice value={c.oldPrice} list={c} />,
    csv: (c) => priceEach(c.oldPrice, c.priceUnitPer),
    numeric: true,
    sort: (c) => c.oldPrice,
  },
  {
    header: "New price",
    cell: (c) => <EachPrice value={c.newPrice} list={c} />,
    csv: (c) => priceEach(c.newPrice, c.priceUnitPer),
    numeric: true,
    sort: (c) => c.newPrice,
  },
  {
    header: "Reason",
    cell: (c) => c.reason || <OneLine />,
    manyLines: true,
    className: cn(fillColumn, "min-w-32"),
    csv: (c) => c.reason,
  },
];

const historyColumnsWithoutCustomer = historyColumns.filter((c) => c.header !== "Customer");

/** On a phone a change is two cells: what and when, then the prices with their quantity and why. */
const phoneHistoryColumns = (showCustomer: boolean): ReadonlyArray<Column<CustomerPriceChange>> => [
  {
    header: "Changed",
    cell: (c) => (
      <div className="grid min-w-0 gap-0.5 whitespace-normal">
        <span>{dateTime(c.changedAt)}</span>
        <span className="font-mono text-xs">{c.partNo}</span>
        {c.customerPartNo && (
          <span className="text-muted-foreground text-xs">{c.customerPartNo}</span>
        )}
        {c.deliveryAddressNumber !== null && (
          <span className="text-muted-foreground text-xs">To #{c.deliveryAddressNumber}</span>
        )}
        {showCustomer && <PhoneCustomer of={c} />}
      </div>
    ),
    sort: (c) => c.changedAt,
  },
  {
    header: "New price",
    cell: (c) => (
      <div className="grid min-w-0 gap-0.5 whitespace-normal">
        <span className="tabular">
          <EachPrice value={c.newPrice} list={c} />
        </span>
        <span className="tabular text-muted-foreground text-xs">
          from {qty(c.fromQty)}
          {c.oldPrice !== null && (
            <>
              , was <EachPrice value={c.oldPrice} list={c} />
            </>
          )}
        </span>
        <span className="text-xs">{c.reason}</span>
      </div>
    ),
    sort: (c) => c.newPrice,
    className: "w-full",
  },
];

const phoneHistory = { customer: phoneHistoryColumns(true), own: phoneHistoryColumns(false) };

/** Band changes, newest first: what each price was, what it became, and why. */
export function CustomerPriceHistoryTable({
  rows,
  showCustomer = true,
  exportAs,
}: {
  readonly rows: ReadonlyArray<CustomerPriceChange>;
  readonly showCustomer?: boolean;
  /** Export CSV above the table, under this file name (`DataTable`). */
  readonly exportAs?: string | undefined;
}) {
  const phone = useIsMobile();
  const columns = showCustomer ? historyColumns : historyColumnsWithoutCustomer;
  return (
    <DataTable
      rows={rows}
      exportAs={exportAs}
      columns={phone ? phoneHistory[showCustomer ? "customer" : "own"] : columns}
      exportColumns={columns}
      rowKey={(c) => c.id}
      empty="No price changes."
    />
  );
}
