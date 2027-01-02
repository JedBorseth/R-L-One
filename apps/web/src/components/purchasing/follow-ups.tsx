import { useAtomSet } from "@effect/atom-react";
import {
  LB_PER_TON,
  type PurchaseFollowUp,
  type PurchaseFollowUpAction,
  type PurchaseFollowUpReason,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { toast } from "sonner";
import { Code, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { AcceptBoardButton } from "@/components/purchasing/set-aside-board";
import { Refusal } from "@/components/refusal";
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
import { purchaseLineText, purchaseUnit } from "@/lib/units";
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
  wrong_goods: "Not what was ordered",
  billed_not_received: "Billed, not received",
};

/** The quantity a follow-up is about, in the line's unit (tons for a roll line). */
const quantityText = (f: PurchaseFollowUp) =>
  f.priceBasis === "per_ton"
    ? formatTons(f.quantity / LB_PER_TON)
    : `${formatNumber(f.quantity)} ${purchaseUnit(f)}`.trim();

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
 * Follow-ups, one row each: open ones with a button to clear each, cleared ones with who cleared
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
  const { canCall } = useAccess();
  const canClear = canCall("clearPurchaseFollowUp");
  if (followUps.length === 0) {
    return <p className="text-muted-foreground px-5 py-4 text-sm">{empty}</p>;
  }
  const columns: ReadonlyArray<Column<PurchaseFollowUp>> = [
    {
      header: "To do",
      manyLines: true,
      className: "min-w-24",
      cell: (f) => <span className="font-medium">{followUpActionLabels[f.action]}</span>,
      sort: (f) => followUpActionLabels[f.action],
    },
    {
      header: "Reason",
      cell: (f) => (
        <StatusBadge tone={f.clearedAt === null ? "warning" : "neutral"}>
          {reasonLabels[f.reason]}
        </StatusBadge>
      ),
      sort: (f) => reasonLabels[f.reason],
    },
    { header: "Quantity", numeric: true, cell: quantityText },
    ...(showOrder
      ? [
          {
            header: "PO",
            cell: (f: PurchaseFollowUp) => <PurchaseOrderLink poNo={f.poNo} />,
            sort: (f: PurchaseFollowUp) => f.poNo,
          },
          {
            header: "Supplier",
            priority: 1 as const,
            cell: (f: PurchaseFollowUp) => <OneLine text={f.supplierName} />,
            sort: (f: PurchaseFollowUp) => f.supplierName,
          },
        ]
      : []),
    { header: "Line", priority: 1, numeric: true, cell: (f) => f.lineNo, sort: (f) => f.lineNo },
    {
      header: "Item",
      priority: 1,
      manyLines: true,
      className: fillColumn,
      cell: (f) => (
        <OneLine fill text={purchaseLineText(f)} className="line-clamp-2 whitespace-normal">
          <span data-words="">{purchaseLineText(f)}</span>
        </OneLine>
      ),
      sort: purchaseLineText,
    },
    {
      header: "GRN",
      priority: 2,
      cell: (f) =>
        f.grnNo === null ? (
          <OneLine />
        ) : (
          <Link
            to="/goods-in/$grnNo"
            params={{ grnNo: String(f.grnNo) }}
            className="underline-offset-4 hover:underline"
          >
            <Code>{f.grnNo}</Code>
          </Link>
        ),
      sort: (f) => f.grnNo,
    },
    {
      header: "Raised",
      priority: 2,
      cell: (f) => formatDate(f.raisedAt),
      sort: (f) => f.raisedAt,
    },
    ...(followUps.some((f) => f.note)
      ? [
          {
            header: "Note",
            cell: (f: PurchaseFollowUp) => f.note || <OneLine />,
          },
        ]
      : []),
    ...(followUps.some((f) => f.clearedAt !== null)
      ? [
          {
            header: "Cleared",
            manyLines: true,
            className: "min-w-32",
            cell: (f: PurchaseFollowUp) =>
              f.clearedAt === null
                ? "—"
                : `${f.clearedBy ?? "Someone no longer on staff"} on ${formatDate(f.clearedAt)}${
                    f.clearNote ? ` · ${f.clearNote}` : ""
                  }`,
            sort: (f: PurchaseFollowUp) => f.clearedAt?.getTime(),
          },
        ]
      : []),
    ...(canCall("acceptReceivedBoard") && followUps.some((f) => f.setAsideSheets > 0)
      ? [
          {
            header: "Set aside",
            cell: (f: PurchaseFollowUp) =>
              f.grnLineId !== null &&
              f.setAsideSheets > 0 && (
                <AcceptBoardButton
                  grnLineId={f.grnLineId}
                  sheets={f.setAsideSheets}
                  note={f.note}
                  poNo={f.poNo}
                />
              ),
          },
        ]
      : []),
    ...(canClear && followUps.some((f) => f.clearedAt === null)
      ? [
          {
            header: "",
            cell: (f: PurchaseFollowUp) =>
              f.clearedAt === null && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setClearing(f)}
                  aria-label={`Clear: ${followUpActionLabels[f.action]}, line ${f.lineNo}`}
                >
                  Clear
                </Button>
              ),
          },
        ]
      : []),
  ];
  return (
    <>
      <div className="px-5 pb-4">
        <DataTable
          rows={followUps}
          columns={columns}
          rowKey={(f) => f.id}
          label="Supplier follow-ups"
          rowProps={(f) => (f.clearedAt === null ? {} : { className: "opacity-70" })}
        />
      </div>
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
      <Refusal message={error} />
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
