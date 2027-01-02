import type { KitComponentProgress, KitProgress } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { BoxesIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Code, Panel, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { columnIf } from "@/components/data-table/column-if";
import { OrderRef, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { isOutstanding, Meter, WorksOrderStatusBadge } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { KitItem, UnratedMachines } from "./kit-parts";

/**
 * A kit's components, what is on hand for it, and the kits assembled: on the kit's job, on each
 * component's job and on the sales order. `currentWoNo` is the job being viewed, if any.
 */
export function KitProgressPanel({
  kit,
  currentWoNo,
  title,
  onAssemble,
}: {
  readonly kit: KitProgress;
  readonly currentWoNo?: number;
  readonly title?: string;
  /** Offered on the kit job itself while it is outstanding. */
  readonly onAssemble?: () => void;
}) {
  const canOrder = useAccess().canCall("listKitPartProposals");
  const onKitJob = currentWoNo === kit.woNo;
  const done = kit.quantity > 0 ? kit.assembledQty / kit.quantity : 0;
  const short = kit.components.filter((c) => c.shortQty > 0);
  return (
    <Panel
      title={title ?? (onKitJob ? "Kit components" : `Kit job ${kit.woNo}`)}
      description={
        <>
          {formatInteger(kit.assembledQty)} of {formatInteger(kit.quantity)} kits assembled ·{" "}
          {formatInteger(kit.readyQty)} ready to assemble ·{" "}
          {kit.assemblySteps > 0
            ? kit.labourEach === null
              ? "hand assembled"
              : `assembly labour ${formatMoney(kit.labourEach)} a kit`
            : "packed together, no assembly step"}
          {!kit.useComponentStock && " · every component made new, none from stock"}
        </>
      }
      action={
        onKitJob ? (
          onAssemble &&
          isOutstanding(kit.status) && (
            <Button size="sm" onClick={onAssemble}>
              <BoxesIcon />
              Assemble kits
            </Button>
          )
        ) : (
          <Button variant="outline" size="sm" asChild>
            <Link to="/production/$woNo" params={{ woNo: String(kit.woNo) }}>
              Open kit job {kit.woNo}
            </Link>
          </Button>
        )
      }
      contentClassName="space-y-4"
    >
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Code>{kit.partNo}</Code>
        <span className="text-muted-foreground">{kit.description}</span>
        <WorksOrderStatusBadge status={kit.status} />
        {kit.orderNo !== null && (
          <Link
            to="/orders/$orderNo"
            params={{ orderNo: String(kit.orderNo) }}
            className="text-muted-foreground hover:text-foreground text-xs underline-offset-4 hover:underline"
          >
            <OrderRef customerPo={kit.customerPo} orderNo={kit.orderNo} lineNo={kit.lineNo} />
          </Link>
        )}
        {short.length > 0 && (
          <StatusBadge tone="critical">
            {short.length} {short.length === 1 ? "component" : "components"} short
          </StatusBadge>
        )}
      </div>
      <Meter
        value={done}
        tone={done >= 1 ? "success" : "brand"}
        label="Kits assembled"
        className="max-w-sm"
      />
      <UnratedMachines machines={kit.unratedMachines} />
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; this names a table. */}
      <div role="group" aria-label="Kit components">
        <DataTable
          rows={componentLines(kit.components)}
          columns={componentColumns(kit.components, currentWoNo, canOrder)}
          rowKey={(line) => line.key}
        />
      </div>
    </Panel>
  );
}

type ComponentLine = ReturnType<typeof componentLines>[number];

/**
 * A component on a line for each job or purchase order bringing it in, or one for neither. Its
 * `first` line carries its own figures; the others leave them blank.
 */
const componentLines = (components: ReadonlyArray<KitComponentProgress>) =>
  components.flatMap((component) => {
    const supply = [
      ...component.jobs.map((job) => ({ job, purchase: null })),
      ...component.purchases.map((purchase) => ({ job: null, purchase })),
    ];
    return (supply.length === 0 ? [{ job: null, purchase: null }] : supply).map((from, i) => ({
      key: `${component.seq}/${i}`,
      component,
      first: i === 0,
      ...from,
    }));
  });

/** The job or purchase order a line is about, or why there is none. */
function SupplyCell({
  line: { component: c, job, purchase },
  currentWoNo,
  canOrder,
}: {
  readonly line: ComponentLine;
  readonly currentWoNo: number | undefined;
  readonly canOrder: boolean;
}) {
  if (job !== null)
    return job.woNo === currentWoNo ? (
      <Code>{job.woNo}</Code>
    ) : (
      <Link
        to="/production/$woNo"
        params={{ woNo: String(job.woNo) }}
        className="hover:text-brand underline-offset-4 hover:underline"
      >
        <Code>{job.woNo}</Code>
      </Link>
    );
  if (purchase !== null)
    return <PurchaseOrderLink poNo={purchase.poNo}>PO {purchase.poNo}</PurchaseOrderLink>;
  if (!c.boughtIn || c.shortQty <= 0)
    return <span className="text-muted-foreground">From stock</span>;
  return canOrder ? (
    <Link to="/board-to-order" className="hover:text-brand underline underline-offset-4">
      Order it
    </Link>
  ) : (
    <span className="text-muted-foreground">Not ordered yet</span>
  );
}

const componentColumns = (
  components: ReadonlyArray<KitComponentProgress>,
  currentWoNo: number | undefined,
  canOrder: boolean,
): ReadonlyArray<Column<ComponentLine>> => {
  /** A figure of the component's, on its first line only. */
  const figure =
    (cell: (c: KitComponentProgress) => ReactNode) =>
    ({ component, first }: ComponentLine) =>
      first ? cell(component) : null;
  const some = (test: (c: KitComponentProgress) => boolean, column: Column<ComponentLine>) =>
    columnIf(components.some(test), column);
  return [
    {
      header: "Component",
      cell: figure((c) => <KitItem specNo={c.specNo}>{c.partNo}</KitItem>),
    },
    {
      header: "Description",
      cell: figure((c) => <OneLine fill>{c.description}</OneLine>),
      className: fillColumn,
    },
    ...some((c) => c.boughtIn, {
      header: "Supply",
      cell: figure((c) => (c.boughtIn ? "Bought in" : "Made here")),
      priority: 2,
    }),
    {
      header: "Per kit",
      cell: figure((c) => formatNumber(c.qtyPerKit)),
      numeric: true,
      priority: 3,
    },
    { header: "Needed", cell: figure((c) => formatInteger(c.requiredQty)), numeric: true },
    {
      header: "Used",
      cell: figure((c) => formatInteger(c.usedQty)),
      numeric: true,
      priority: 3,
    },
    { header: "On hand", cell: figure((c) => formatInteger(c.onHandQty)), numeric: true },
    {
      header: "To come",
      cell: figure((c) => formatInteger(c.toMakeQty + c.onOrderQty)),
      numeric: true,
    },
    ...some((c) => c.shortQty > 0, {
      header: "Short",
      cell: figure((c) =>
        c.shortQty > 0 ? (
          <span className="text-critical-ink">
            {formatInteger(c.shortQty)} {c.boughtIn ? "to order" : "short"}
          </span>
        ) : (
          "—"
        ),
      ),
      numeric: true,
    }),
    {
      header: "Job or PO",
      cell: (line) => <SupplyCell line={line} currentWoNo={currentWoNo} canOrder={canOrder} />,
    },
    ...some((c) => c.jobs.length > 0, {
      header: "Status",
      cell: ({ job }) => (job === null ? "—" : <WorksOrderStatusBadge status={job.status} />),
    }),
    ...some((c) => c.jobs.length > 0 || c.purchases.length > 0, {
      header: "Done",
      cell: ({ job, purchase }) =>
        job !== null
          ? `${formatInteger(job.bookedToStockQty)}/${formatInteger(job.quantity)}`
          : purchase !== null
            ? `${formatInteger(purchase.receivedQty)}/${formatInteger(purchase.quantity)} in`
            : "—",
      numeric: true,
    }),
    ...some((c) => c.purchases.some((po) => po.dueOn !== null && po.receivedQty < po.quantity), {
      header: "Due",
      cell: ({ purchase: po }) =>
        po !== null && po.dueOn !== null && po.receivedQty < po.quantity
          ? formatDate(po.dueOn)
          : "—",
    }),
  ];
};
