import type { PalletOrderLine, PalletOrderProposal } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { StatusBadge } from "@/components/app/page";
import { JobLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { type OrderColumn, ProposedOrder, useOrder } from "@/components/stock/order-proposal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import {
  emptyPalletKeys,
  emptyPalletsToOrderAtom,
  raiseEmptyPalletOrderAtom,
} from "@/rpc/empty-pallets";

/**
 * Pallets to order (docs/empty-pallets.md): stocked pallet sizes whose on hand plus on order
 * does not cover the open jobs packed on them plus their minimum, by supplier. Each proposes a
 * quantity (at least the usual order); the buyer unticks or changes it and raises one PO per
 * supplier at the price on file. Goods in puts the pallets in stock. Self-contained, so a
 * page of things to order can show it as one of its tabs.
 */
export function EmptyPalletsToOrder() {
  return (
    <QueryView atom={emptyPalletsToOrderAtom}>
      {(proposals) =>
        proposals.length === 0 ? (
          <Section title="No pallets to order">
            <p className="text-muted-foreground text-sm">
              Every stocked size has enough on hand and on order for its open jobs and minimum.
            </p>
          </Section>
        ) : (
          <div className="grid gap-6">
            {proposals.map((p) => (
              <SupplierPallets key={p.supplierCode ?? "none"} proposal={p} />
            ))}
          </div>
        )
      }
    </QueryView>
  );
}

/** Why a size is listed: the jobs it is short for, below its minimum, or both, in one badge. */
function Why({ line }: { readonly line: PalletOrderLine }) {
  if (!line.shortForJobs) {
    return line.belowMin ? <StatusBadge tone="warning">Below minimum</StatusBadge> : "—";
  }
  return (
    <StatusBadge tone="critical">
      {line.belowMin ? "Short for jobs, below minimum" : "Short for jobs"}
    </StatusBadge>
  );
}

/** The first job waiting on a size, with its pallets and due date; every one is in the tooltip. */
function Jobs({ jobs }: { readonly jobs: PalletOrderLine["jobs"] }) {
  const [first] = jobs;
  if (!first) return <OneLine />;
  return (
    <span
      data-whole=""
      title={jobs
        .map((j) => `${j.woNo} (${formatInteger(j.pallets)}) due ${formatDate(j.dueOn)}`)
        .join(", ")}
    >
      <JobLink woNo={first.woNo}>{first.woNo}</JobLink> ({formatInteger(first.pallets)}) due{" "}
      {formatDate(first.dueOn)}
      {jobs.length > 1 && <span className="text-muted-foreground"> +{jobs.length - 1}</span>}
    </span>
  );
}

const some = (n: number) => (n > 0 ? formatInteger(n) : "—");

function SupplierPallets({ proposal }: { readonly proposal: PalletOrderProposal }) {
  const { canCall, can } = useAccess();
  const canRaise = canCall("raiseEmptyPalletOrder") && proposal.supplierCode !== null;
  const order = useOrder<PalletOrderLine, string>({
    raise: raiseEmptyPalletOrderAtom,
    keys: emptyPalletKeys,
    supplierCode: proposal.supplierCode ?? "",
    nameOf: (l) => l.description,
    quantityFrom: (_, typed) => {
      const n = Number(typed.replace(/,/g, "").trim());
      return Number.isInteger(n) && n > 0 ? n : Number.NaN;
    },
    words: {
      quantity: "Enter a whole number of pallets above 0",
      price: "Enter the cost of",
      raised: (poNo) => `Pallet PO ${poNo} raised for ${proposal.supplierName}`,
    },
  });
  // Sorted by what was proposed, so a row stays where it is while its boxes are typed in.
  const columns: ReadonlyArray<OrderColumn<PalletOrderLine>> = [
    { ...order.tickColumn, shown: canRaise },
    {
      name: "Size",
      by: (l) => l.description,
      cell: (l) => <OneLine text={l.description} className="max-w-64" />,
      className: "font-medium",
    },
    {
      name: "Why",
      by: (l) => Number(l.belowMin) + 2 * Number(l.shortForJobs),
      cell: (l) => <Why line={l} />,
      className: "whitespace-nowrap",
    },
    {
      name: "Jobs",
      by: (l) => l.jobs[0]?.dueOn,
      cell: (l) => <Jobs jobs={l.jobs} />,
      head: fillColumn,
    },
    { name: "On hand", right: true, by: (l) => l.onHand, cell: (l) => formatInteger(l.onHand) },
    {
      name: "On order",
      right: true,
      from: "md",
      by: (l) => l.onOrder,
      cell: (l) => some(l.onOrder),
    },
    {
      name: "Jobs need",
      right: true,
      from: "lg",
      by: (l) => l.demand,
      cell: (l) => some(l.demand),
    },
    {
      name: "Minimum",
      right: true,
      from: "lg",
      by: (l) => l.minStock,
      cell: (l) => some(l.minStock),
    },
    {
      name: "To order",
      right: true,
      by: (l) => l.quantity,
      cell: (l) =>
        canRaise ? (
          <Input
            aria-label={`Pallets of ${l.description} to order`}
            className="ml-auto h-8 w-24 text-right"
            inputMode="numeric"
            value={order.quantities[l.partId] ?? String(l.quantity)}
            onChange={(e) => order.typeQuantity(l, e.target.value)}
          />
        ) : (
          formatInteger(l.quantity)
        ),
    },
    { ...order.priceColumn("Cost", "w-24"), last: true, shown: can("costs.view") && canRaise },
  ];

  const supplierName = proposal.supplierName ?? "No supplier on file";
  const count = proposal.lines.length;
  return (
    <ProposedOrder
      order={order}
      mayRaise={canRaise}
      back="Back to the proposal"
      save="Raise pallet PO"
      title={supplierName}
      description={
        proposal.supplierCode === null
          ? "These sizes have no supplier. Set it (and its cost) on each size, to order it here."
          : `${count} ${count === 1 ? "size" : "sizes"} to order.`
      }
      above={
        proposal.supplierCode === null && (
          <Button variant="outline" size="sm" className="justify-self-start" asChild>
            <Link to="/stock/empty-pallets">Set suppliers on Empty pallets</Link>
          </Button>
        )
      }
      label={`Pallets to order from ${supplierName}`}
      lines={proposal.lines}
      columns={columns}
    />
  );
}
