import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { StockPallet, WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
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
import { formatInteger, todayIso } from "@/lib/format";
import { boardSizeOf } from "@/lib/units";
import {
  issueMaterialAtom,
  jobPalletsQuery,
  partPalletsQuery,
  productionKey,
} from "@/rpc/production";
import { describeFailure } from "./status";

const nonNegative = (message: string) =>
  Schema.UndefinedOr(
    Schema.Number.annotate({ message }).check(Schema.isGreaterThanOrEqualTo(0, { message })),
  );

const IssueFormSchema = Schema.Struct({
  palletId: Schema.Number.annotate({ message: "Enter the pallet number" }).check(
    Schema.isInt({ message: "Enter the pallet number" }),
    Schema.isGreaterThan(0, { message: "Enter the pallet number" }),
  ),
  quantity: Schema.Number.annotate({ message: "Enter the sheets issued" }).check(
    Schema.isGreaterThan(0, { message: "Enter a quantity above 0" }),
  ),
  damagedQty: nonNegative("Damaged can't be negative"),
  shortQty: nonNegative("Short can't be negative"),
  substitute: Schema.Boolean,
  notes: Schema.String,
  issuedOn: Schema.String.check(Schema.isMinLength(1, { message: "Enter the issue date" })),
});

interface IssueValues {
  palletId: number | undefined;
  quantity: number | undefined;
  damagedQty: number | undefined;
  shortQty: number | undefined;
  substitute: boolean;
  notes: string;
  /** ISO date; today issues it now. */
  issuedOn: string;
}

/**
 * The board a job needs against what is issued: sheets required (quantity over the number up,
 * no overs), issued, and still to issue. Null when the job needs no board.
 */
export function boardRequirement(job: WorksOrder) {
  if (job.boardRequiredQty === null) return null;
  const left = job.boardRequiredQty - job.boardIssuedQty;
  return {
    required: job.boardRequiredQty,
    issued: job.boardIssuedQty,
    toIssue: Math.max(0, left),
    /** Issued beyond what the job needs. */
    over: Math.max(0, -left),
  };
}

/**
 * "500 sheets needed · 300 issued · 200 to issue"; "· all issued" once it is, "· 20 over" when
 * more went out than the job needs. Null when the job needs no board.
 */
export function BoardRequirement({
  job,
  className,
  inline = false,
}: {
  readonly job: WorksOrder;
  readonly className?: string;
  /** Inside a line of other text (a span, not a paragraph). */
  readonly inline?: boolean;
}) {
  const need = boardRequirement(job);
  if (need === null) return null;
  const Tag = inline ? "span" : "p";
  return (
    <Tag className={className}>
      <span className="text-foreground font-medium tabular">{formatInteger(need.required)}</span>{" "}
      sheets needed ·{" "}
      <span className="text-foreground font-medium tabular">{formatInteger(need.issued)}</span>{" "}
      issued ·{" "}
      {need.over > 0 ? (
        <span className="text-warning-ink font-medium tabular">
          {formatInteger(need.over)} over
        </span>
      ) : need.toIssue > 0 ? (
        <>
          <span className="text-foreground font-medium tabular">{formatInteger(need.toIssue)}</span>{" "}
          to issue
        </>
      ) : (
        "all issued"
      )}
    </Tag>
  );
}

/** "Issue material" on a job: board off a pallet to the job, with damaged or short sheets. */
export function IssueMaterialDialog({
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
      <DialogContent className="sm:max-w-[520px]">
        {open && <IssueMaterialForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

type Pick = (pallet: StockPallet) => void;

/** Pallets worth offering: board allocated to the job, and free pallets of its stock sheet. */
function PalletSuggestions({ job, onPick }: { readonly job: WorksOrder; readonly onPick: Pick }) {
  const allocated = AsyncResult.getOrElse(useAtomValue(jobPalletsQuery(job.woNo)), () => []);
  const board = allocated.filter((p) => p.partId !== job.partId && p.quantity > 0);
  return (
    <div className="grid gap-1.5">
      <span className="text-muted-foreground text-xs font-medium">Board for this job</span>
      <div className="flex flex-wrap gap-1.5">
        {board.map((p) => (
          <PalletButton key={p.id} pallet={p} onPick={onPick} />
        ))}
        {job.boardPartId !== null && <SheetPallets partId={job.boardPartId} onPick={onPick} />}
      </div>
    </div>
  );
}

function SheetPallets({ partId, onPick }: { readonly partId: number; readonly onPick: Pick }) {
  const pallets = AsyncResult.getOrElse(useAtomValue(partPalletsQuery(partId)), () => []);
  return pallets
    .filter((p) => p.worksOrderNo === null && p.quantity > 0)
    .map((p) => <PalletButton key={p.id} pallet={p} onPick={onPick} />);
}

function PalletButton({ pallet, onPick }: { readonly pallet: StockPallet; readonly onPick: Pick }) {
  const size = boardSizeOf(pallet.partNo);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 font-mono text-xs"
      onClick={() => onPick(pallet)}
    >
      #{pallet.id} · {pallet.partNo} · {formatInteger(pallet.quantity)}
      {size && <span className="font-sans">· {size}</span>}
    </Button>
  );
}

function IssueMaterialForm({
  job,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly onDone: () => void;
}) {
  const issue = useAtomSet(issueMaterialAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  // One key per dialog: a double submit or a retry after a timeout issues once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const defaultValues: IssueValues = {
    palletId: undefined,
    quantity: undefined,
    damagedQty: undefined,
    shortQty: undefined,
    substitute: false,
    notes: "",
    issuedOn: todayIso(),
  };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(IssueFormSchema) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      // A day before today is issued at midday that day; today is issued now.
      const backdated = value.issuedOn !== todayIso();
      const exit = await issue({
        payload: {
          woNo: job.woNo,
          palletId: value.palletId ?? 0,
          quantity: value.quantity ?? 0,
          idempotencyKey,
          ...(value.damagedQty ? { damagedQty: value.damagedQty } : {}),
          ...(value.shortQty ? { shortQty: value.shortQty } : {}),
          ...(value.substitute ? { substitute: true } : {}),
          ...(value.notes.trim() ? { notes: value.notes.trim() } : {}),
          ...(backdated ? { issuedAt: new Date(`${value.issuedOn}T12:00:00`) } : {}),
        },
        reactivityKeys: [productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          `Issued ${formatInteger(value.quantity ?? 0)} from pallet #${value.palletId}`,
          { description: `Job ${job.woNo}` },
        );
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
        <DialogTitle>Issue material</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        <BoardRequirement
          job={job}
          className="bg-muted/60 text-muted-foreground rounded-lg px-3 py-2 text-xs"
        />
        {job.needsBoard && (
          <PalletSuggestions
            job={job}
            onPick={(p) => {
              form.setFieldValue("palletId", p.id);
              form.setFieldValue("quantity", p.quantity);
            }}
          />
        )}
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="palletId">
            {(f) => <f.NumberField label="Pallet" min={1} step={1} placeholder="Pallet number" />}
          </form.AppField>
          <form.AppField name="quantity">
            {(f) => <f.NumberField label="Sheets issued" min={0} step="any" placeholder="0" />}
          </form.AppField>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="damagedQty">
            {(f) => <f.NumberField label="Damaged" min={0} step="any" placeholder="0" />}
          </form.AppField>
          <form.AppField name="shortQty">
            {(f) => <f.NumberField label="Short" min={0} step="any" placeholder="0" />}
          </form.AppField>
        </div>
        <form.AppField name="issuedOn">
          {(f) => <f.TextField label="Issue date" type="date" max={todayIso()} className="w-44" />}
        </form.AppField>
        <form.AppField name="substitute">
          {(f) => (
            <f.CheckboxField
              label="Substitute board"
              description="Issue board other than the item's; the job is costed with what is issued."
            />
          )}
        </form.AppField>
        <form.AppField name="notes">
          {(f) => (
            <f.TextareaField
              label="Notes"
              rows={2}
              placeholder="What was damaged or short, or why the board was swapped"
            />
          )}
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
          <form.SubmitButton>Issue</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
