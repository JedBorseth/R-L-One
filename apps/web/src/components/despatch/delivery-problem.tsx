import { useAtomSet } from "@effect/atom-react";
import { DELIVERY_OUTCOME_LABELS, type DespatchDetail, RECEIPT_NOTE_MAX } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { Loader2Icon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RaiseComplaintButton } from "@/components/complaints/complaints";
import { InvoiceLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { deliveryProblemKeys, resolveDeliveryProblemAtom } from "@/rpc/despatch";

const HANDLED = {
  return: "a customer return is recorded",
  credit: "a credit note is raised",
  no_action: "nothing more needed",
} as const;

/**
 * On a BOL whose delivery went wrong (docs/transport.md, "Deliveries with a problem"): what is
 * left to do about it, or how it was dealt with.
 */
export function DeliveryProblemPanel({ despatch: d }: { readonly despatch: DespatchDetail }) {
  const { canCall } = useAccess();
  const resolve = useAtomSet(resolveDeliveryProblemAtom, { mode: "promiseExit" });
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const problem = d.deliveryProblem;
  if (problem === null) return null;
  const mayResolve = canCall("resolveDeliveryProblem");
  const { resolution } = problem;

  const save = async (note: string | null): Promise<string | null> => {
    setBusy(true);
    const exit = await resolve({
      payload: { despatchNo: d.despatchNo, note },
      reactivityKeys: deliveryProblemKeys,
    });
    setBusy(false);
    return Exit.isFailure(exit) ? (describeExit(exit) ?? "Could not save it") : null;
  };

  if (problem.handled !== null)
    return (
      <section
        aria-label="Delivery problem"
        className="bg-muted/50 flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm"
      >
        <div className="grid gap-0.5">
          <p>
            <span className="font-medium">Delivery problem dealt with:</span>{" "}
            {HANDLED[problem.handled]}
            {resolution && <> ({resolution.note})</>}
          </p>
          {resolution && (
            <p className="text-muted-foreground text-xs">
              {dateTime(resolution.at)}
              {resolution.by && <> · by {resolution.by}</>}
            </p>
          )}
        </div>
        {resolution && mayResolve && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={async () => {
              const failed = await save(null);
              if (failed) toast.error(failed);
              else toast.success("Delivery problem open again");
            }}
          >
            Open again
          </Button>
        )}
      </section>
    );

  return (
    <section
      aria-label="Delivery problem"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm"
    >
      <div className="flex min-w-0 flex-1 gap-2">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div className="grid gap-1">
          <p>
            <span className="font-medium">{DELIVERY_OUTCOME_LABELS[problem.outcome]}:</span>{" "}
            {problem.note}
          </p>
          <p>
            Record a return, or credit{" "}
            {d.invoiceNo === null ? "the invoice" : <InvoiceLink invoiceNo={d.invoiceNo} />}. If it
            needs neither, say why.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <RaiseComplaintButton
          size="sm"
          about={{
            customerCode: d.customerCode,
            customerName: d.customerName,
            despatchNo: d.despatchNo,
            notes: `${DELIVERY_OUTCOME_LABELS[problem.outcome]}: ${problem.note}`,
          }}
        />
        {mayResolve && (
          <Button variant="outline" size="sm" onClick={() => setClosing(true)}>
            Nothing more needed…
          </Button>
        )}
      </div>
      <NothingMoreDialog
        despatchNo={d.despatchNo}
        open={closing}
        busy={busy}
        onOpenChange={setClosing}
        onSave={save}
      />
    </section>
  );
}

function NothingMoreDialog({
  despatchNo,
  open,
  busy,
  onOpenChange,
  onSave,
}: {
  readonly despatchNo: number;
  readonly open: boolean;
  readonly busy: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSave: (note: string) => Promise<string | null>;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setNote("");
    setError(null);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && close()}>
      <DialogContent className="sm:max-w-md" dirty={note.trim() !== ""}>
        <DialogHeader>
          <DialogTitle>Nothing more needed for BOL {despatchNo}?</DialogTitle>
          <DialogDescription>
            It leaves Deliveries with a problem, and its invoice stops warning about it.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="problem-resolution">Why no return or credit is needed</Label>
          <Textarea
            id="problem-resolution"
            rows={2}
            maxLength={RECEIPT_NOTE_MAX}
            placeholder="e.g. The customer keeps them and pays in full"
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              if (note.trim() === "") return setError("Say why nothing more is needed.");
              const failed = await onSave(note.trim());
              if (failed) return setError(failed);
              toast.success(`Delivery problem on BOL ${despatchNo} closed`);
              close();
            }}
          >
            {busy && <Loader2Icon className="animate-spin" />}
            Close the problem
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
