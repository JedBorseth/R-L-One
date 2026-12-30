import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { KitComponentProgress, KitProgress } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, BoxesIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Code, Panel, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { useAppForm } from "@/components/form";
import { OrderRef, PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { PalletQuantities, usePalletSplit } from "@/components/production/pallet-quantities";
import {
  describeFailure,
  isOutstanding,
  Meter,
  WorksOrderStatusBadge,
} from "@/components/production/status";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { assembleKitsAtom, kitsKey } from "@/rpc/kits";
import { operatorsAtom, productionKey } from "@/rpc/production";

/**
 * A kit's progress: its components (each made on its own job, bought in, or taken from
 * stock), what is on hand for it, and the kits assembled. Shown on the kit job, on each component job, and
 * on the sales order. `currentWoNo` is the job being viewed, if any.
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
      <ComponentsTable components={kit.components} currentWoNo={currentWoNo} />
    </Panel>
  );
}

/** A component, and one of the jobs or purchase orders bringing it in. */
interface ComponentLine {
  readonly key: string;
  readonly component: KitComponentProgress;
  /** The component's first line, which carries its own figures; the others leave them blank. */
  readonly first: boolean;
  readonly job: KitComponentProgress["jobs"][number] | null;
  readonly purchase: KitComponentProgress["purchases"][number] | null;
}

/** One line a job or purchase order; one line for a component with neither. */
const componentLines = (
  components: ReadonlyArray<KitComponentProgress>,
): ReadonlyArray<ComponentLine> =>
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
  const some = (
    test: (c: KitComponentProgress) => boolean,
    column: Column<ComponentLine>,
  ): ReadonlyArray<Column<ComponentLine>> => (components.some(test) ? [column] : []);
  return [
    {
      header: "Component",
      cell: figure((c) =>
        c.specNo !== null ? (
          <Link
            to="/specs/$specNo"
            params={{ specNo: String(c.specNo) }}
            search={{}}
            className="hover:text-brand underline-offset-4 hover:underline"
          >
            <Code>{c.partNo}</Code>
          </Link>
        ) : (
          <Code>{c.partNo}</Code>
        ),
      ),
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

function ComponentsTable({
  components,
  currentWoNo,
}: {
  readonly components: ReadonlyArray<KitComponentProgress>;
  readonly currentWoNo: number | undefined;
}) {
  const canOrder = useAccess().canCall("listKitPartProposals");
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; this names a table.
    <div role="group" aria-label="Kit components">
      <DataTable
        rows={componentLines(components)}
        columns={componentColumns(components, currentWoNo, canOrder)}
        rowKey={(line) => line.key}
      />
    </div>
  );
}

const AssembleForm = Schema.Struct({
  quantity: Schema.Number.annotate({ message: "Enter the kits assembled" }).check(
    Schema.isGreaterThan(0, { message: "Enter a quantity above 0" }),
  ),
  crewLeadCode: Schema.String.check(Schema.isMinLength(1, { message: "Choose the crew lead" })),
  crewSize: Schema.Number.annotate({ message: "Enter the people on the crew" }).check(
    Schema.isInt({ message: "Whole people only" }),
    Schema.isBetween({ minimum: 1, maximum: 100 }, { message: "Between 1 and 100 people" }),
  ),
  notes: Schema.String,
});

interface AssembleValues {
  quantity: number | undefined;
  crewLeadCode: string;
  crewSize: number | undefined;
  notes: string;
}

/**
 * "Assemble kits": the crew's kits done. Issues the components held for the kit, books the
 * assembly steps as a crew under its lead (no hours per operator) and puts the kits into stock.
 */
export function AssembleKitsDialog({
  kit,
  open,
  onOpenChange,
}: {
  readonly kit: KitProgress;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        {open && <AssembleFields kit={kit} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AssembleFields({
  kit,
  onDone,
}: {
  readonly kit: KitProgress;
  readonly onDone: () => void;
}) {
  const assemble = useAtomSet(assembleKitsAtom, { mode: "promiseExit" });
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit or a retry after a timeout assembles once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const defaultValues: AssembleValues = {
    quantity: kit.readyQty > 0 ? kit.readyQty : undefined,
    crewLeadCode: "",
    crewSize: undefined,
    notes: "",
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(AssembleForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const quantity = value.quantity ?? 0;
      if (!split.valid) {
        setServerError(split.problem ?? "Enter what is on each pallet.");
        return;
      }
      const pallets = split.quantities.map((q) => ({
        quantity: q,
        ...(kit.palletTypeCode ? { palletTypeCode: kit.palletTypeCode } : {}),
      }));
      const exit = await assemble({
        payload: {
          woNo: kit.woNo,
          quantity,
          crewLeadCode: value.crewLeadCode,
          crewSize: value.crewSize ?? 1,
          pallets,
          idempotencyKey,
          ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
        },
        reactivityKeys: [productionKey, kitsKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Assembled ${formatInteger(quantity)} kits`, {
          description: `Job ${kit.woNo} · ${pallets.length} ${pallets.length === 1 ? "pallet" : "pallets"} into stock for the order`,
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });
  // Full pallets of the spec's pallet quantity and a part pallet for the rest, until someone
  // types their own (gap 5.6): 1,000 at 300 a pallet is 300, 300, 300 and 100.
  const quantity = useStore(form.store, (state) => state.values.quantity) ?? 0;
  const split = usePalletSplit(quantity, kit.palletQty);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Assemble kits</DialogTitle>
        <DialogDescription>
          Job {kit.woNo} · {kit.partNo}. The components go into the kits and the kits into stock.
        </DialogDescription>
      </DialogHeader>

      <div className="bg-muted/60 text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 rounded-lg px-3 py-2 text-xs">
        <span>
          <span className="text-foreground font-medium tabular">{formatInteger(kit.readyQty)}</span>{" "}
          ready from components on hand
        </span>
        <span>
          <span className="text-foreground font-medium tabular">
            {formatInteger(kit.assembledQty)}
          </span>{" "}
          of {formatInteger(kit.quantity)} assembled
        </span>
        {kit.palletQty > 0 && (
          <span>
            <span className="text-foreground font-medium tabular">
              {formatInteger(kit.palletQty)}
            </span>{" "}
            a pallet
          </span>
        )}
      </div>

      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="quantity">
            {(f) => <f.NumberField label="Kits" min={1} step="1" autoFocus />}
          </form.AppField>
          <form.AppField name="crewSize">
            {(f) => <f.NumberField label="Crew" min={1} step="1" description="With the lead." />}
          </form.AppField>
        </div>
        {quantity > 0 && <PalletQuantities split={split} />}
        <form.AppField name="crewLeadCode">
          {(f) => (
            <f.SelectField
              label="Crew lead"
              placeholder="Who led the crew"
              options={operators.map((o) => ({ value: o.code, label: o.description || o.code }))}
            />
          )}
        </form.AppField>
        <form.AppField name="notes">
          {(f) => <f.TextareaField label="Notes" rows={2} placeholder="Optional" />}
        </form.AppField>
      </div>

      {serverError && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {serverError}
        </div>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Assemble</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
