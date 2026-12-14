import type { CustomerPrice, CustomerPriceChange } from "@rl-one/domain";
import { type Column, DataTable } from "@/components/data-table";
import { CustomerLink, PartLink } from "@/components/links";
import { StatusBadge } from "@/components/status-badge";
import { dateTime, price, qty, text } from "@/lib/format";
import { EditPricesButton } from "./edit-prices-dialog";

const customerColumn: Column<CustomerPrice> = {
  header: "Customer",
  cell: (p) => <CustomerLink code={p.customerCode} />,
};

const priceColumns: ReadonlyArray<Column<CustomerPrice>> = [
  { header: "Part", cell: (p) => <PartLink partId={p.partId}>{p.partNo}</PartLink> },
  { header: "Customer part", cell: (p) => text(p.customerPartNo) },
  { header: "Description", cell: (p) => text(p.description), className: "max-w-xs truncate" },
  { header: "Currency", cell: (p) => p.currencyCode },
  {
    header: "Bands",
    cell: (p) =>
      p.bands.length
        ? p.bands.map((b) => `from ${qty(b.fromQty)}: ${price(b.priceEach)}`).join(" · ")
        : "—",
    className: "whitespace-normal",
  },
  { header: "Live", cell: (p) => <StatusBadge status={p.live ? "live" : "inactive"} /> },
  {
    header: <span className="sr-only">Actions</span>,
    cell: (p) => <EditPricesButton price={p} />,
    className: "w-0 text-right",
  },
];

const priceColumnsWithCustomer = [customerColumn, ...priceColumns];

/** Customer price lists, each with its Edit prices action. */
export function CustomerPriceTable({
  rows,
  limit,
  showCustomer = true,
}: {
  readonly rows: ReadonlyArray<CustomerPrice>;
  readonly limit: number;
  readonly showCustomer?: boolean;
}) {
  return (
    <DataTable
      rows={rows}
      columns={showCustomer ? priceColumnsWithCustomer : priceColumns}
      rowKey={(p) => p.id}
      limit={limit}
      empty="No customer prices."
    />
  );
}

const historyColumns: ReadonlyArray<Column<CustomerPriceChange>> = [
  { header: "Changed", cell: (c) => dateTime(c.changedAt) },
  { header: "Customer", cell: (c) => <CustomerLink code={c.customerCode} /> },
  { header: "Part", cell: (c) => c.partNo },
  { header: "Customer part", cell: (c) => text(c.customerPartNo) },
  { header: "From qty", cell: (c) => qty(c.fromQty), numeric: true },
  { header: "Old price", cell: (c) => price(c.oldPrice), numeric: true },
  { header: "New price", cell: (c) => price(c.newPrice), numeric: true },
  { header: "Reason", cell: (c) => text(c.reason), className: "max-w-xs whitespace-normal" },
];

const historyColumnsWithoutCustomer = historyColumns.filter((c) => c.header !== "Customer");

/** Band changes, newest first: what each price was, what it became, and why. */
export function CustomerPriceHistoryTable({
  rows,
  limit,
  showCustomer = true,
}: {
  readonly rows: ReadonlyArray<CustomerPriceChange>;
  readonly limit: number;
  readonly showCustomer?: boolean;
}) {
  return (
    <DataTable
      rows={rows}
      columns={showCustomer ? historyColumns : historyColumnsWithoutCustomer}
      rowKey={(c) => c.id}
      limit={limit}
      empty="No price changes."
    />
  );
}
