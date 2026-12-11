import { useAtomSet } from "@effect/atom-react";
import type { WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatInteger } from "@/lib/format";
import { bookToStockAtom, productionKey } from "@/rpc/production";
import { describeFailure } from "./status";

const BookToStockForm = Schema.Struct({
  quantity: Schema.Number.annotate({ message: "Enter the quantity" }).check(
    Schema.isGreaterThan(0, { message: "Enter a quantity above 0" }),
  ),
  pallets: Schema.Number.annotate({ message: "Enter the number of pallets" }).check(
    Schema.isInt({ message: "Whole pallets only" }),
    Schema.isBetween({ minimum: 1, maximum: 200 }, { message: "Between 1 and 200 pallets" }),
  ),
  notes: Schema.String,
});

interface Values {
  quantity: number | undefined;
  pallets: number | undefined;
  notes: string;
}

/** Split `quantity` over `count` pallets as evenly as whole units allow. */
export const splitPallets = (quantity: number, count: number) => {
  const base = Math.floor(quantity / count);
  const extra = quantity - base * count;
  return Array.from({ length: count }, (_, i) => ({ quantity: base + (i < extra ? 1 : 0) })).filter(
    (p) => p.quantity > 0,
  );
};

/** What the last machine operation has produced, which is what can go to stock. */
const producedQty = (job: WorksOrder) => {
  const last = [...job.operations].sort((a, b) => b.seq - a.seq)[0];
  return last ? last.bookedQty : job.quantity;
};

/** "Book to stock" on a job: finished goods off the job into stock, on pallets. */
export function BookToStockDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        {open && <BookToStockFields job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function BookToStockFields({
  job,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly onDone: () => void;
}) {
  const bookToStock = useAtomSet(bookToStockAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit or a retry after a timeout receives once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const produced = producedQty(job);
  const waiting = Math.max(0, produced - job.bookedToStockQty);

  const defaultValues: Values = {
    quantity: waiting > 0 ? waiting : undefined,
    pallets: 1,
    notes: "",
  };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(BookToStockForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const quantity = value.quantity ?? 0;
      const pallets = splitPallets(quantity, value.pallets ?? 1);
      const exit = await bookToStock({
        payload: {
          woNo: job.woNo,
          quantity,
          pallets,
          idempotencyKey,
          ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
        },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Booked ${formatInteger(quantity)} to stock`, {
          description: `Job ${job.woNo} · ${pallets.length} ${pallets.length === 1 ? "pallet" : "pallets"}`,
        });
        onDone();
      } else {
        setServerError(describeFailure(exit));
      }
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Book to stock</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
        </DialogDescription>
      </DialogHeader>

      <div className="bg-muted/60 text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 rounded-lg px-3 py-2 text-xs">
        <span>
          <span className="text-foreground font-medium tabular">{formatInteger(produced)}</span> off
          the last machine
        </span>
        <span>
          <span className="text-foreground font-medium tabular">
            {formatInteger(job.bookedToStockQty)}
          </span>{" "}
          already in stock
        </span>
        <span>
          <span className="text-foreground font-medium tabular">{formatInteger(job.quantity)}</span>{" "}
          ordered
        </span>
      </div>

      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="quantity">
            {(f) => <f.NumberField label="Quantity" min={1} step="1" autoFocus />}
          </form.AppField>
          <form.AppField name="pallets">
            {(f) => (
              <f.NumberField
                label="Pallets"
                min={1}
                step="1"
                description="Split evenly across them."
              />
            )}
          </form.AppField>
        </div>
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
          <form.SubmitButton>Book to stock</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
