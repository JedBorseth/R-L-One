import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { normalisePoRef, poRefText, trimBelowCutOff } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { toast } from "sonner";
import { Refusal } from "@/components/refusal";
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
import { describePart, describeSheets, inchText, parseBoardPartNo } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { productionKey } from "@/rpc/production";
import {
  boardLotsAtom,
  moveToTrimAtom,
  partsOfKindAtom,
  stockKey,
  stockMaterialsAtom,
} from "@/rpc/stock";
import { PartPicker } from "./part-picker";
import { mutationErrorMessage } from "./rpc-errors";
import { CutOffWarning, inchesTo16ths, TrimSheetFields, useTrimSettings } from "./trim-fields";

export interface JobTrimBoard {
  readonly partId: number | null;
  readonly partNo: string | null;
  readonly width16ths: number | null;
  readonly length16ths: number | null;
}

/** Where the sheets come from: a job's leftovers (the job keeps their cost), or stock board. */
export type TrimFrom =
  | {
      readonly kind: "job";
      readonly woNo: number;
      /**
       * The sheet the job ran on (the board issued to it, else its item's): its grade and size
       * are the ones to start from.
       */
      readonly board?: JobTrimBoard;
      /** The POs the job's board came from, to pick from. */
      readonly poRefs?: ReadonlyArray<string | null>;
    }
  | { readonly kind: "stock" };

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
  const settings = useTrimSettings();
  const allBoards = AsyncResult.getOrElse(useAtomValue(partsOfKindAtom("board")), () => []);
  const boards = allBoards.filter((p) => !p.isTrim && p.free > 0);
  const jobBoard = from.kind === "job" ? from.board : undefined;
  const materials = AsyncResult.getOrElse(useAtomValue(stockMaterialsAtom), () => []);
  const jobGradeName = parseBoardPartNo(jobBoard?.partNo)?.grade;
  const jobGrade =
    (jobBoard?.partId ? allBoards.find((p) => p.id === jobBoard.partId)?.materialId : null) ??
    materials.find((m) => m.grade === jobGradeName)?.id ??
    null;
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
  const [width, setWidth] = useState(jobBoard?.width16ths ? inchText(jobBoard.width16ths) : "");
  const [length, setLength] = useState(jobBoard?.length16ths ? inchText(jobBoard.length16ths) : "");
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

  // By grade and size; the part number is kept only to search by.
  const boardOptions = boards
    .map((b) => ({
      id: b.id,
      partNo: b.partNo,
      grade: b.grade,
      deckle16ths: b.deckle16ths,
      chop16ths: b.chop16ths,
      description: "",
      note: `${formatNumber(b.free)} free`,
    }))
    .sort((a, b) => describePart(a).localeCompare(describePart(b), "en", { numeric: true }));

  const pickBoard = (id: number) => {
    setFromPartId(String(id));
    setFromLot(OLDEST);
    const board = boards.find((b) => b.id === id);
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
        description: `${describeSheets(m)} · ${poRefText(m.poRef)}${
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
              <PartPicker
                id="trim-from-board"
                parts={boardOptions}
                value={Number(fromPartId)}
                onChange={pickBoard}
                placeholder="Choose the board"
                searchPlaceholder="Search size or grade, e.g. 48 x 96…"
                emptyText="No free stock board matches."
              />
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
          <TrimSheetFields
            materialId={materialId}
            onMaterialId={setMaterialId}
            width={width}
            onWidth={setWidth}
            length={length}
            onLength={setLength}
          />
          {from.kind === "job" && (jobBoard?.width16ths ?? null) !== null && (
            <FieldDescription className="sm:col-span-2">
              The job's own sheet to start with: change the size if the leftovers were cut down.
            </FieldDescription>
          )}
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
        <CutOffWarning below={below} anyway={anyway} onAnyway={setAnyway} />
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
        <Refusal message={error} />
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
