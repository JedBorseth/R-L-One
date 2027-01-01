import { useAtomSet } from "@effect/atom-react";
import {
  RowId,
  type StocktakeCount,
  type StocktakeLine,
  type StocktakeScope,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RecordNotFound } from "@/components/app/page";
import { ConfirmButton } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dateTime, qty } from "@/lib/format";
import { endOn } from "@/lib/sentence";
import { countWord } from "@/lib/units";
import { changeCountAtom, deleteCountAtom, lineCountsAtom, stocktakeKey } from "@/rpc/stocktakes";
import { parseQuantity } from "./count-rows";
import { mutationErrorMessage } from "./rpc-errors";

/** What a stocktake counts, in words. */
const isRowId = Schema.is(RowId);

/** The stocktake id in a URL, or null when it can't be one ("abc", "0", "1.5"). */
export const parseStocktakeId = (param: string): number | null => {
  const id = Number(param);
  return /^\d+$/.test(param) && isRowId(id) ? id : null;
};

/** A stocktake URL whose id names no stocktake. */
export function StocktakeNotFound({ id }: { readonly id: string }) {
  return (
    <RecordNotFound
      kind="Stocktake"
      id={id}
      back={{ to: "/stock/stocktakes", label: "All stocktakes" }}
    />
  );
}

export const scopeLabels: Record<StocktakeScope, string> = {
  all: "Everything",
  finished: "Finished parts",
  material: "Material",
};

/** Counts, newest first; while counting, a mistaken one is corrected or deleted. */
export function CountsTable({
  counts,
  canChange,
  empty = "No counts yet.",
  touch = false,
}: {
  readonly counts: ReadonlyArray<StocktakeCount>;
  readonly canChange: boolean;
  readonly empty?: string;
  /** Larger buttons, for the handheld count page. */
  readonly touch?: boolean;
}) {
  const remove = useAtomSet(deleteCountAtom, { mode: "promiseExit" });
  const [changing, setChanging] = useState<StocktakeCount | null>(null);
  const columns: ReadonlyArray<Column<StocktakeCount>> = [
    { header: "When", cell: (c) => dateTime(c.countedAt) },
    { header: "Part", cell: (c) => c.partNo },
    { header: "Location", priority: 3, cell: (c) => c.locationCode },
    { header: "Quantity", cell: (c) => qty(c.quantity), numeric: true },
    { header: "Scanned", priority: 2, cell: (c) => c.scannedCode || "From list" },
    { header: "By", priority: 2, cell: (c) => c.countedBy ?? "—" },
    ...(canChange
      ? [
          {
            header: "",
            cell: (c: StocktakeCount) => (
              <span className="flex justify-end gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className={touch ? "size-11" : undefined}
                  aria-label={`Change count of ${qty(c.quantity)} × ${c.partNo}`}
                  onClick={() => setChanging(c)}
                >
                  <PencilIcon />
                </Button>
                <ConfirmButton
                  variant="ghost"
                  size="icon"
                  className={touch ? "size-11" : undefined}
                  aria-label={`Delete count of ${qty(c.quantity)} × ${c.partNo}`}
                  title={`Delete this count of ${qty(c.quantity)} × ${c.partNo}?`}
                  description={`Counted at ${c.locationCode} on ${endOn(dateTime(c.countedAt))} The line goes back to its other counts, or to not counted.`}
                  confirmLabel="Delete count"
                  cancelLabel="Keep it"
                  failureMessage={(exit) =>
                    Exit.isFailure(exit) ? mutationErrorMessage(exit.cause) : null
                  }
                  onConfirm={async () => {
                    const exit = await remove({
                      payload: { id: c.id },
                      reactivityKeys: [stocktakeKey],
                    });
                    if (Exit.isSuccess(exit))
                      toast.success(`Count of ${qty(c.quantity)} × ${c.partNo} deleted`);
                    return exit;
                  }}
                >
                  <Trash2Icon />
                </ConfirmButton>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <DataTable rows={counts} columns={columns} rowKey={(c) => c.id} empty={empty} />
      {changing && (
        <ChangeCountDialog
          key={changing.id}
          count={changing}
          touch={touch}
          onClose={() => setChanging(null)}
        />
      )}
    </>
  );
}

/** Corrects how many a count says; when it was counted stays. */
function ChangeCountDialog({
  count,
  touch,
  onClose,
}: {
  readonly count: StocktakeCount;
  readonly touch: boolean;
  readonly onClose: () => void;
}) {
  const change = useAtomSet(changeCountAtom, { mode: "promiseExit" });
  const [typed, setTyped] = useState(String(count.quantity));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (saving) return;
    const quantity = parseQuantity(typed);
    if (quantity === null) {
      setError("Enter the number counted.");
      return;
    }
    setSaving(true);
    const exit = await change({
      payload: { id: count.id, quantity },
      reactivityKeys: [stocktakeKey],
    });
    setSaving(false);
    if (Exit.isFailure(exit)) {
      setError(mutationErrorMessage(exit.cause));
      return;
    }
    toast.success(`${count.partNo}: ${qty(count.quantity)} changed to ${qty(quantity)}`);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-[400px]">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            // Its table may be in another dialog's form.
            event.stopPropagation();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Change count</DialogTitle>
            <DialogDescription>
              {count.partNo} at {count.locationCode}
              {count.scannedCode && count.scannedCode.toUpperCase() !== count.partNo.toUpperCase()
                ? ` (${count.scannedCode})`
                : ""}
              , counted as {qty(count.quantity)}
              {count.countedBy ? ` by ${count.countedBy}` : ""} on{" "}
              {endOn(dateTime(count.countedAt))}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="change-count">Quantity counted</Label>
            <Input
              id="change-count"
              value={typed}
              inputMode="decimal"
              autoComplete="off"
              className={touch ? "h-14 text-right text-2xl md:text-2xl" : "text-right"}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          <Refusal message={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              Save count
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Every count on one line, with who made each: where a wrong one is found and put right. */
export function LineCountsDialog({
  line,
  stocktakeId,
  canChange,
  touch = false,
  onClose,
}: {
  readonly line: StocktakeLine;
  readonly stocktakeId: number;
  readonly canChange: boolean;
  readonly touch?: boolean;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>
            Counts of {line.partNo} at {line.locationCode}
          </DialogTitle>
          <DialogDescription>
            Counted {line.countedQty === null ? "nothing yet" : qty(line.countedQty)} · book{" "}
            {qty(line.bookQty)} · stock now {qty(line.currentQty)}{" "}
            {countWord(line.unitCode, line.currentQty)}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] min-w-0 overflow-y-auto">
          <QueryView atom={lineCountsAtom(stocktakeId, line.id)}>
            {(counts) => <CountsTable counts={counts} canChange={canChange} touch={touch} />}
          </QueryView>
        </div>
      </DialogContent>
    </Dialog>
  );
}
