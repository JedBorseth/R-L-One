import { useAtomSet } from "@effect/atom-react";
import { PART_PAILS, pailsToQty, surprising, unitCount } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { PencilIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { Refusal } from "@/components/refusal";
import { pailsLabel, pailsText } from "@/components/stock/ink-model";
import { useSure } from "@/components/sure";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { describeExit } from "@/lib/errors";
import { formatDate, formatNumber } from "@/lib/format";
import { countInkAtom, inkKeys } from "@/rpc/ink";

/**
 * Counting ink on the shelf (docs/ink.md, "Counting ink"): on hand as a button that opens a
 * count, in full pails and a part pail for ink bought in pails, and when it was last counted.
 * Saving replaces on hand (`countInk`), so Ink to order's proposal follows at once.
 */

/** What a count needs to know about an ink: an `Ink` or an `InkOrderLine`. */
export interface CountableInk {
  readonly partId: number;
  readonly colour: string;
  readonly unitCode: string;
  readonly pailSize: number;
  /** On hand: every open pallet. */
  readonly physical: number;
  readonly lastCountedAt: Date | null;
  readonly lastCountedByName: string | null;
}

const partPailLabels: Record<number, string> = {
  0: "No part pail",
  0.25: "1/4 pail",
  0.5: "1/2 pail",
  0.75: "3/4 pail",
};

/** Not counted in `days` days, or never. */
export const countDue = (lastCountedAt: Date | null, days: number, now = Date.now()) =>
  lastCountedAt === null || now - lastCountedAt.getTime() > days * 86_400_000;

/** "Counted 12/20/26 by Sam", or "Never counted", flagged when a count is due. */
export function LastCounted({
  ink,
  countDays,
}: {
  readonly ink: CountableInk;
  readonly countDays: number;
}) {
  return (
    <span className="text-muted-foreground flex items-center gap-1.5 text-xs whitespace-nowrap">
      <span>
        {ink.lastCountedAt === null
          ? "Never counted"
          : `Counted ${formatDate(ink.lastCountedAt)}${ink.lastCountedByName ? ` by ${ink.lastCountedByName}` : ""}`}
      </span>
      {countDue(ink.lastCountedAt, countDays) && (
        <StatusBadge tone="warning">Count due</StatusBadge>
      )}
    </span>
  );
}

/** On hand, and its pails beside it, as text. */
function OnHandText({ ink }: { readonly ink: CountableInk }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
      <span>
        {formatNumber(ink.physical)} {unitCount(ink.unitCode, ink.physical)}
      </span>
      {ink.pailSize > 0 && (
        <span className="text-muted-foreground text-xs">
          {pailsLabel(pailsText(ink.physical, ink.pailSize) ?? "0")}
        </span>
      )}
    </span>
  );
}

/**
 * On hand for an ink. With `canCount`, a button that opens the count; otherwise the figure.
 */
export function InkOnHand({
  ink,
  canCount,
}: {
  readonly ink: CountableInk;
  readonly canCount: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!canCount) return <OnHandText ink={ink} />;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto h-auto gap-1.5 px-1.5 py-0.5 font-normal"
          aria-label={`Count ${ink.colour}`}
          title="Count what is on the shelf"
        >
          <OnHandText ink={ink} />
          <PencilIcon className="text-muted-foreground size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        {open && <CountForm ink={ink} onDone={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

/** A typed number of at least 0; NaN when it is not one. */
const numberOf = (text: string) => {
  const t = text.replace(/,/g, "").trim();
  const n = t === "" ? Number.NaN : Number(t);
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
};

function CountForm({ ink, onDone }: { readonly ink: CountableInk; readonly onDone: () => void }) {
  const id = useId();
  const count = useAtomSet(countInkAtom, { mode: "promiseExit" });
  const inPails = ink.pailSize > 0;
  const [as, setAs] = useState<"pails" | "unit">(inPails ? "pails" : "unit");
  const [full, setFull] = useState("");
  const [part, setPart] = useState("0");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sure = useSure();

  const fullPails = full.trim() === "" && Number(part) > 0 ? 0 : numberOf(full);
  const quantity =
    as === "pails"
      ? Number.isInteger(fullPails)
        ? pailsToQty(fullPails + Number(part), ink.pailSize)
        : Number.NaN
      : numberOf(amount);

  const save = async () => {
    setError(null);
    if (Number.isNaN(quantity)) {
      return setError(
        as === "pails"
          ? "Enter the full pails on the shelf (0 or more), and any part pail"
          : `Enter what is on the shelf in ${unitCount(ink.unitCode)}`,
      );
    }
    const doubt = surprising(
      quantity,
      ink.physical,
      (n) => `the ${n} ${unitCount(ink.unitCode)} the books have`,
    );
    if (!sure.ask(doubt)) return;
    setBusy(true);
    const exit = await count({
      payload: {
        partId: ink.partId,
        quantity,
        was: ink.physical,
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: inkKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${ink.colour}: on hand is now ${formatNumber(quantity)} ${unitCount(ink.unitCode, quantity)}`,
      );
      onDone();
    } else {
      setError(describeExit(exit));
    }
  };

  return (
    <form
      className="grid gap-3"
      aria-label={`Count ${ink.colour}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div>
        <div className="font-medium">Count {ink.colour}</div>
        <div className="text-muted-foreground text-xs">
          RL One has {formatNumber(ink.physical)} {unitCount(ink.unitCode, ink.physical)}. What you
          count replaces it.
        </div>
      </div>
      {as === "pails" ? (
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-full`}>Full pails</Label>
            <Input
              id={`${id}-full`}
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              value={full}
              onChange={(e) => setFull(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-part`}>Part pail</Label>
            <Select value={part} onValueChange={setPart}>
              <SelectTrigger id={`${id}-part`} className="w-full" aria-label="Part pail">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PART_PAILS.map((p) => (
                  <SelectItem key={p} value={String(p)}>
                    {partPailLabels[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="text-muted-foreground col-span-2 text-xs" aria-live="polite">
            {Number.isNaN(quantity)
              ? `Pails of ${formatNumber(ink.pailSize)} ${unitCount(ink.unitCode, ink.pailSize)}`
              : `= ${formatNumber(quantity)} ${unitCount(ink.unitCode, quantity)}`}
          </div>
        </div>
      ) : (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-amount`}>On the shelf ({unitCount(ink.unitCode)})</Label>
          <Input
            id={`${id}-amount`}
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      )}
      {inPails && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto justify-start p-0 text-xs"
          onClick={() => setAs(as === "pails" ? "unit" : "pails")}
        >
          {as === "pails"
            ? `Count in ${unitCount(ink.unitCode)} instead`
            : "Count in pails instead"}
        </Button>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-note`}>Note (optional)</Label>
        <Input
          id={`${id}-note`}
          autoComplete="off"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <Refusal message={error} className="px-2 py-1.5 text-xs" />
      {sure.notice}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy}>
          Save count
        </Button>
      </div>
    </form>
  );
}
