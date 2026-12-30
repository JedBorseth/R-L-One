import { useAtomSet } from "@effect/atom-react";
import type { EmptyPalletChange, EmptyPalletSize } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { fillColumn, OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import { movementLabels } from "@/components/stock/model";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import {
  addReusedPalletsAtom,
  emptyPalletHistoryAtom,
  emptyPalletKeys,
  takeOffEmptyPalletsAtom,
} from "@/rpc/empty-pallets";

/** The reasons offered for taking pallets off; staff can type their own. */
export const TAKE_OFF_REASONS = ["Broken", "Used in the warehouse", "Given away"] as const;

/** Add reused pallets, or take broken or used pallets off: one size, a number and a note. */
export type PalletAction = "reuse" | "takeOff";

const titles: Record<PalletAction, string> = {
  reuse: "Add reused pallets",
  takeOff: "Take pallets off",
};

/**
 * Add pallets that board or other deliveries came on and are kept (at no cost), or take broken
 * pallets, or pallets used otherwise, off the count with the reason.
 */
export function PalletActionDialog({
  action,
  sizes,
  initialCode,
  onOpenChange,
}: {
  readonly action: PalletAction | null;
  readonly sizes: ReadonlyArray<EmptyPalletSize>;
  readonly initialCode?: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={action !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        {action !== null && (
          <PalletActionForm
            action={action}
            sizes={sizes.filter((s) => s.stocked && s.active)}
            initialCode={initialCode}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PalletActionForm({
  action,
  sizes,
  initialCode,
  onDone,
}: {
  readonly action: PalletAction;
  readonly sizes: ReadonlyArray<EmptyPalletSize>;
  readonly initialCode: string | undefined;
  readonly onDone: () => void;
}) {
  const id = useId();
  const addReused = useAtomSet(addReusedPalletsAtom, { mode: "promiseExit" });
  const takeOff = useAtomSet(takeOffEmptyPalletsAtom, { mode: "promiseExit" });
  const [code, setCode] = useState(initialCode ?? sizes[0]?.code ?? "");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState<string>(action === "takeOff" ? TAKE_OFF_REASONS[0] : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const size = sizes.find((s) => s.code === code);

  const save = async () => {
    setError(null);
    if (!size) return setError("Choose the pallet size");
    const n = Number(quantity.replace(/,/g, "").trim());
    if (!Number.isInteger(n) || n <= 0) return setError("Enter a whole number of pallets above 0");
    if (action === "takeOff" && reason.trim() === "") return setError("Say why they come off");
    setBusy(true);
    const exit =
      action === "reuse"
        ? await addReused({
            payload: { code, quantity: n, ...(reason.trim() ? { note: reason.trim() } : {}) },
            reactivityKeys: emptyPalletKeys,
          })
        : await takeOff({
            payload: { code, quantity: n, reason: reason.trim() },
            reactivityKeys: emptyPalletKeys,
          });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${exit.value.description}: ${formatInteger(exit.value.onHand)} on hand after ${
          action === "reuse" ? `adding ${n} reused` : `taking off ${n}`
        }`,
      );
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>{titles[action]}</DialogTitle>
        <DialogDescription>
          {action === "reuse"
            ? "Pallets that board or other deliveries came on, kept to use again. They are added at no cost and need no PO."
            : "Broken pallets, or pallets used for anything but finished goods. Booking goods onto pallets takes those off by itself."}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-size`}>Size</Label>
          <Select value={code} onValueChange={setCode}>
            <SelectTrigger id={`${id}-size`} className="w-full">
              <SelectValue placeholder="Choose a size" />
            </SelectTrigger>
            <SelectContent>
              {sizes.map((s) => (
                <SelectItem key={s.code} value={s.code}>
                  {s.description}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {size && (
            <p className="text-muted-foreground text-xs">
              {formatInteger(size.onHand)} on hand now.
            </p>
          )}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-qty`}>Pallets</Label>
          <Input
            id={`${id}-qty`}
            value={quantity}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            onChange={(e) => setQuantity(e.target.value)}
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-reason`}>{action === "reuse" ? "Note" : "Reason"}</Label>
        {action === "takeOff" && (
          <div className="flex flex-wrap gap-1.5">
            {TAKE_OFF_REASONS.map((r) => (
              <Button
                key={r}
                type="button"
                size="sm"
                variant={reason === r ? "default" : "outline"}
                className="h-7"
                onClick={() => setReason(r)}
              >
                {r}
              </Button>
            ))}
          </div>
        )}
        <Input
          id={`${id}-reason`}
          value={reason}
          autoComplete="off"
          placeholder={action === "reuse" ? "Optional, e.g. the board delivery" : "Why"}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || sizes.length === 0}>
          {action === "reuse" ? "Add reused" : "Take off"}
        </Button>
      </DialogFooter>
    </form>
  );
}

const changeColumns: ReadonlyArray<Column<EmptyPalletChange>> = [
  { header: "When", cell: (c) => formatDate(c.at) },
  { header: "What", cell: (c) => movementLabels[c.type] ?? c.type },
  {
    header: "Details",
    cell: (c) => (
      <OneLine fill>{[c.reference, c.reason].filter((t) => t.trim() !== "").join(": ")}</OneLine>
    ),
    className: fillColumn,
    priority: 2,
  },
  { header: "Who", cell: (c) => <OneLine className="max-w-32">{c.byName}</OneLine>, priority: 1 },
  { header: "Was", cell: (c) => formatInteger(c.before), numeric: true },
  { header: "Now", cell: (c) => formatInteger(c.after), numeric: true },
];

/** A stocked size's changes, newest first: counts, pallets used and reused, receipts. */
export function PalletHistoryDialog({
  size,
  onOpenChange,
}: {
  readonly size: EmptyPalletSize | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={size !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[720px]">
        {size && (
          <div className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{`History of ${size.description}`}</DialogTitle>
              <DialogDescription>
                Every change to the count, newest first: who, when, and what it was and is.
              </DialogDescription>
            </DialogHeader>
            <QueryView atom={emptyPalletHistoryAtom(size.code)}>
              {(changes) => (
                <DataTable
                  rows={changes}
                  columns={changeColumns}
                  rowKey={(c) => `${c.at.toISOString()}-${c.type}-${c.reference}`}
                  empty="Nothing has changed this size's count yet."
                />
              )}
            </QueryView>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
