import type { SpecDetail } from "@rl-one/domain";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { PriceInput } from "@/components/price-input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useCustomerCurrency } from "@/lib/customer-currency";
import { formatInteger } from "@/lib/format";
import { foreignTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import { setSpecMinOrderValuesMutation, specsKey } from "@/rpc/specs";

const valuesOf = (spec: SpecDetail) =>
  Object.fromEntries(
    spec.qtyBreaks.map((b) => [
      b.quantity,
      b.minOrderValue === null ? "" : String(b.minOrderValue),
    ]),
  ) as Record<number, string>;

/**
 * The minimum order value of each quantity break (go-live questionnaire Q6). Order entry
 * refuses a line worth less than the minimum of the break it falls in unless someone accepts
 * it. Set in place at any status, like the prices a price increase changes.
 */
export function MinOrderDialog({
  spec,
  open,
  onOpenChange,
}: {
  readonly spec: SpecDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const currency = useCustomerCurrency(spec.customerCode);
  const { run, busy, error, refuse } = useSave(setSpecMinOrderValuesMutation, [specsKey]);
  const [values, setValues] = useState(() => valuesOf(spec));
  const invalid = Object.values(values).some(
    (v) => v.trim() !== "" && !(Number(v) >= 0 && Number.isFinite(Number(v))),
  );

  const change = (next: boolean) => {
    if (busy) return;
    if (next) setValues(valuesOf(spec));
    refuse(null);
    onOpenChange(next);
  };

  const confirm = async () => {
    const saved = await run({
      specNo: spec.specNo,
      versionNo: spec.versionNo,
      minimums: spec.qtyBreaks.map(({ quantity }) => {
        const raw = (values[quantity] ?? "").trim();
        return { quantity, minOrderValue: raw === "" ? null : Number(raw) };
      }),
    });
    if (!saved) return;
    toast.success("Minimum order values saved");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="sm:max-w-md">
        <DialogHead title="Minimum order values">
          The smallest order value (quantity × price) taken at each break. An order line below it
          needs someone to accept it. Leave a break blank for no minimum.
          {spec.currencyCode !== "CAD" &&
            ` In Canadian dollars; a ${spec.currencyCode} order is held to it at its own rate.`}
        </DialogHead>
        <div className="space-y-2">
          {spec.qtyBreaks.map((b) => (
            <div key={b.seq} className="flex items-center justify-between gap-4 text-sm">
              <span className="font-medium">{formatInteger(b.quantity)}+</span>
              <PriceInput
                twin={foreignTwin(currency)}
                decimals={2}
                aria-label={`Minimum order value at ${formatInteger(b.quantity)}`}
                inputMode="decimal"
                className="w-36 text-right"
                placeholder="No minimum"
                value={values[b.quantity] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [b.quantity]: e.target.value }))}
              />
            </div>
          ))}
        </div>
        {error && <p className="text-critical-ink text-sm">{error}</p>}
        <DialogButtons
          quiet
          onCancel={() => change(false)}
          locked={busy}
          save={busy ? "Saving…" : "Save"}
          disabled={busy || invalid}
          onSave={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}
