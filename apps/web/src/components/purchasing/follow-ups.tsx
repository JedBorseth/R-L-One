import { useAtomSet } from "@effect/atom-react";
import {
  LB_PER_TON,
  type PurchaseFollowUp,
  type PurchaseFollowUpAction,
  type PurchaseFollowUpReason,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CheckIcon, FlagIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, StatusBadge } from "@/components/app/page";
import { FormAlert } from "@/components/stock/form-alert";
import { formatTons } from "@/components/stock/roll-figures";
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
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { clearPurchaseFollowUpAtom, purchasingKey } from "@/rpc/purchasing";

/**
 * Supplier follow-ups raised at goods in (go-live questionnaire U9, U14): what to ask the
 * supplier for, why, and who cleared it once it was resolved.
 */

export const followUpActionLabels: Record<PurchaseFollowUpAction, string> = {
  ask_for_credit: "Ask supplier for credit",
  ask_to_send_rest: "Ask supplier to send the rest",
};

const reasonLabels: Record<PurchaseFollowUpReason, string> = {
  damaged: "Damaged",
  over_received: "Over-received",
  short: "Short",
  returned: "Returned",
};

/** The quantity a follow-up is about, in the line's unit (tons for a roll line). */
const quantityText = (f: PurchaseFollowUp) =>
  f.priceBasis === "per_ton"
    ? formatTons(f.quantity / LB_PER_TON)
    : `${formatNumber(f.quantity)}${f.unitCode ? ` ${f.unitCode}` : ""}`;

/** A flag shown on a PO, a PO line or a PO list row while follow-ups are open. */
export function FollowUpFlag({
  count,
  className,
}: {
  readonly count: number;
  readonly className?: string;
}) {
  if (count <= 0) return null;
  return (
    <StatusBadge tone="warning" className={className ?? ""}>
      {count === 1 ? "Follow up" : `${count} follow-ups`}
    </StatusBadge>
  );
}

/**
 * Follow-ups as a list: open ones with a button to clear each, cleared ones with who cleared
 * them and when. `showOrder` adds the PO and supplier (lists across orders).
 */
export function FollowUpList({
  followUps,
  showOrder = false,
  empty = "Nothing to follow up with the supplier.",
}: {
  readonly followUps: ReadonlyArray<PurchaseFollowUp>;
  readonly showOrder?: boolean;
  readonly empty?: string;
}) {
  const [clearing, setClearing] = useState<PurchaseFollowUp | null>(null);
  const canClear = useAccess().canCall("clearPurchaseFollowUp");
  if (followUps.length === 0) {
    return <p className="text-muted-foreground px-5 py-4 text-sm">{empty}</p>;
  }
  return (
    <>
      <ul className="divide-border/70 divide-y" aria-label="Supplier follow-ups">
        {followUps.map((f) => {
          const open = f.clearedAt === null;
          return (
            <li
              key={f.id}
              className={cn("flex items-start gap-3 px-5 py-3", !open && "opacity-70")}
              data-follow-up={f.reason}
            >
              <div
                className={cn(
                  "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg",
                  open ? "bg-warning-soft text-warning-ink" : "bg-success-soft text-success-ink",
                )}
              >
                {open ? <FlagIcon className="size-4" /> : <CheckIcon className="size-4" />}
              </div>
              <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{followUpActionLabels[f.action]}</span>
                  <StatusBadge tone={open ? "warning" : "neutral"}>
                    {reasonLabels[f.reason]} {quantityText(f)}
                  </StatusBadge>
                </div>
                <div className="text-muted-foreground flex flex-wrap gap-x-2 text-xs">
                  {showOrder && (
                    <>
                      <Link
                        to="/purchasing/$poNo"
                        params={{ poNo: String(f.poNo) }}
                        className="hover:text-foreground underline-offset-4 hover:underline"
                      >
                        PO <Code>{f.poNo}</Code>
                      </Link>
                      <span>{f.supplierName}</span>
                    </>
                  )}
                  <span>
                    Line {f.lineNo} · {f.description || f.partNo || "—"}
                  </span>
                  {f.grnNo !== null && (
                    <Link
                      to="/goods-in/$grnNo"
                      params={{ grnNo: String(f.grnNo) }}
                      className="hover:text-foreground underline-offset-4 hover:underline"
                    >
                      GRN {f.grnNo}
                    </Link>
                  )}
                  <span>Raised {formatDate(f.raisedAt)}</span>
                </div>
                {f.note && <div className="text-sm">{f.note}</div>}
                {!open && (
                  <div className="text-muted-foreground text-xs">
                    Cleared by {f.clearedBy ?? "someone no longer on staff"} on{" "}
                    {formatDate(f.clearedAt)}
                    {f.clearNote ? ` · ${f.clearNote}` : ""}
                  </div>
                )}
              </div>
              {open && canClear && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setClearing(f)}
                  aria-label={`Clear: ${followUpActionLabels[f.action]}, line ${f.lineNo}`}
                >
                  Clear
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <Dialog open={clearing !== null} onOpenChange={(o) => !o && setClearing(null)}>
        <DialogContent className="sm:max-w-md">
          {clearing && <ClearFollowUpForm followUp={clearing} onDone={() => setClearing(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ClearFollowUpForm({
  followUp,
  onDone,
}: {
  readonly followUp: PurchaseFollowUp;
  readonly onDone: () => void;
}) {
  const clear = useAtomSet(clearPurchaseFollowUpAtom, { mode: "promiseExit" });
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    setError(null);
    const exit = await clear({
      payload: { id: followUp.id, ...(note.trim() ? { note: note.trim() } : {}) },
      reactivityKeys: [purchasingKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success("Follow-up cleared", {
        description: `PO ${followUp.poNo} line ${followUp.lineNo}`,
      });
      onDone();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Clear follow-up</DialogTitle>
        <DialogDescription>
          {followUpActionLabels[followUp.action]} about PO {followUp.poNo} line {followUp.lineNo} (
          {reasonLabels[followUp.reason].toLowerCase()} {quantityText(followUp)}). Clear it once
          it's resolved; RL One records who cleared it and when.
        </DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="follow-up-note">How it was resolved</FieldLabel>
        <Textarea
          id="follow-up-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Credit note received, or the rest arrives Friday"
        />
        <FieldDescription>Optional.</FieldDescription>
      </Field>
      <FormAlert message={error} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Clear follow-up
        </Button>
      </DialogFooter>
    </form>
  );
}
