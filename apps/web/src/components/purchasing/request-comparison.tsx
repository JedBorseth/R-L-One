import type { SupplierRequest } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { StatusBadge as Badge, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { OneLine } from "@/components/one-line";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useCadRates } from "@/lib/cad-rates";
import { type ComparedRow, compareRequests } from "@/lib/compare-requests";
import { formatMoneyIn, price as priceText } from "@/lib/format";
import { pricedPerWords } from "@/lib/units";
import { requestItemName, requestQuantity } from "./request-item";

/** The last row: what to do with each supplier's answer. */
type Row = ComparedRow | "actions";

/**
 * Suppliers asked for the same things, side by side: each one's price for each quantity, the
 * cheapest marked in Canadian dollars, and a button to buy from the one picked.
 */
export function RequestComparison({
  requests,
  current,
  canOrder,
  onOrder,
}: {
  readonly requests: ReadonlyArray<SupplierRequest>;
  /** The request the page is about. */
  readonly current: number;
  readonly canOrder: boolean;
  readonly onOrder: (request: SupplierRequest) => void;
}) {
  const { buying } = useCadRates();
  const asked = requests.filter((r) => r.status !== "cancelled");
  if (asked.length < 2) return null;
  const rows = compareRequests(asked, buying);
  const manyItems = new Set(rows.map((r) => requestItemName(r.item))).size > 1;
  const answered = asked.some((r) => r.breaks.some((b) => b.price !== null));
  const columns: ReadonlyArray<Column<Row>> = [
    ...(manyItems
      ? [
          {
            header: "Item",
            cell: (row: Row) =>
              row === "actions" ? "" : <OneLine text={requestItemName(row.item)} />,
          },
        ]
      : []),
    {
      header: "Quantity",
      cell: (row) => (row === "actions" ? "" : requestQuantity(row.item, row)),
    },
    ...asked.map(
      (r): Column<Row> => ({
        header: (
          <span className="inline-flex flex-col items-start gap-1 py-1.5">
            {r.requestNo === current ? (
              <span className="text-foreground font-semibold">{r.supplierName}</span>
            ) : (
              <Link
                to="/purchasing/supplier-requests/$requestNo"
                params={{ requestNo: String(r.requestNo) }}
                className="text-foreground font-semibold underline-offset-4 hover:underline"
              >
                {r.supplierName}
              </Link>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="font-mono">{r.requestNo}</span>
              <StatusBadge status={r.status} />
            </span>
          </span>
        ),
        cell: (row) => {
          if (row === "actions") {
            return r.orders.length > 0 || !canOrder || r.breaks.every((b) => b.price === null) ? (
              <OrdersRaised orders={r.orders} />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Raise PO to ${r.supplierName}`}
                onClick={() => onOrder(r)}
              >
                Raise PO
              </Button>
            );
          }
          const given = row.prices.get(r.requestNo);
          if (!given) return <span className="text-muted-foreground">—</span>;
          return (
            <span className="inline-flex items-center gap-2">
              <span className="tabular">
                {formatMoneyIn(given.price, buying(r), priceText)}{" "}
                <span className="text-muted-foreground">{pricedPerWords(given.priceUnitCode)}</span>
              </span>
              {row.cheapest.includes(r.requestNo) && <Badge tone="success">Lowest</Badge>}
            </span>
          );
        },
      }),
    ),
  ];
  return (
    <Panel
      title="Suppliers side by side"
      description={
        answered
          ? "The lowest price for each quantity is marked, compared in Canadian dollars."
          : "Their prices show here as each reply is entered."
      }
      className="print:hidden"
    >
      <DataTable
        label="Suppliers side by side"
        rows={answered ? [...rows, "actions" as const] : rows}
        columns={columns}
        rowKey={(row) => (row === "actions" ? "actions" : row.key)}
      />
    </Panel>
  );
}

/** The purchase orders raised from a request's prices. */
export function OrdersRaised({ orders }: { readonly orders: ReadonlyArray<number> }) {
  return orders.length === 0 ? null : (
    <span>
      PO{" "}
      {orders.map((poNo, i) => (
        <span key={poNo}>
          {i > 0 && ", "}
          <Link
            to="/purchasing/$poNo"
            params={{ poNo: String(poNo) }}
            className="font-mono font-medium underline-offset-4 hover:underline"
          >
            {poNo}
          </Link>
        </span>
      ))}
    </span>
  );
}
