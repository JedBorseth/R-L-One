import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { normalisePoRef, poRefText, trimBelowCutOff } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { useSavingDialog } from "@/components/confirm";
import { Refusal } from "@/components/refusal";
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
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/format";
import { describeSheets, sheetSizeText } from "@/lib/units";
import { addTrimLotAtom, stockKey, stockMaterialsAtom } from "@/rpc/stock";
import { mutationErrorMessage } from "./rpc-errors";
import { CutOffWarning, inchesTo16ths, TrimSheetFields, useTrimSettings } from "./trim-fields";

const REASONS = ["Opening count", "Found on floor"];

/**
 * Add trim: sheets that were never on a job or in stock in RL One, into trim stock at $0 with
 * the PO on their load tag and why. Nothing is taken from a job or stock board; sheets RL One
 * already has go through Move to trim, or they would be counted twice.
 */
export function AddTrimDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-0 overflow-y-auto p-0 sm:max-w-[560px]">
        {open && <AddTrimBody onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AddTrimBody({ onDone }: { readonly onDone: () => void }) {
  const add = useAtomSet(addTrimLotAtom, { mode: "promiseExit" });
  const materials = AsyncResult.getOrElse(useAtomValue(stockMaterialsAtom), () => []);
  const settings = useTrimSettings();
  const [materialId, setMaterialId] = useState("");
  const [width, setWidth] = useState("");
  const [length, setLength] = useState("");
  const [quantity, setQuantity] = useState("");
  const [poRef, setPoRef] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [reason, setReason] = useState("");
  const [anyway, setAnyway] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useSavingDialog(saving);

  const width16ths = inchesTo16ths(width);
  const length16ths = inchesTo16ths(length);
  const sheets = Number(quantity);
  const below =
    width16ths !== null && length16ths !== null && Number.isInteger(sheets) && sheets > 0
      ? trimBelowCutOff(settings, { quantity: sheets, width16ths, length16ths })
      : [];
  const grade = materials.find((m) => String(m.id) === materialId)?.grade;

  const save = async () => {
    setError(null);
    if (!materialId) return setError("Choose the grade of the sheets.");
    if (width16ths === null) return setError("Enter the width in inches, e.g. 40.5.");
    if (length16ths === null) return setError("Enter the length in inches, e.g. 60.");
    if (!Number.isInteger(sheets) || sheets <= 0) {
      return setError("Enter how many sheets, a whole number.");
    }
    if (!unknown && poRef.trim() === "") {
      return setError("Enter the PO from the load tag, or tick PO unknown.");
    }
    if (reason.trim() === "") {
      return setError("Say why, such as opening count or found on floor.");
    }
    if (below.length > 0 && !anyway) {
      return setError("Under the cut-off: tick “Track it anyway”, or put it on the trim rack.");
    }
    setSaving(true);
    const exit = await add({
      payload: {
        materialId: Number(materialId),
        width16ths,
        length16ths,
        quantity: sheets,
        poRef: unknown ? null : normalisePoRef(poRef),
        reason: reason.trim(),
        ...(below.length > 0 ? { acceptBelowCutOff: true } : {}),
      },
      reactivityKeys: [stockKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      const m = exit.value;
      toast.success(`${formatNumber(m.quantity)} sheets added to trim at $0`, {
        description: `${describeSheets(m)} · ${poRefText(m.poRef)}`,
      });
      onDone();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Add trim</DialogTitle>
        <DialogDescription>
          For trim that was never on a job or in stock in RL One. It goes into trim stock at $0;
          nothing is taken from a job or stock board. Lots under {formatNumber(settings.minSheets)}{" "}
          sheets go on the trim rack, uncounted.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5 px-6 py-5">
        <p className="bg-muted/40 rounded-md px-3 py-2 text-sm">
          Sheets RL One still has in stock or on a job go through <strong>Move to trim</strong>{" "}
          instead: added here, they would be counted twice.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TrimSheetFields
            materialId={materialId}
            onMaterialId={setMaterialId}
            width={width}
            onWidth={setWidth}
            length={length}
            onLength={setLength}
          />
          {grade && width16ths !== null && length16ths !== null && (
            <p
              className="text-muted-foreground text-sm tabular sm:col-span-2"
              data-testid="add-trim-sheet"
            >
              {grade} · {sheetSizeText(width16ths, length16ths)}
            </p>
          )}
          <Field>
            <FieldLabel htmlFor="add-trim-quantity">Sheets</FieldLabel>
            <Input
              id="add-trim-quantity"
              inputMode="numeric"
              placeholder="0"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="add-trim-po">PO on the load tag</FieldLabel>
            <Input
              id="add-trim-po"
              placeholder={unknown ? "Unknown" : "e.g. 70012"}
              maxLength={40}
              disabled={unknown}
              value={unknown ? "" : poRef}
              onChange={(e) => setPoRef(e.target.value)}
            />
            <div className="flex items-center gap-2 text-sm">
              <Checkbox
                id="add-trim-po-unknown"
                checked={unknown}
                onCheckedChange={(v) => setUnknown(v === true)}
              />
              <label htmlFor="add-trim-po-unknown">PO unknown</label>
            </div>
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="add-trim-reason">Reason</FieldLabel>
            <Input
              id="add-trim-reason"
              list="add-trim-reasons"
              autoComplete="off"
              maxLength={500}
              placeholder="e.g. Opening count, Found on floor"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <datalist id="add-trim-reasons">
              {REASONS.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </Field>
        </div>
        <CutOffWarning below={below} anyway={anyway} onAnyway={setAnyway} />
        <Refusal message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Add trim
        </Button>
      </DialogFooter>
    </form>
  );
}
