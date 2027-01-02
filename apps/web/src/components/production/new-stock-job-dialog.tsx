import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, StockPart } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, type DialogProps, submits } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { MAX_JOB_QUANTITY } from "@/components/production/job-lifecycle-dialogs";
import { SearchPicker } from "@/components/purchasing/search-picker";
import { Refusal } from "@/components/refusal";
import { FieldDescription } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { formatInteger, todayIso } from "@/lib/format";
import { useProposedDueDate } from "@/lib/proposed-due-date";
import { useSave } from "@/lib/use-save";
import { createStockWorksOrderAtom, finishedPartsQuery, productionKey } from "@/rpc/production";
import { FormDialog } from "./job-dialog";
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
export const NewStockJobDialog = ({
  start,
  ...dialog
}: DialogProps & {
  /** The part and quantity to start from; else both are chosen here. */
  readonly start?: StockJobStart | undefined;
}) => (
  <FormDialog {...dialog} className="sm:max-w-[520px]">
    {(close) => <NewStockJobFields start={start} onDone={close} />}
  </FormDialog>
);

function NewStockJobFields({
  start,
  onDone,
}: {
  readonly start: StockJobStart | undefined;
  readonly onDone: () => void;
}) {
  const create = useSave(createStockWorksOrderAtom, [productionKey], describeFailure);
  const navigate = useNavigate();
  const [part, setPart] = useState<JobPart | null>(start?.part ?? null);
  const [quantity, setQuantity] = useState(start ? String(start.quantity) : "");
  // Two weeks out, on a day the plant works, until a date is typed.
  const [duePicked, setDueOn] = useState<string>();
  const proposedDue = useProposedDueDate(todayIso(), 14);
  const dueOn = duePicked ?? proposedDue ?? "";
  const [notes, setNotes] = useState("");
  useSavingDialog(create.busy);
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

  const submit = async () => {
    if (!ready || part === null)
      return create.refuse(
        tooMany
          ? `At most ${formatInteger(MAX_JOB_QUANTITY)} on one job.`
          : "Choose a part, a whole quantity above 0 and a due date.",
      );
    const raised = await create.run({
      partId: part.id,
      quantity: qty,
      dueOn: dueOn as IsoDate,
      ...(notes.trim() ? { jobNotes: notes.trim() } : {}),
    });
    if (!raised) return;
    const { woNo } = raised.value;
    toast.success(`Job ${woNo} raised for stock`, {
      description: `${formatInteger(qty)} of ${part.partNo}`,
    });
    onDone();
    void navigate({ to: "/production/$woNo", params: { woNo: String(woNo) } });
  };

  return (
    <form onSubmit={submits(submit)} className="grid gap-5">
      <DialogHead title="New stock job">
        Make a part for stock, with no order. The job takes the item's route, and its stock goes in
        at the item's cost.
      </DialogHead>
      <FinishedPartSearch selected={part} onPick={setPart} />
      <div className="grid grid-cols-2 gap-4">
        <InputField
          id="stock-job-quantity"
          label="Quantity"
          type="number"
          inputMode="numeric"
          min={1}
          step="1"
          className="tabular"
          value={quantity}
          onValue={setQuantity}
        />
        <InputField id="stock-job-due" label="Due" type="date" value={dueOn} onValue={setDueOn} />
      </div>
      <FieldBox id="stock-job-notes" label="Job notes">
        <Textarea
          id="stock-job-notes"
          rows={2}
          placeholder="Optional"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </FieldBox>
      <Refusal message={create.error} />
      <DialogButtons
        onCancel={onDone}
        save="Raise job"
        disabled={create.busy || (!ready && !tooMany)}
      />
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
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  return (
    <SearchPicker
      label="Part"
      placeholder="Search part number or description"
      search={search}
      onSearch={setSearch}
      // Enter sends the form here; it never takes the only match.
      settled={false}
      result={useAtomValue(finishedPartsQuery(query))}
      failed="Couldn't search the parts."
      none="No finished part matches."
      keyOf={(p) => p.id}
      selected={selected?.id}
      onPick={onPick}
      listName="Parts"
      below={
        selected && (
          <FieldDescription>
            Making <span className="font-mono">{selected.partNo}</span>
            {selected.description ? ` · ${selected.description}` : ""}
          </FieldDescription>
        )
      }
    >
      {(p) => (
        <>
          <span className="font-mono">{p.partNo}</span>
          <span className="text-muted-foreground min-w-0 flex-1 truncate">{p.description}</span>
          {p.customerCode && (
            <span className="text-muted-foreground font-mono text-xs">{p.customerCode}</span>
          )}
        </>
      )}
    </SearchPicker>
  );
}
