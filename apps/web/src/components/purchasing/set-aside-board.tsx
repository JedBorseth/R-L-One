import type { WorksOrder } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { PurchaseOrderLink } from "@/components/links";
import { Refusal } from "@/components/refusal";
import { stockErrors } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { useSave } from "@/lib/use-save";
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
  const save = useSave(acceptReceivedBoardAtom, [...boardDecisionKeys, stockKey], stockErrors);
  const [why, setWhy] = useState("");

  const submit = async () => {
    const saved = await save.run({ grnLineId, ...(why.trim() ? { note: why.trim() } : {}) });
    if (!saved) return;
    const { worksOrderNo } = saved.value;
    toast.success(`${formatInteger(saved.value.sheets)} sheets accepted`, {
      description:
        worksOrderNo === null
          ? "They are free stock now."
          : `They count for job ${worksOrderNo} now.`,
    });
    setOpen(false);
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Accept board
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form className="grid gap-5" onSubmit={submits(submit)}>
            <DialogHead title={<>Accept {formatInteger(sheets)} sheets as they came</>}>
              PO {poNo}: {note}. Accept them only if the job can be made from them. They then count
              as the board that was ordered and can be issued.
            </DialogHead>
            <InputField
              id="accept-board-why"
              label="Why they will do"
              hint="Optional. Kept in the stock history."
              value={why}
              placeholder="e.g. Blank still fits, trimmed on the slitter"
              onValue={setWhy}
            />
            <Refusal message={save.error} />
            <DialogButtons
              quiet
              onCancel={() => setOpen(false)}
              save="Accept board"
              disabled={save.busy}
            />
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
