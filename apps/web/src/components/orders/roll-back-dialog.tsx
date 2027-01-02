import type { SalesOrderLine } from "@rl-one/domain";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, type DialogProps } from "@/components/dialog-parts";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { usePriceUnits } from "@/hooks/use-price-units";
import { formatInteger } from "@/lib/format";
import { type Save, useSave } from "@/lib/use-save";
import { rollBackOrderLinePricesAtom, salesOrdersKey } from "@/rpc/orders";
import { priceIncreasesKey } from "@/rpc/price-increases";

/**
 * Asks why order lines keep the price from before an increase. Stays open while it saves, and
 * forgets what was typed when it closes.
 */
export function OldPriceDialog({
  open,
  onOpenChange,
  title,
  intro,
  placeholder,
  state,
  save,
  saving,
  disabled,
  onSave,
  children,
}: DialogProps & {
  readonly title: string;
  readonly intro: ReactNode;
  readonly placeholder: string;
  readonly state: Omit<Save<never, unknown>, "run">;
  readonly save: string;
  readonly saving: string;
  readonly disabled: boolean;
  /** Gives undefined when it was refused. */
  readonly onSave: (reason: string) => Promise<unknown>;
  readonly children?: ReactNode;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const close = (next: boolean) => {
    if (state.busy) return;
    if (!next) {
      setReason("");
      state.refuse(null);
    }
    onOpenChange(next);
  };
  const confirm = async () => {
    if (!(await onSave(reason.trim()))) return;
    setReason("");
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHead title={title}>{intro}</DialogHead>
        {children}
        <div className="space-y-1.5">
          <Label htmlFor={id}>Reason</Label>
          <Textarea
            id={id}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={placeholder}
            rows={2}
          />
        </div>
        {state.error && <p className="text-critical-ink text-sm">{state.error}</p>}
        <DialogButtons
          quiet
          onCancel={() => close(false)}
          locked={state.busy}
          save={state.busy ? saving : save}
          disabled={state.busy || reason.trim() === "" || disabled}
          onSave={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Puts order lines back to their price before the customer increase they carry: the exception the
 * owner makes for some orders once an increase is in effect.
 */
export function RollBackDialog({
  lines,
  onDone,
  ...dialog
}: DialogProps & {
  readonly lines: ReadonlyArray<SalesOrderLine>;
  readonly onDone?: () => void;
}) {
  const rollBack = useSave(rollBackOrderLinePricesAtom, [salesOrdersKey, priceIncreasesKey]);
  const { unitPrice } = usePriceUnits();
  const increases = [...new Set(lines.map((l) => l.priceIncreaseName).filter(Boolean))];

  const save = async (reason: string) => {
    const [first, ...rest] = lines;
    if (!first) return;
    const done = await rollBack.run({
      lineIds: [first.id, ...rest.map((l) => l.id)],
      reason,
    });
    if (!done) return;
    toast.success(
      rest.length === 0
        ? `Line ${first.lineNo} of order ${first.orderNo} is back to its old price`
        : `${formatInteger(lines.length)} lines are back to their old prices`,
    );
    onDone?.();
    return done;
  };

  return (
    <OldPriceDialog
      {...dialog}
      title="Roll back to the old price?"
      intro={
        <>
          {increases.length > 0
            ? `Undoes "${increases.join('", "')}" on `
            : "Undoes the increase on "}
          {lines.length === 1 ? "this line" : `these ${formatInteger(lines.length)} lines`} only, as
          an exception. The price list and other orders keep the new prices.
        </>
      }
      placeholder="Why this order keeps the old price"
      state={rollBack}
      save="Roll back"
      saving="Rolling back…"
      disabled={lines.length === 0}
      onSave={save}
    >
      <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
        {lines.map((l) => (
          <li key={l.id} className="flex justify-between gap-3">
            <span>
              Order {l.orderNo} line {l.lineNo} · {l.partNo}
            </span>
            <span className="tabular">
              {l.price === null ? "—" : unitPrice(l.price, l.priceUnitCode, l)} →{" "}
              <strong>
                {l.price === null
                  ? "—"
                  : unitPrice(l.preIncreasePrice ?? l.price, l.priceUnitCode, l)}
              </strong>
            </span>
          </li>
        ))}
      </ul>
    </OldPriceDialog>
  );
}
