import { useAtomSet } from "@effect/atom-react";
import type { DraftDespatch, IsoDate } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { AlertCircleIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { date, qty, todayIso } from "@/lib/format";
import { confirmDraftDespatchAtom, despatchKey } from "@/rpc/despatch";
import { stockKey } from "@/rpc/stock";
import { tripsKey } from "@/rpc/trips";
import { draftLabel } from "./model";

interface PickedLine {
  readonly include: boolean;
  readonly quantity: number | undefined;
  readonly pallets: number | undefined;
}

/**
 * Confirm the draft with what was loaded (PCKt028): quantities and pallets as picked, lines
 * left behind unticked. The server makes the despatch with every check a new despatch gets
 * (stock, over/under allowance, credit stop) and raises its invoice.
 */
export function ConfirmDraftDialog({
  draft,
  open,
  onOpenChange,
}: {
  readonly draft: DraftDespatch;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-[600px]">
        {open && (
          <ConfirmDraftBody
            draft={draft}
            onBusyChange={setBusy}
            onCancel={() => onOpenChange(false)}
            onConfirmed={(despatchNo) => {
              onOpenChange(false);
              void navigate({
                to: "/despatches/$despatchNo",
                params: { despatchNo: String(despatchNo) },
              });
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * What the confirm dialog holds, for a dialog of its own or another's (a planning view's Ship
 * button: Trello card 83).
 */
export function ConfirmDraftBody({
  draft,
  onCancel,
  onConfirmed,
  onBusyChange,
  cancelLabel = "Back",
}: {
  readonly draft: DraftDespatch;
  readonly onCancel: () => void;
  /** The BOL was made: `despatchNo`. */
  readonly onConfirmed: (despatchNo: number) => void;
  /** While the server is asked, the dialog should not close. */
  readonly onBusyChange?: (busy: boolean) => void;
  readonly cancelLabel?: string;
}) {
  const confirm = useAtomSet(confirmDraftDespatchAtom, { mode: "promiseExit" });
  const today = todayIso();
  const idempotencyKey = useMemo(() => crypto.randomUUID(), []);
  const [lines, setLines] = useState<ReadonlyArray<PickedLine>>(() =>
    draft.lines.map((l) => ({
      include: !l.closed,
      quantity: l.quantity,
      pallets: l.palletCount ?? undefined,
    })),
  );
  const [despatchDate, setDespatchDate] = useState<string>(draft.despatchDate);
  const [dateConfirmed, setDateConfirmed] = useState(false);
  const [busy, setBusyState] = useState(false);
  const setBusy = (next: boolean) => {
    setBusyState(next);
    onBusyChange?.(next);
  };
  const [error, setError] = useState<string | null>(null);

  const changed = lines.some(
    (l, i) =>
      !l.include ||
      l.quantity !== draft.lines[i]?.quantity ||
      (l.pallets ?? null) !== (draft.lines[i]?.palletCount ?? null),
  );

  const submit = async () => {
    setError(null);
    const picked = draft.lines.flatMap((line, i) => {
      const entry = lines[i];
      return entry?.include ? [{ line, entry }] : [];
    });
    if (picked.length === 0) {
      setError("Tick at least one line to ship, or cancel the draft.");
      return;
    }
    if (picked.some(({ entry }) => entry.quantity === undefined || entry.quantity <= 0)) {
      setError("Enter a quantity above 0 on every line ticked.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(despatchDate)) {
      setError("Pick the ship date.");
      return;
    }
    if (despatchDate !== today && !dateConfirmed) {
      setError("Tick “Use this date anyway” or set the ship date to today.");
      return;
    }
    setBusy(true);
    const exit = await confirm({
      payload: {
        draftNo: draft.draftNo,
        despatchDate: despatchDate as IsoDate,
        idempotencyKey,
        ...(changed
          ? {
              lines: picked.map(({ line, entry }) => ({
                salesOrderLineId: line.salesOrderLineId,
                quantity: entry.quantity ?? 0,
                ...(entry.pallets === undefined ? {} : { palletCount: entry.pallets }),
              })),
            }
          : {}),
      },
      reactivityKeys: [despatchKey, stockKey, tripsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`BOL ${exit.value.despatchNo} created from ${draftLabel(draft.draftNo)}`, {
        description: exit.value.invoiceNo
          ? `Invoice ${exit.value.invoiceNo} is waiting for accounting to issue.`
          : undefined,
      });
      onConfirmed(exit.value.despatchNo);
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Confirm {draftLabel(draft.draftNo)}</DialogTitle>
        <DialogDescription>
          Enter what was loaded. This makes the BOL, takes the stock off its pallets and raises the
          invoice.
        </DialogDescription>
      </DialogHeader>
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-muted-foreground text-xs">
            <tr className="[&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
              <th className="w-8" />
              <th className="text-left">Line</th>
              <th className="text-right">Drafted</th>
              <th className="w-28 text-right">Loaded</th>
              <th className="w-20 text-right">Pallets</th>
            </tr>
          </thead>
          <tbody>
            {draft.lines.map((line, i) => {
              const entry = lines[i];
              const ref = `${line.orderNo}/${line.lineNo}`;
              const update = (patch: Partial<PickedLine>) =>
                setLines((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch } : p)));
              return (
                <tr key={line.salesOrderLineId} className="border-t [&>td]:px-3 [&>td]:py-2">
                  <td>
                    <Checkbox
                      checked={entry?.include ?? false}
                      disabled={line.closed}
                      onCheckedChange={(v) => update({ include: v === true })}
                      aria-label={`Ship line ${ref}`}
                    />
                  </td>
                  <td>
                    <span className="font-mono text-xs">{ref}</span>{" "}
                    <span className="font-mono text-xs">{line.partNo}</span>
                    <p className="text-muted-foreground max-w-56 truncate text-xs">
                      {line.closed ? "Order line no longer open" : line.description}
                    </p>
                  </td>
                  <td className="text-muted-foreground text-right tabular">{qty(line.quantity)}</td>
                  <td className="text-right">
                    <Input
                      type="number"
                      inputMode="decimal"
                      className="h-8 text-right tabular"
                      aria-label={`Quantity loaded for line ${ref}`}
                      min={0}
                      step="any"
                      disabled={!entry?.include}
                      value={entry?.quantity ?? ""}
                      onChange={(e) =>
                        update({
                          quantity: e.target.value === "" ? undefined : e.target.valueAsNumber,
                        })
                      }
                    />
                  </td>
                  <td className="text-right">
                    <Input
                      type="number"
                      inputMode="numeric"
                      className="h-8 text-right tabular"
                      aria-label={`Pallets for line ${ref}`}
                      min={0}
                      step={1}
                      placeholder="—"
                      disabled={!entry?.include}
                      value={entry?.pallets ?? ""}
                      onChange={(e) =>
                        update({
                          pallets: e.target.value === "" ? undefined : e.target.valueAsNumber,
                        })
                      }
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid gap-2 sm:w-56">
        <Label htmlFor="draft-despatch-date">Ship date</Label>
        <Input
          id="draft-despatch-date"
          type="date"
          value={despatchDate}
          onChange={(e) => {
            setDespatchDate(e.target.value);
            setDateConfirmed(false);
          }}
        />
      </div>
      {despatchDate !== today && despatchDate !== "" && (
        <Label className="bg-warning-soft text-warning-ink rounded-lg px-3.5 py-3 text-sm font-normal">
          <Checkbox checked={dateConfirmed} onCheckedChange={(v) => setDateConfirmed(v === true)} />
          The ship date is not today; the invoice takes the same date. Use {date(despatchDate)}{" "}
          anyway
        </Label>
      )}
      {changed && draft.palletGroups.length > 0 && (
        <p className="text-muted-foreground text-xs">
          The draft's pallet breakdown no longer matches what is loaded, so it is left off.
        </p>
      )}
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
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          {cancelLabel}
        </Button>
        <Button onClick={() => void submit()} disabled={busy}>
          Ship and invoice
        </Button>
      </DialogFooter>
    </div>
  );
}
