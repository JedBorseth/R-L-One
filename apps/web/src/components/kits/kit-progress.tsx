import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { KitComponentProgress, KitProgress } from "@rl-one/domain";
import { useStore } from "@tanstack/react-form";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, BoxesIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, Panel, StatusBadge } from "@/components/app/page";
import { useAppForm } from "@/components/form";
import { OrderRef, PurchaseOrderLink } from "@/components/links";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
            ? `assembly labour ${formatMoney(kit.labourEach)} a kit`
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
      <div className="overflow-x-auto">
        <Table aria-label="Kit components">
          <TableHeader>
            <TableRow>
              <TableHead>Component</TableHead>
              <TableHead className="text-right">Per kit</TableHead>
              <TableHead className="text-right">Needed</TableHead>
              <TableHead className="text-right">Used</TableHead>
              <TableHead className="text-right">On hand</TableHead>
              <TableHead className="text-right">To come</TableHead>
              <TableHead>Jobs and POs</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {kit.components.map((c) => (
              <ComponentRow key={c.seq} component={c} currentWoNo={currentWoNo} />
            ))}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}

function ComponentRow({
  component: c,
  currentWoNo,
}: {
  readonly component: KitComponentProgress;
  readonly currentWoNo: number | undefined;
}) {
  const canOrder = useAccess().canCall("listKitPartProposals");
  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col">
          {c.specNo !== null ? (
            <Link
              to="/specs/$specNo"
              params={{ specNo: String(c.specNo) }}
              search={{}}
              className="hover:text-brand w-fit underline-offset-4 hover:underline"
            >
              <Code>{c.partNo}</Code>
            </Link>
          ) : (
            <Code>{c.partNo}</Code>
          )}
          <span className="text-muted-foreground text-xs">
            {c.boughtIn
              ? c.description
                ? `Bought in · ${c.description}`
                : "Bought in"
              : c.description}
          </span>
        </div>
      </TableCell>
      <TableCell className="text-right tabular">{formatNumber(c.qtyPerKit)}</TableCell>
      <TableCell className="text-right tabular">{formatInteger(c.requiredQty)}</TableCell>
      <TableCell className="text-right tabular">{formatInteger(c.usedQty)}</TableCell>
      <TableCell className="text-right tabular">{formatInteger(c.onHandQty)}</TableCell>
      <TableCell className="text-right tabular">
        {formatInteger(c.toMakeQty + c.onOrderQty)}
        {c.shortQty > 0 && (
          <div className="text-critical-ink text-xs">
            {formatInteger(c.shortQty)} {c.boughtIn ? "to order" : "short"}
          </div>
        )}
      </TableCell>
      <TableCell>
        {c.jobs.length === 0 && c.purchases.length === 0 ? (
          c.boughtIn && c.shortQty > 0 && canOrder ? (
            <Link
              to="/board-to-order"
              className="hover:text-brand text-xs underline underline-offset-4"
            >
              Order it
            </Link>
          ) : (
            <span className="text-muted-foreground text-xs">
              {c.boughtIn && c.shortQty > 0 ? "Not ordered yet" : "From stock"}
            </span>
          )
        ) : (
          <ul className="flex flex-col gap-1">
            {c.jobs.map((job) => (
              <li key={job.woNo} className="flex items-center gap-2 text-xs">
                {job.woNo === currentWoNo ? (
                  <Code>{job.woNo}</Code>
                ) : (
                  <Link
                    to="/production/$woNo"
                    params={{ woNo: String(job.woNo) }}
                    className="hover:text-brand underline-offset-4 hover:underline"
                  >
                    <Code>{job.woNo}</Code>
                  </Link>
                )}
                <WorksOrderStatusBadge status={job.status} />
                <span className="text-muted-foreground tabular">
                  {formatInteger(job.bookedToStockQty)}/{formatInteger(job.quantity)}
                </span>
              </li>
            ))}
            {c.purchases.map((po) => (
              <li key={`${po.poNo}/${po.lineNo}`} className="flex items-center gap-2 text-xs">
                <PurchaseOrderLink poNo={po.poNo}>PO {po.poNo}</PurchaseOrderLink>
                <span className="text-muted-foreground tabular">
                  {formatInteger(po.receivedQty)}/{formatInteger(po.quantity)} in
                  {po.dueOn !== null &&
                    po.receivedQty < po.quantity &&
                    ` · due ${formatDate(po.dueOn)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </TableCell>
    </TableRow>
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
        setServerError(
          split.balanced
            ? "Enter what is on each pallet."
            : `The pallets add up to ${formatInteger(split.total)}, not ${formatInteger(quantity)}.`,
        );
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
