import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, StockPart } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { MAX_JOB_QUANTITY } from "@/components/production/job-lifecycle-dialogs";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatInteger, todayIso } from "@/lib/format";
import { useProposedDueDate } from "@/lib/proposed-due-date";
import { cn } from "@/lib/utils";
import { createStockWorksOrderAtom, finishedPartsQuery, productionKey } from "@/rpc/production";
import { describeFailure } from "./status";

type JobPart = Pick<StockPart, "id" | "partNo" | "description">;

export interface StockJobStart {
  readonly part: JobPart;
  readonly quantity: number;
}

/**
 * "New stock job" on Production: a job to make a finished part for stock, with no order. It
 * takes the part's spec route, and its stock goes in at the spec's cost.
 */
export function NewStockJobDialog({
  open,
  onOpenChange,
  start,
}: {
  readonly open: boolean;
  /** The part and quantity to start from; else both are chosen here. */
  readonly start?: StockJobStart | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        {open && <NewStockJobFields start={start} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function NewStockJobFields({
  start,
  onDone,
}: {
  readonly start: StockJobStart | undefined;
  readonly onDone: () => void;
}) {
  const create = useAtomSet(createStockWorksOrderAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [part, setPart] = useState<JobPart | null>(start?.part ?? null);
  const [quantity, setQuantity] = useState(start ? String(start.quantity) : "");
  // Two weeks out, on a day the plant works, until a date is typed.
  const [duePicked, setDueOn] = useState<string>();
  const proposedDue = useProposedDueDate(todayIso(), 14);
  const dueOn = duePicked ?? proposedDue ?? "";
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qty = Number(quantity);
  const tooMany = qty > MAX_JOB_QUANTITY;
  const ready =
    part !== null &&
    qty > 0 &&
    Number.isInteger(qty) &&
    !tooMany &&
    /^\d{4}-\d{2}-\d{2}$/.test(dueOn);

  useDirtyDialog(
    part !== (start?.part ?? null) ||
      quantity !== (start ? String(start.quantity) : "") ||
      notes !== "",
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || part === null) {
      setError(
        tooMany
          ? `At most ${formatInteger(MAX_JOB_QUANTITY)} on one job.`
          : "Choose a part, a whole quantity above 0 and a due date.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await create({
      payload: {
        partId: part.id,
        quantity: qty,
        dueOn: dueOn as IsoDate,
        ...(notes.trim() ? { jobNotes: notes.trim() } : {}),
      },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    toast.success(`Job ${exit.value.woNo} raised for stock`, {
      description: `${formatInteger(qty)} of ${part.partNo}`,
    });
    onDone();
    void navigate({ to: "/production/$woNo", params: { woNo: String(exit.value.woNo) } });
  };

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>New stock job</DialogTitle>
        <DialogDescription>
          Make a part for stock, with no order. The job takes the item's route, and its stock goes
          in at the item's cost.
        </DialogDescription>
      </DialogHeader>
      <FinishedPartSearch selected={part} onPick={setPart} />
      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel htmlFor="stock-job-quantity">Quantity</FieldLabel>
          <Input
            id="stock-job-quantity"
            type="number"
            inputMode="numeric"
            min={1}
            step="1"
            className="tabular"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="stock-job-due">Due</FieldLabel>
          <Input
            id="stock-job-due"
            type="date"
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="stock-job-notes">Job notes</FieldLabel>
        <Textarea
          id="stock-job-notes"
          rows={2}
          placeholder="Optional"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || (!ready && !tooMany)}>
          Raise job
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Searches finished parts (spec versions) by part number or description, on the server. */
function FinishedPartSearch({
  selected,
  onPick,
}: {
  readonly selected: JobPart | null;
  readonly onPick: (part: StockPart) => void;
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const result = useAtomValue(finishedPartsQuery(query));
  return (
    <Field>
      <FieldLabel htmlFor={id}>Part</FieldLabel>
      <Input
        id={id}
        autoComplete="off"
        autoFocus
        placeholder="Search part number or description"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="max-h-48 overflow-y-auto rounded-md border">
        {AsyncResult.builder(result)
          .onInitial(() => <p className="text-muted-foreground px-3 py-2 text-sm">Searching…</p>)
          .onFailure(() => (
            <p className="text-destructive px-3 py-2 text-sm">Couldn't search the parts.</p>
          ))
          .onSuccess((parts) =>
            parts.length === 0 ? (
              <p className="text-muted-foreground px-3 py-2 text-sm">No finished part matches.</p>
            ) : (
              <ul aria-label="Parts">
                {parts.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => onPick(p)}
                      aria-pressed={selected?.id === p.id}
                      className={cn(
                        "hover:bg-muted flex w-full items-center gap-3 px-3 py-1.5 text-left text-sm",
                        selected?.id === p.id && "bg-muted",
                      )}
                    >
                      <span className="font-mono">{p.partNo}</span>
                      <span className="text-muted-foreground min-w-0 flex-1 truncate">
                        {p.description}
                      </span>
                      {p.customerCode && (
                        <span className="text-muted-foreground font-mono text-xs">
                          {p.customerCode}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ),
          )
          .render()}
      </div>
      {selected && (
        <FieldDescription>
          Making <span className="font-mono">{selected.partNo}</span>
          {selected.description ? ` · ${selected.description}` : ""}
        </FieldDescription>
      )}
    </Field>
  );
}
