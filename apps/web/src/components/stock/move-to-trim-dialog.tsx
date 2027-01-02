import { normalisePoRef, poRefText } from "@rl-one/domain";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { useListed } from "@/components/customers/code-choices";
import { DialogFor } from "@/components/dialog-parts";
import { FieldBox, InputField } from "@/components/field-box";
import { FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatMoney, formatNumber } from "@/lib/format";
import { describePart, describeSheets, inchText, parseBoardPartNo } from "@/lib/units";
import { useLoaded } from "@/lib/use-loaded";
import { useSave } from "@/lib/use-save";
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
import { stockErrors } from "./rpc-errors";
import { NoteField, StockForm, useBoxes } from "./stock-form";
import { CutOffWarning, TrimSheetFields, useTrimSheet } from "./trim-fields";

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
  const close = () => onOpenChange(false);
  return (
    <DialogFor
      on={from}
      onClose={close}
      className="max-h-[90vh] gap-0 overflow-y-auto p-0 sm:max-w-[560px]"
    >
      {(chosen) => <MoveToTrimBody from={chosen} onDone={close} />}
    </DialogFor>
  );
}

function MoveToTrimBody({
  from,
  onDone,
}: {
  readonly from: TrimFrom;
  readonly onDone: () => void;
}) {
  const save = useSave(moveToTrimAtom, [stockKey, productionKey], stockErrors);
  const fromStock = from.kind === "stock";
  const allBoards = useListed(partsOfKindAtom("board"));
  const boards = allBoards.filter((p) => !p.isTrim && p.free > 0);
  const jobBoard = fromStock ? undefined : from.board;
  const jobPos = fromStock ? [] : (from.poRefs ?? []);
  const materials = useListed(stockMaterialsAtom);
  const jobGradeName = parseBoardPartNo(jobBoard?.partNo)?.grade;
  const jobGrade =
    (jobBoard?.partId ? allBoards.find((p) => p.id === jobBoard.partId)?.materialId : null) ??
    materials.find((m) => m.grade === jobGradeName)?.id ??
    null;
  const { values, put, box, pick } = useBoxes({
    fromPartId: "",
    fromLot: OLDEST,
    fromQuantity: "",
    materialId: "",
    width: jobBoard?.width16ths ? inchText(jobBoard.width16ths) : "",
    length: jobBoard?.length16ths ? inchText(jobBoard.length16ths) : "",
    quantity: "",
    anyway: false,
    poRef: jobPos.length > 0 ? (jobPos[0] ?? UNKNOWN) : "",
    reason: "",
  });
  const { fromPartId, fromLot, quantity, poRef } = values;
  const lots = (
    useLoaded(queryIf(fromPartId !== "", () => boardLotsAtom({ partId: Number(fromPartId) }))) ?? []
  ).filter((l) => l.worksOrderNo === null);
  const sheet = { ...values, materialId: values.materialId || (jobGrade ? String(jobGrade) : "") };
  const trim = useTrimSheet(sheet);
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
    const board = boards.find((b) => b.id === id);
    put({
      fromPartId: String(id),
      fromLot: OLDEST,
      ...(board?.materialId && sheet.materialId === "" && { materialId: String(board.materialId) }),
    });
  };

  const move = async () => {
    if (fromStock && !chosenBoard) return save.refuse("Choose the stock board to trim.");
    const lot = trim.read("trimmed ");
    if (typeof lot === "string") return save.refuse(lot);
    const taken = values.fromQuantity.trim() === "" ? undefined : Number(values.fromQuantity);
    if (taken !== undefined && !(Number.isInteger(taken) && taken > 0)) {
      return save.refuse(
        fromStock
          ? "Sheets of stock board taken is a whole number above 0."
          : "Full sheets it was cut from is a whole number above 0.",
      );
    }
    const reason = values.reason.trim();
    if (fromStock && reason === "") {
      return save.refuse("Stock board moved to trim is written off: say why.");
    }
    if (trim.cutOffProblem) return save.refuse(trim.cutOffProblem);
    const saved = await save.run({
      source: from.kind,
      ...(!fromStock && { woNo: from.woNo }),
      ...(taken !== undefined && { fromQuantity: taken }),
      ...(fromStock &&
        chosenBoard && {
          fromPartId: chosenBoard.id,
          ...(fromLot !== OLDEST && { fromPoRef: fromLot === UNKNOWN ? null : fromLot }),
        }),
      ...lot,
      // On stock board the PO follows the lot taken unless one is typed.
      ...((!fromStock || poRef.trim() !== "") && { poRef: normalisePoRef(poRef) }),
      ...(reason && { reason }),
      ...trim.accepted,
    });
    if (!saved) return;
    const m = saved.value;
    toast.success(`${formatNumber(m.quantity)} sheets moved to trim at $0`, {
      description: `${describeSheets(m)} · ${poRefText(m.poRef)}${
        m.source === "stock" && m.writeOffValue !== null
          ? ` · ${formatMoney(m.writeOffValue)} written off`
          : ""
      }`,
    });
    onDone();
  };

  return (
    <StockForm
      title="Move to trim"
      hint={`${
        fromStock
          ? "Stock board taken out to be trimmed goes into trim stock at $0. Its cost is written off, with the reason."
          : `Leftover sheets of job ${from.woNo} go into trim stock at $0. The job keeps the full board cost: this is not a return.`
      } Lots under ${formatNumber(trim.minSheets)} sheets go on the trim rack, uncounted.`}
      error={save.error}
      onSave={move}
      onCancel={onDone}
      save="Move to trim"
      disabled={save.busy}
    >
      {fromStock && (
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldBox id="trim-from-board" label="Stock board" className="sm:col-span-2">
            <PartPicker
              id="trim-from-board"
              parts={boardOptions}
              value={Number(fromPartId)}
              onChange={pickBoard}
              placeholder="Choose the board"
              searchPlaceholder="Search size or grade, e.g. 48 x 96…"
              emptyText="No free stock board matches."
            />
          </FieldBox>
          <FieldBox id="trim-from-lot" label="From PO">
            <Choice
              {...pick("fromLot")}
              options={[
                [OLDEST, "Oldest PO first"],
                ...lots.map(
                  (l) =>
                    [
                      l.poRef ?? UNKNOWN,
                      <>
                        {poRefText(l.poRef)} · {formatNumber(l.sheets)} sheets
                      </>,
                    ] as const,
                ),
              ]}
              id="trim-from-lot"
              className="w-full"
            />
          </FieldBox>
          <InputField
            id="trim-from-qty"
            label="Sheets taken"
            inputMode="decimal"
            placeholder={quantity || "Same as trimmed"}
            {...box("fromQuantity")}
          />
          {chosenLot && (
            <FieldDescription className="sm:col-span-2">
              {formatNumber(chosenLot.sheets)} sheets free on {poRefText(chosenLot.poRef)}.
            </FieldDescription>
          )}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TrimSheetFields sheet={sheet} put={put} />
        {(jobBoard?.width16ths ?? null) !== null && (
          <FieldDescription className="sm:col-span-2">
            The job's own sheet to start with: change the size if the leftovers were cut down.
          </FieldDescription>
        )}
        <InputField
          id="trim-quantity"
          label="Trimmed sheets"
          inputMode="numeric"
          placeholder="0"
          {...box("quantity")}
        />
        <FieldBox id="trim-po" label="Original PO">
          {jobPos.length > 1 ? (
            <Choice
              {...pick("poRef")}
              options={[
                ...jobPos.map((p) => p !== null && ([p, poRefText(p)] as const)),
                [UNKNOWN, "PO unknown"],
              ]}
              id="trim-po"
              className="w-full"
            />
          ) : (
            <Input
              id="trim-po"
              placeholder={fromStock ? "From the lot taken" : "From the load tag, or unknown"}
              value={poRef}
              onChange={(e) => put({ poRef: e.target.value })}
            />
          )}
        </FieldBox>
      </div>
      <CutOffWarning
        below={trim.below}
        anyway={values.anyway}
        onAnyway={(anyway) => put({ anyway })}
      />
      {!fromStock && (
        <InputField
          id="trim-from-qty"
          label="Cut from (full sheets)"
          hint="The job's unused sheets this came from, when it is not one for one. Reconcile job no longer counts them as with the job."
          inputMode="decimal"
          placeholder={quantity || "Same as trimmed"}
          {...box("fromQuantity")}
        />
      )}
      <NoteField
        id="trim-reason"
        label={fromStock ? "Reason (written off)" : "Note (optional)"}
        placeholder={fromStock ? "e.g. Forklift damage, cut down" : ""}
        {...box("reason")}
      />
    </StockForm>
  );
}
