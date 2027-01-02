import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  itemNumber,
  partitionEntryDesign,
  partitionPiecesFor,
  type SpecDesignPatch,
  type SpecDetail,
  specChanges,
} from "@rl-one/domain";
import { partitionSetsOnSheet } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { fillsBox } from "@/lib/fills-box";
import { formatInteger } from "@/lib/format";
import { inchText } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { stockBoardSheetsAtom } from "@/rpc/board-decisions";
import { productionKey } from "@/rpc/production";
import { specsKey, updateSpecVersionMutation } from "@/rpc/specs";
import { parseSixteenths, sixteenthsText } from "./spec-format";
import { InPlaceNotice } from "./spec-in-place";

/**
 * Puts a partition's pieces on file without a quote, for an item brought over from the old
 * system: its cells, its size, how many of each piece it takes and the partitions a sheet gives
 * (domain `partitionEntryDesign`). The pieces follow the cells until typed over, and the
 * partitions a sheet are the most that fit it.
 */
export function PartitionEntryDialog({
  spec,
  open,
  onOpenChange,
}: {
  readonly spec: SpecDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Partition pieces</DialogTitle>
          <DialogDescription>
            What the job sheet draws and the board is worked out from. All the pieces of a partition
            are cut from one sheet here; quote the item again when each piece has its own.
          </DialogDescription>
        </DialogHeader>
        {open && <PartitionEntryForm spec={spec} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const whole = (text: string, min: number) => {
  const n = Number(text.trim());
  return text.trim() !== "" && Number.isInteger(n) && n >= min && n <= 1000 ? n : null;
};
const inches = (text: string) => {
  const v = parseSixteenths(text);
  return v !== undefined && v > 0 ? v : null;
};

/** The fields of the item the entry changes, as they are now. */
const before = (spec: SpecDetail, after: SpecDesignPatch): SpecDesignPatch =>
  Object.fromEntries(Object.keys(after).map((k) => [k, spec[k as keyof SpecDesignPatch]]));

function PartitionEntryForm({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const id = useId();
  const { canCall } = useAccess();
  const save = useAtomSet(updateSpecVersionMutation, { mode: "promiseExit" });
  const [seen] = useState(spec.revisions.design);
  const onFile = spec.partitionPieces;
  const long = onFile?.pieces.find((p) => p.key === "long");
  const short = onFile?.pieces.find((p) => p.key === "short");

  const [along, setAlong] = useState(long ? String(long.slots + 1) : "");
  const [across, setAcross] = useState(short ? String(short.slots + 1) : "");
  // With no pieces on file, the old size is most often one cell's: it is offered, not taken.
  const [length, setLength] = useState(onFile ? sixteenthsText(spec.length16ths) : "");
  const [width, setWidth] = useState(onFile ? sixteenthsText(spec.width16ths) : "");
  const [height, setHeight] = useState(sixteenthsText(spec.depth16ths));
  /** Counts typed over the cells' own; "" follows the cells. */
  const [typed, setTyped] = useState({
    longPer: long ? String(long.perUnit) : "",
    longSlots: long ? String(long.slots) : "",
    shortPer: short ? String(short.perUnit) : "",
    shortSlots: short ? String(short.slots) : "",
  });
  const stockSheets = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(spec.stockBoardPartId !== null && canCall("listStockBoardSheets"), () =>
        stockBoardSheetsAtom(null),
      ),
    ),
    () => null,
  );
  const stockSheet = stockSheets?.find((s) => s.partId === spec.stockBoardPartId);
  const [sheetW, setSheetW] = useState<string | null>(null);
  const [sheetL, setSheetL] = useState<string | null>(null);
  const [perSheet, setPerSheet] = useState(onFile ? String(onFile.sheets[0]?.up ?? "") : "");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  useDirtyDialog(touched);

  const cellsAlong = whole(along, 2);
  const cellsAcross = whole(across, 2);
  const cells = cellsAlong !== null && cellsAcross !== null ? { cellsAlong, cellsAcross } : null;
  const own = cells ? partitionPiecesFor(cells.cellsAlong, cells.cellsAcross) : null;
  const countOf = (text: string, follows: number | undefined, min: number) =>
    text.trim() === "" ? (follows ?? null) : whole(text, min);
  const longPer = countOf(typed.longPer, own?.long.perPartition, 1);
  const longSlots = countOf(typed.longSlots, own?.long.slots, 0);
  const shortPer = countOf(typed.shortPer, own?.short.perPartition, 1);
  const shortSlots = countOf(typed.shortSlots, own?.short.slots, 0);

  const L = inches(length);
  const W = inches(width);
  const H = inches(height);
  const sheetWText =
    sheetW ?? sixteenthsText(spec.sheetDeckle16ths || Math.round((stockSheet?.sheetW ?? 0) * 16));
  const sheetLText =
    sheetL ?? sixteenthsText(spec.sheetChop16ths || Math.round((stockSheet?.sheetL ?? 0) * 16));
  const SW = inches(sheetWText);
  const SL = inches(sheetLText);

  const nest = (runs?: ReadonlyArray<"length" | "width">) =>
    L && W && H && SW && SL && longPer && shortPer
      ? partitionSetsOnSheet(
          { h: H / 16, longL: L / 16, longN: longPer, shortL: W / 16, shortN: shortPer },
          SW / 16,
          SL / 16,
          0,
          runs,
        ).sets
      : null;
  const most = nest();
  // Strips run along the sheet unless it is too narrow for one, as every sheet count has them.
  const usual = nest(["length"]) || most;
  const sets = perSheet.trim() === "" ? usual : whole(perSheet, 1);

  /** The old size as one cell's, times the cells. */
  const fromCell =
    !onFile && cells && spec.length16ths > 0 && spec.width16ths > 0
      ? {
          length: spec.length16ths * cells.cellsAlong,
          width: spec.width16ths * cells.cellsAcross,
        }
      : null;

  const problem =
    cells === null
      ? "Enter the cells each way, at least 2."
      : L === null || W === null || H === null
        ? "Enter the whole partition's length, width and height."
        : longPer === null || longSlots === null || shortPer === null || shortSlots === null
          ? "Enter whole numbers for the pieces and their slots."
          : SW === null || SL === null
            ? "Enter the sheet the pieces are cut from."
            : most === 0
              ? "Not even one whole partition fits that sheet: check the sizes, or quote the item with each piece on its own sheet."
              : sets === null
                ? "Enter how many whole partitions a sheet gives."
                : most !== null && sets > most
                  ? `Only ${formatInteger(most)} whole ${most === 1 ? "partition fits" : "partitions fit"} that sheet.`
                  : null;

  const design =
    problem === null
      ? partitionEntryDesign({
          cellsAlong: cells!.cellsAlong,
          cellsAcross: cells!.cellsAcross,
          length16ths: L!,
          width16ths: W!,
          height16ths: H!,
          long: { perPartition: longPer!, slots: longSlots! },
          short: { perPartition: shortPer!, slots: shortSlots! },
          method: spec.dieCut ? "diecut" : "slotted",
          sheetWidth16ths: SW!,
          sheetLength16ths: SL!,
          partitionsPerSheet: sets!,
          stock: spec.stockBoardPartId !== null,
        })
      : null;
  const changes = design ? specChanges(before(spec, design), design) : null;
  const asks = spec.inUse.ordered && changes !== null && changes.asks.length > 0;
  const quantity = spec.qtyBreaks[0]?.quantity ?? 0;

  const submit = async () => {
    if (design === null) {
      setError(problem);
      return;
    }
    if (asks && reason.trim() === "") {
      setError("Give a reason: the item has been ordered.");
      return;
    }
    setPending(true);
    setError(null);
    const exit = await save({
      payload: {
        specNo: spec.specNo,
        versionNo: spec.versionNo,
        seen,
        ...(asks ? { reason: reason.trim() } : {}),
        ...design,
      },
      reactivityKeys: [specsKey, productionKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Pieces saved on ${itemNumber(spec.specNo, spec.versionNo)}`);
      onDone();
    } else setError(describeExit(exit));
  };

  const count = (key: keyof typeof typed, label: string, follows: number | undefined) => (
    <Input
      aria-label={label}
      inputMode="numeric"
      autoComplete="off"
      className="w-20 text-right tabular"
      placeholder={follows === undefined ? "" : String(follows)}
      value={typed[key]}
      onChange={(e) => setTyped((t) => ({ ...t, [key]: e.target.value }))}
    />
  );
  const field = (
    key: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    placeholder?: string,
  ) => (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={`${id}-${key}`}>{label}</Label>
      <Input
        id={`${id}-${key}`}
        inputMode="decimal"
        autoComplete="off"
        className="tabular"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
  const pieceSize = (l: number | null) =>
    H !== null && l !== null ? `${inchText(H)} × ${inchText(l)}″` : "—";

  return (
    <form
      noValidate
      className="grid gap-5"
      onInput={() => setTouched(true)}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-5">
        {field("along", "Cells along", along, setAlong)}
        {field("across", "Cells across", across, setAcross)}
        {field("length", "Length (in)", length, setLength)}
        {field("width", "Width (in)", width, setWidth)}
        {field("height", "Height (in)", height, setHeight)}
        <p className="text-muted-foreground col-span-full text-xs">
          The size is the whole partition's.
          {fromCell && cells && (
            <>
              {" "}
              The item says {inchText(spec.length16ths)} × {inchText(spec.width16ths)}″. If that is
              one cell, {cells.cellsAlong} × {cells.cellsAcross} of them are{" "}
              {inchText(fromCell.length)} × {inchText(fromCell.width)}″ before the board's
              thickness.{" "}
              <button
                type="button"
                className="text-brand font-medium underline-offset-4 hover:underline"
                {...fillsBox}
                onClick={() => {
                  setLength(sixteenthsText(fromCell.length));
                  setWidth(sixteenthsText(fromCell.width));
                }}
              >
                Use that size
              </button>
            </>
          )}
        </p>
      </div>

      <table className="w-full text-sm" aria-label="Pieces">
        <thead className="text-muted-foreground text-left text-xs">
          <tr>
            <th className="pb-1 font-medium">Piece</th>
            <th className="pb-1 font-medium">Size (H × L)</th>
            <th className="pb-1 font-medium">Per partition</th>
            <th className="pb-1 font-medium">Slots</th>
          </tr>
        </thead>
        <tbody className="[&_td]:py-1">
          <tr>
            <td>Long pieces</td>
            <td className="tabular">{pieceSize(L)}</td>
            <td>{count("longPer", "Long pieces per partition", own?.long.perPartition)}</td>
            <td>{count("longSlots", "Slots in a long piece", own?.long.slots)}</td>
          </tr>
          <tr>
            <td>Short pieces</td>
            <td className="tabular">{pieceSize(W)}</td>
            <td>{count("shortPer", "Short pieces per partition", own?.short.perPartition)}</td>
            <td>{count("shortSlots", "Slots in a short piece", own?.short.slots)}</td>
          </tr>
        </tbody>
      </table>

      <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
        {field("sheet-width", "Sheet width (in)", sheetWText, setSheetW)}
        {field("sheet-length", "Sheet length (in)", sheetLText, setSheetL)}
        {field(
          "per-sheet",
          "Partitions a sheet",
          perSheet,
          setPerSheet,
          usual === null ? undefined : String(usual),
        )}
        {problem === null && sets !== null && quantity > 0 && (
          <p className="text-muted-foreground col-span-full text-xs">
            {formatInteger(quantity)} partitions take {formatInteger(Math.ceil(quantity / sets))}{" "}
            sheets.
          </p>
        )}
      </div>

      {asks && changes && (
        <InPlaceNotice
          spec={spec}
          changes={changes}
          reason={reason}
          onReason={setReason}
          onNewVersion={null}
        />
      )}
      <Refusal message={error} plain />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save pieces"}
        </Button>
      </DialogFooter>
    </form>
  );
}
