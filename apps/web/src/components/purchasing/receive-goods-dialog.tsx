import { useAtomSet } from "@effect/atom-react";
import { IsoDate, type PurchaseOrder } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CircleAlertIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatNumber, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { purchasingKey, receiveGoodsAtom } from "@/rpc/purchasing";

/**
 * Goods in against one purchase order: how much of each open line arrived, and whether to
 * close a line short. The server books the receipt (GRN) and puts stocked lines into stock.
 */

const ReceiveLine = Schema.Struct({
  poLineId: Schema.Number,
  quantity: Schema.UndefinedOr(
    Schema.Number.pipe(
      Schema.check(Schema.isGreaterThanOrEqualTo(0, { message: "Can't be negative" })),
    ),
  ),
  markComplete: Schema.Boolean,
});

const ReceiveGoodsForm = Schema.Struct({
  supplierAdviceNo: Schema.String,
  receivedOn: Schema.String.pipe(
    Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Pick the date it arrived" })),
  ),
  lines: Schema.Array(ReceiveLine),
});
type ReceiveGoodsForm = typeof ReceiveGoodsForm.Type;

const validator = Schema.toStandardSchemaV1(ReceiveGoodsForm);
const toIsoDate = Schema.decodeUnknownSync(IsoDate);

const failureMessage = (cause: Cause.Cause<unknown>) => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause)) as
    | { readonly _tag: string; readonly message?: string; readonly field?: string }
    | undefined;
  switch (error?._tag) {
    case "InvalidState":
    case "ValidationFailed":
      return error.message ?? "The receipt doesn't fit this order any more.";
    case "NotFound":
      return "This purchase order or one of its lines no longer exists. Reload the page.";
    case "UnknownReference":
      return error.field === "locationCode"
        ? "That stock location isn't set up."
        : "A code on the receipt isn't set up.";
    default:
      return "Something went wrong booking the receipt. Try again.";
  }
};

export function ReceiveGoodsDialog({
  order,
  open,
  onOpenChange,
}: {
  readonly order: PurchaseOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open && <ReceiveGoodsBody order={order} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ReceiveGoodsBody({
  order,
  onDone,
}: {
  readonly order: PurchaseOrder;
  readonly onDone: () => void;
}) {
  const receiveGoods = useAtomSet(receiveGoodsAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit returns the GRN already made instead of a second one.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const openLines = useMemo(
    () => order.lines.filter((l) => l.status === "open" || l.status === "part_received"),
    [order.lines],
  );

  const form = useAppForm({
    defaultValues: {
      supplierAdviceNo: "",
      receivedOn: todayIso(),
      lines: openLines.map((l) => ({
        poLineId: l.id,
        quantity: l.outstandingQty as number | undefined,
        markComplete: false,
      })),
    } satisfies ReceiveGoodsForm as ReceiveGoodsForm,
    validators: { onChange: validator },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const lines = value.lines
        .filter((l) => (l.quantity ?? 0) > 0)
        .map((l) => ({
          poLineId: l.poLineId,
          quantity: l.quantity ?? 0,
          markComplete: l.markComplete,
        }));
      if (lines.length === 0) {
        setServerError("Enter the quantity received on at least one line.");
        return;
      }
      const exit = await receiveGoods({
        payload: {
          poNo: order.poNo,
          receivedOn: toIsoDate(value.receivedOn),
          idempotencyKey,
          lines,
          ...(value.supplierAdviceNo.trim()
            ? { supplierAdviceNo: value.supplierAdviceNo.trim() }
            : {}),
        },
        reactivityKeys: [purchasingKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Goods received · GRN ${exit.value.grnNo}`, {
          description: `${lines.length} ${lines.length === 1 ? "line" : "lines"} on PO ${order.poNo}`,
        });
        onDone();
      } else {
        setServerError(failureMessage(exit.cause));
      }
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      onChange={() => serverError && setServerError(null)}
      className="grid min-w-0 gap-6"
    >
      <DialogHeader>
        <DialogTitle>Receive goods</DialogTitle>
        <DialogDescription>
          PO <span className="font-mono">{order.poNo}</span> from {order.supplierName}. Enter what
          arrived; tick “Close” to finish a line that came in short.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="supplierAdviceNo">
          {(f) => (
            <f.TextField
              label="Supplier advice note"
              placeholder="Delivery note no."
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppField name="receivedOn">
          {(f) => <f.TextField label="Received on" type="date" max={todayIso()} />}
        </form.AppField>
      </div>

      <div className="-mx-1 overflow-x-auto px-1">
        <div className="min-w-[520px] overflow-hidden rounded-lg border">
          <div className="bg-muted/40 text-muted-foreground grid grid-cols-[2.25rem_1fr_7rem_8rem_3.5rem] items-center gap-3 border-b px-3 py-2 text-xs font-medium">
            <span>#</span>
            <span>Item</span>
            <span className="text-right">Outstanding</span>
            <span className="text-right">Receive</span>
            <span className="text-center">Close</span>
          </div>
          {openLines.map((line, index) => (
            <div
              key={line.id}
              className="grid grid-cols-[2.25rem_1fr_7rem_8rem_3.5rem] items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
            >
              <span className="text-muted-foreground font-mono text-xs">{line.lineNo}</span>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{line.description || "—"}</div>
                {line.partNo && (
                  <Code className="text-muted-foreground text-[11.5px]">{line.partNo}</Code>
                )}
              </div>
              <span className="text-muted-foreground text-right text-sm tabular">
                {formatNumber(line.outstandingQty)} <span className="text-xs">{line.unitCode}</span>
              </span>
              <form.Field name={`lines[${index}].quantity`}>
                {(field) => {
                  const invalid = field.state.meta.errors.length > 0;
                  return (
                    <Input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      aria-label={`Quantity received for line ${line.lineNo}`}
                      aria-invalid={invalid || undefined}
                      value={field.state.value ?? ""}
                      onBlur={field.handleBlur}
                      onChange={(e) =>
                        field.handleChange(
                          e.target.value === "" ? undefined : e.target.valueAsNumber,
                        )
                      }
                      className={cn("h-8 text-right tabular", invalid && "border-destructive")}
                    />
                  );
                }}
              </form.Field>
              <form.Field name={`lines[${index}].markComplete`}>
                {(field) => (
                  <div className="flex justify-center">
                    <Checkbox
                      aria-label={`Close line ${line.lineNo}`}
                      checked={field.state.value}
                      onCheckedChange={(v) => field.handleChange(v === true)}
                    />
                  </div>
                )}
              </form.Field>
            </div>
          ))}
        </div>
      </div>

      {serverError && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{serverError}</span>
        </div>
      )}

      <DialogFooter className="items-center sm:justify-between">
        <form.Subscribe
          selector={(s) => s.values.lines.filter((l) => (l.quantity ?? 0) > 0).length}
        >
          {(count) => (
            <span className="text-muted-foreground text-sm">
              {count === 0
                ? "Nothing to receive yet"
                : `${count} of ${openLines.length} ${openLines.length === 1 ? "line" : "lines"} on this receipt`}
            </span>
          )}
        </form.Subscribe>
        <div className="flex gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <form.AppForm>
            <form.SubmitButton>Book receipt</form.SubmitButton>
          </form.AppForm>
        </div>
      </DialogFooter>
    </form>
  );
}
