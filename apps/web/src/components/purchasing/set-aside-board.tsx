import { useAtomSet } from "@effect/atom-react";
import type { WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PurchaseOrderLink } from "@/components/links";
import { FormAlert } from "@/components/stock/form-alert";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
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
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { boardDecisionKeys } from "@/rpc/board-decisions";
import { acceptReceivedBoardAtom } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";

/**
 * Board that came as another size or grade than its PO asked for is set aside: it covers no job
 * and is not offered from stock until somebody who buys or decides board accepts it.
 */

/** Accepts one receipt line's set-aside sheets, after saying what that means. */
export function AcceptBoardButton({
  grnLineId,
  sheets,
  note,
  poNo,
}: {
  readonly grnLineId: number;
  readonly sheets: number;
  readonly note: string;
  readonly poNo: number;
}) {
  const [open, setOpen] = useState(false);
  const accept = useAtomSet(acceptReceivedBoardAtom, { mode: "promiseExit" });
  const [why, setWhy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    setError(null);
    const exit = await accept({
      payload: { grnLineId, ...(why.trim() ? { note: why.trim() } : {}) },
      reactivityKeys: [...boardDecisionKeys, stockKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`${formatInteger(exit.value.sheets)} sheets accepted`, {
        description:
          exit.value.worksOrderNo === null
            ? "They are free stock now."
            : `They count for job ${exit.value.worksOrderNo} now.`,
      });
      setOpen(false);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Accept board
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            className="grid gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>Accept {formatInteger(sheets)} sheets as they came</DialogTitle>
              <DialogDescription>
                PO {poNo}: {note}. Accept them only if the job can be made from them. They then
                count as the board that was ordered and can be issued.
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="accept-board-why">Why they will do</FieldLabel>
              <Input
                id="accept-board-why"
                value={why}
                onChange={(e) => setWhy(e.target.value)}
                placeholder="e.g. Blank still fits, trimmed on the slitter"
              />
              <FieldDescription>Optional. Kept in the stock history.</FieldDescription>
            </Field>
            <FormAlert message={error} />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                Accept board
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** On the job: the sheets that came for it and are not what was ordered. */
export function SetAsideBoardNotice({ rows }: { readonly rows: WorksOrder["setAsideBoard"] }) {
  const canAccept = useAccess().canCall("acceptReceivedBoard");
  return rows.map((row) => (
    <div
      key={row.grnLineId}
      role="status"
      data-testid="set-aside-board"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <TriangleAlertIcon className="size-4 shrink-0" />
      <span className="flex-1">
        {formatInteger(row.sheets)} sheets came on PO <PurchaseOrderLink poNo={row.poNo} /> but are
        not what was ordered: {row.note}. They don't count for this job and can't be issued until
        somebody accepts them.
      </span>
      {canAccept && (
        <AcceptBoardButton
          grnLineId={row.grnLineId}
          sheets={row.sheets}
          note={row.note}
          poNo={row.poNo}
        />
      )}
    </div>
  ));
}
