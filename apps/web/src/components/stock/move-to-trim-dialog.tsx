import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  materialOptionLabel,
  normalisePoRef,
  poRefText,
  TrimSettings,
  trimBelowCutOff,
} from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney, formatNumber } from "@/lib/format";
import { queryIf } from "@/rpc/allowed";
import { productionKey } from "@/rpc/production";
import {
  boardLotsAtom,
  moveToTrimAtom,
  partsOfKindAtom,
  stockKey,
  stockMaterialsAtom,
  trimSettingsAtom,
} from "@/rpc/stock";
import { FormAlert } from "./form-alert";
import { mutationErrorMessage } from "./rpc-errors";

/** Where the sheets come from: a job's leftovers (the job keeps their cost), or stock board. */
export type TrimFrom =
  | {
      readonly kind: "job";
      readonly woNo: number;
      /** The board part the job ran on; its grade is the one to start from. */
      readonly boardPartId?: number | null;
      /** The POs the job's board came from, to pick from. */
      readonly poRefs?: ReadonlyArray<string | null>;
    }
  | { readonly kind: "stock" };

/** Sheet size typed in inches ("48 1/2", "48.5") as sixteenths; null when unreadable. */
export const inchesTo16ths = (text: string): number | null => {
  const inches = parseInches(text);
  return Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : null;
};

const OLDEST = "oldest";
const UNKNOWN = "unknown";

/**
 * Move to trim: sheets into trim stock at $0 by size and grade, with the PO they were first
 * bought on. Under the cut-off (Board inventory › Trim) it warns and asks to confirm.
 */
export function MoveToTrimDialog({
  from,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly from: TrimFrom | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={from !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-0 overflow-y-auto p-0 sm:max-w-[560px]">
        {from && <MoveToTrimBody from={from} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function MoveToTrimBody({
  from,
  onDone,
}: {
  readonly from: TrimFrom;
  readonly onDone: () => void;
}) {
  const move = useAtomSet(moveToTrimAtom, { mode: "promiseExit" });
  const materials = AsyncResult.getOrElse(useAtomValue(stockMaterialsAtom), () => []);
  const settings = AsyncResult.getOrElse(
    useAtomValue(trimSettingsAtom),
    () => new TrimSettings({ minSheets: 50, minWidth16ths: null, minLength16ths: null }),
  );
  const allBoards = AsyncResult.getOrElse(useAtomValue(partsOfKindAtom("board")), () => []);
  const boards = allBoards.filter((p) => !p.isTrim && p.free > 0);
  const jobGrade =
    from.kind === "job" && from.boardPartId
      ? (allBoards.find((p) => p.id === from.boardPartId)?.materialId ?? null)
      : null;
  const [fromPartId, setFromPartId] = useState("");
  const lots = (
    AsyncResult.getOrElse(
      useAtomValue(queryIf(fromPartId !== "", () => boardLotsAtom({ partId: Number(fromPartId) }))),
      () => null,
    ) ?? []
  ).filter((l) => l.worksOrderNo === null);
  const [fromLot, setFromLot] = useState(OLDEST);
  const [fromQuantity, setFromQuantity] = useState("");
  const [pickedMaterialId, setMaterialId] = useState("");
  const materialId = pickedMaterialId || (jobGrade ? String(jobGrade) : "");
  const [width, setWidth] = useState("");
  const [length, setLength] = useState("");
  const [quantity, setQuantity] = useState("");
  const jobPos = from.kind === "job" ? (from.poRefs ?? []) : [];
  const [poRef, setPoRef] = useState(jobPos.length > 0 ? (jobPos[0] ?? UNKNOWN) : "");
  const [reason, setReason] = useState("");
  const [anyway, setAnyway] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const width16ths = inchesTo16ths(width);
  const length16ths = inchesTo16ths(length);
  const sheets = Number(quantity);
  const below =
    width16ths !== null && length16ths !== null && Number.isInteger(sheets) && sheets > 0
      ? trimBelowCutOff(settings, { quantity: sheets, width16ths, length16ths })
      : [];
  const chosenBoard = boards.find((b) => String(b.id) === fromPartId);
  const chosenLot = lots.find((l) => (l.poRef ?? UNKNOWN) === fromLot);

  const pickBoard = (id: string) => {
    setFromPartId(id);
    setFromLot(OLDEST);
    const board = boards.find((b) => String(b.id) === id);
    if (board?.materialId && materialId === "") setMaterialId(String(board.materialId));
  };

  const save = async () => {
    setError(null);
    if (from.kind === "stock" && !chosenBoard) return setError("Choose the stock board to trim.");
    if (!materialId) return setError("Choose the grade of the trimmed sheets.");
    if (width16ths === null) return setError("Enter the trimmed width in inches, e.g. 40.5.");
    if (length16ths === null) return setError("Enter the trimmed length in inches, e.g. 60.");
    if (!Number.isInteger(sheets) || sheets <= 0) {
      return setError("Enter how many trimmed sheets, a whole number.");
    }
    const taken = fromQuantity.trim() === "" ? undefined : Number(fromQuantity);
    if (taken !== undefined && !(Number.isInteger(taken) && taken > 0)) {
      return setError(
        from.kind === "job"
          ? "Full sheets it was cut from is a whole number above 0."
          : "Sheets of stock board taken is a whole number above 0.",
      );
    }
    if (from.kind === "stock" && reason.trim() === "") {
      return setError("Stock board moved to trim is written off: say why.");
    }
    if (below.length > 0 && !anyway) {
      return setError("Under the cut-off: tick “Track it anyway”, or put it on the trim rack.");
    }
    setSaving(true);
    const exit = await move({
      payload: {
        source: from.kind,
        ...(from.kind === "job" ? { woNo: from.woNo } : {}),
        ...(taken !== undefined ? { fromQuantity: taken } : {}),
        ...(from.kind === "stock" && chosenBoard
          ? {
              fromPartId: chosenBoard.id,
              ...(fromLot !== OLDEST ? { fromPoRef: fromLot === UNKNOWN ? null : fromLot } : {}),
            }
          : {}),
        materialId: Number(materialId),
        width16ths,
        length16ths,
        quantity: sheets,
        // On stock board the PO follows the lot taken unless one is typed.
        ...(from.kind === "job" || poRef.trim() !== "" ? { poRef: normalisePoRef(poRef) } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(below.length > 0 ? { acceptBelowCutOff: true } : {}),
      },
      reactivityKeys: [stockKey, productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      const m = exit.value;
      toast.success(`${formatNumber(m.quantity)} sheets moved to trim at $0`, {
        description: `${m.partNo} · ${poRefText(m.poRef)}${
          m.source === "stock" && m.writeOffValue !== null
            ? ` · ${formatMoney(m.writeOffValue)} written off`
            : ""
        }`,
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
        <DialogTitle>Move to trim</DialogTitle>
        <DialogDescription>
          {from.kind === "job"
            ? `Leftover sheets of job ${from.woNo} go into trim stock at $0. The job keeps the full board cost: this is not a return.`
            : "Stock board taken out to be trimmed goes into trim stock at $0. Its cost is written off, with the reason."}{" "}
          Lots under {formatNumber(settings.minSheets)} sheets go on the trim rack, uncounted.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5 px-6 py-5">
        {from.kind === "stock" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="trim-from-board">Stock board</FieldLabel>
              <Select value={fromPartId} onValueChange={pickBoard}>
                <SelectTrigger id="trim-from-board" className="w-full">
                  <SelectValue placeholder="Choose the board" />
                </SelectTrigger>
                <SelectContent>
                  {boards.map((b) => (
                    <SelectItem key={b.id} value={String(b.id)}>
                      {b.partNo} · {formatNumber(b.free)} free
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="trim-from-lot">From PO</FieldLabel>
              <Select value={fromLot} onValueChange={setFromLot}>
                <SelectTrigger id="trim-from-lot" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={OLDEST}>Oldest PO first</SelectItem>
                  {lots.map((l) => (
                    <SelectItem key={l.poRef ?? UNKNOWN} value={l.poRef ?? UNKNOWN}>
                      {poRefText(l.poRef)} · {formatNumber(l.sheets)} sheets
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="trim-from-qty">Sheets taken</FieldLabel>
              <Input
                id="trim-from-qty"
                inputMode="decimal"
                placeholder={quantity || "Same as trimmed"}
                value={fromQuantity}
                onChange={(e) => setFromQuantity(e.target.value)}
              />
            </Field>
            {chosenLot && (
              <FieldDescription className="sm:col-span-2">
                {formatNumber(chosenLot.sheets)} sheets free on {poRefText(chosenLot.poRef)}.
              </FieldDescription>
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="trim-grade">Grade</FieldLabel>
            <Select value={materialId} onValueChange={setMaterialId}>
              <SelectTrigger id="trim-grade" className="w-full">
                <SelectValue placeholder="Choose the grade" />
              </SelectTrigger>
              <SelectContent>
                {materials.map((m) => (
                  <SelectItem key={m.id} value={String(m.id)}>
                    {materialOptionLabel(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="trim-width">Width (in)</FieldLabel>
            <Input
              id="trim-width"
              inputMode="decimal"
              placeholder="e.g. 40.5"
              value={width}
              onChange={(e) => setWidth(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="trim-length">Length (in)</FieldLabel>
            <Input
              id="trim-length"
              inputMode="decimal"
              placeholder="e.g. 60"
              value={length}
              onChange={(e) => setLength(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="trim-quantity">Trimmed sheets</FieldLabel>
            <Input
              id="trim-quantity"
              inputMode="numeric"
              placeholder="0"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="trim-po">Original PO</FieldLabel>
            {jobPos.length > 1 ? (
              <Select value={poRef} onValueChange={setPoRef}>
                <SelectTrigger id="trim-po" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {jobPos.flatMap((p) =>
                    p === null
                      ? []
                      : [
                          <SelectItem key={p} value={p}>
                            {poRefText(p)}
                          </SelectItem>,
                        ],
                  )}
                  <SelectItem value={UNKNOWN}>PO unknown</SelectItem>
                </SelectContent>
              </Select>
            ) : (
              <Input
                id="trim-po"
                placeholder={
                  from.kind === "stock" ? "From the lot taken" : "From the load tag, or unknown"
                }
                value={poRef}
                onChange={(e) => setPoRef(e.target.value)}
              />
            )}
          </Field>
        </div>
        {below.length > 0 && (
          <div className="border-warning/40 bg-warning/10 grid gap-2 rounded-md border px-3 py-2 text-sm">
            <p>
              {below.join("; ")}. Small lots usually go on the trim rack, uncounted (tick{" "}
              <strong>Used rack trim</strong> on a job that uses some).
            </p>
            <div className="flex items-center gap-2">
              <Checkbox
                id="trim-anyway"
                checked={anyway}
                onCheckedChange={(v) => setAnyway(v === true)}
              />
              <label htmlFor="trim-anyway">Track it anyway</label>
            </div>
          </div>
        )}
        {from.kind === "job" && (
          <Field>
            <FieldLabel htmlFor="trim-from-qty">Cut from (full sheets)</FieldLabel>
            <Input
              id="trim-from-qty"
              inputMode="decimal"
              placeholder={quantity || "Same as trimmed"}
              value={fromQuantity}
              onChange={(e) => setFromQuantity(e.target.value)}
            />
            <FieldDescription>
              The job's unused sheets this came from, when it is not one for one. Reconcile job no
              longer counts them as with the job.
            </FieldDescription>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="trim-reason">
            {from.kind === "stock" ? "Reason (written off)" : "Note (optional)"}
          </FieldLabel>
          <Textarea
            id="trim-reason"
            rows={2}
            placeholder={from.kind === "stock" ? "e.g. Forklift damage, cut down" : ""}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <FormAlert message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Move to trim
        </Button>
      </DialogFooter>
    </form>
  );
}
