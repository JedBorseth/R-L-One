import type { CustomerPrice, CustomerPriceChange } from "@rl-one/domain";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { cellWithNote } from "@/components/data-table/condensed";
import { CustomerLink, PartLink } from "@/components/links";
import { StatusBadge } from "@/components/status-badge";
import { useAccess } from "@/lib/access";
import { dateTime, priceEach, qty, text } from "@/lib/format";
import { DeliverToPricingButton } from "./deliver-to-pricing-dialog";
import {
  DeliverToPriceButton,
  deliverToLabel,
  EditPricesButton,
  EditPricesDialog,
} from "./edit-prices-dialog";

const customerColumn: Column<CustomerPrice> = {
  header: "Customer",
  cell: (p) => <CustomerLink code={p.customerCode} />,
};

const priceColumns: ReadonlyArray<Column<CustomerPrice>> = [
  {
    header: "Part / customer part",
    cell: (p) => (
      <span className={cellWithNote}>
        <PartLink partId={p.partId}>{p.partNo}</PartLink>
        {p.customerPartNo && (
          <span className="text-muted-foreground text-xs">{p.customerPartNo}</span>
        )}
      </span>
    ),
  },
  {
    header: "Deliver to",
    cell: (p) =>
      p.deliveryAddressId === null ? (
        <span className="text-muted-foreground">Default</span>
      ) : (
        deliverToLabel(p)
      ),
  },
  {
    header: "Description",
    priority: 1,
    cell: (p) => text(p.description),
    className: "max-w-xs truncate",
  },
  { header: "Currency", priority: 3, cell: (p) => p.currencyCode },
  {
    header: "Bands",
    cell: (p) =>
      p.bands.length
        ? p.bands
            .map((b) => `from ${qty(b.fromQty)}: ${priceEach(b.priceEach, p.priceUnitPer)}`)
            .join(" · ")
        : "—",
    className: "whitespace-normal",
  },
  { header: "Live", cell: (p) => <StatusBadge status={p.live ? "live" : "inactive"} /> },
];

const editColumn: Column<CustomerPrice> = {
  header: <span className="sr-only">Actions</span>,
  cell: (p) => (
    <div className="flex justify-end gap-1">
      <EditPricesButton price={p} />
      {p.deliveryAddressId === null ? (
        <DeliverToPriceButton price={p} />
      ) : (
        <DeliverToPricingButton price={p} />
      )}
    </div>
  ),
  className: "w-0 text-right",
};

const columnSets = {
  edit: {
    customer: [customerColumn, ...priceColumns, editColumn],
    own: [...priceColumns, editColumn],
  },
  view: { customer: [customerColumn, ...priceColumns], own: priceColumns },
};

/** Customer price lists, each with its Edit prices action for users who may change prices. */
export function CustomerPriceTable({
  rows,
  showCustomer = true,
}: {
  readonly rows: ReadonlyArray<CustomerPrice>;
  readonly showCustomer?: boolean;
}) {
  const canEdit = useAccess().canCall("setCustomerPriceBands");
  const sets = canEdit ? columnSets.edit : columnSets.view;
  // A click anywhere on a row opens its Edit prices, not only the button at the far end.
  const [editing, setEditing] = useState<CustomerPrice | null>(null);
  return (
    <>
      <DataTable
        rows={rows}
        columns={showCustomer ? sets.customer : sets.own}
        rowKey={(p) => p.id}
        onRowClick={canEdit ? setEditing : undefined}
        empty="No customer prices."
      />
      {canEdit && <EditPricesDialog price={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const historyColumns: ReadonlyArray<Column<CustomerPriceChange>> = [
  { header: "Changed", cell: (c) => dateTime(c.changedAt) },
  { header: "Customer", cell: (c) => <CustomerLink code={c.customerCode} /> },
  {
    header: "Part / customer part",
    cell: (c) => (
      <span className={cellWithNote}>
        <span>{c.partNo}</span>
        {c.customerPartNo && (
          <span className="text-muted-foreground text-xs">{c.customerPartNo}</span>
        )}
      </span>
    ),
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
  },
  { header: "From qty", priority: 1, cell: (c) => qty(c.fromQty), numeric: true },
  { header: "Old price", cell: (c) => priceEach(c.oldPrice, c.priceUnitPer), numeric: true },
  { header: "New price", cell: (c) => priceEach(c.newPrice, c.priceUnitPer), numeric: true },
  { header: "Reason", cell: (c) => text(c.reason), className: "max-w-xs whitespace-normal" },
];

const historyColumnsWithoutCustomer = historyColumns.filter((c) => c.header !== "Customer");

/** Band changes, newest first: what each price was, what it became, and why. */
export function CustomerPriceHistoryTable({
  rows,
  showCustomer = true,
}: {
  readonly rows: ReadonlyArray<CustomerPriceChange>;
  readonly showCustomer?: boolean;
}) {
  return (
    <DataTable
      rows={rows}
      columns={showCustomer ? historyColumns : historyColumnsWithoutCustomer}
      rowKey={(c) => c.id}
      empty="No price changes."
    />
  );
}
