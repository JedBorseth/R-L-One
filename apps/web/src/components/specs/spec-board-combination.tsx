import { type BoardCombination, cleanCombination, combinationText } from "@rl-one/domain";
import { type ReactNode, useId } from "react";
import { BoardCombinationEditor } from "@/components/estimating/board-combination";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useAccess } from "@/lib/access";
import { useLoaded } from "@/lib/use-loaded";
import { queryIf } from "@/rpc/allowed";
import { materialsAtom, supplierMaterialsAtom } from "@/rpc/estimating";
import type { SpecBoard } from "./spec-board-picker";

/** The item's own combination, or none to use its grade's. */
export interface SpecCombinationValue {
  readonly own: boolean;
  readonly combination: BoardCombination | null;
}

/** What to send: the item's own combination, or null for its grade's. */
export const combinationPatch = (value: SpecCombinationValue) => ({
  boardCombination: value.own ? cleanCombination(value.combination) : null,
});

/**
 * An item's linerboard combination, in its Board section: the board grade's (from Setup ›
 * Board grades) unless the item has its own, for a special board. Its own wins on board
 * purchase orders and the job sheet, and goes with every new version, copy and reorder.
 */
export function SpecBoardCombination({
  board,
  savedBoard,
  savedGradeCombination,
  value,
  onChange,
}: {
  readonly board: SpecBoard;
  /** The board as saved, whose grade's combination is `savedGradeCombination`. */
  readonly savedBoard: SpecBoard;
  readonly savedGradeCombination: BoardCombination | null;
  readonly value: SpecCombinationValue;
  readonly onChange: (next: SpecCombinationValue) => void;
}) {
  const grade = useGradeCombination(board, savedBoard, savedGradeCombination);
  if (board.source === "none") return null;
  return (
    <div className="grid gap-3">
      <RadioGroup
        aria-label="Linerboard combination"
        value={value.own ? "own" : "grade"}
        onValueChange={(v) =>
          onChange({
            own: v === "own",
            // Starts from the grade's, to change what is different.
            combination:
              v === "own" && value.combination === null && grade.combination
                ? grade.combination
                : value.combination,
          })
        }
        className="gap-2"
      >
        <span className="text-sm font-medium">Linerboard combination</span>
        <FromWhere value="grade" label="The board grade's">
          {grade.combination
            ? combinationText(grade.combination)
            : grade.known
              ? "The grade has none: add it on Setup › Board grades, or give the item its own."
              : "As Setup › Board grades has it for the grade."}
        </FromWhere>
        <FromWhere value="own" label="This item's own, for a special board">
          Printed on its board purchase orders and job sheet instead of the grade's.
        </FromWhere>
      </RadioGroup>
      {value.own && (
        <BoardCombinationEditor
          label="The item's combination"
          value={value.combination}
          onChange={(combination) => onChange({ own: true, combination })}
        />
      )}
    </div>
  );
}

function FromWhere({
  value,
  label,
  children,
}: {
  readonly value: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5">
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <Label htmlFor={id} className="grid gap-0.5 font-normal">
        <span>{label}</span>
        <span className="text-muted-foreground text-xs">{children}</span>
      </Label>
    </div>
  );
}

/** The chosen grade's combination: as saved, or looked up when the grade was changed. */
function useGradeCombination(
  board: SpecBoard,
  saved: SpecBoard,
  savedCombination: BoardCombination | null,
): { readonly combination: BoardCombination | null; readonly known: boolean } {
  const { canCall } = useAccess();
  const unchanged =
    board.source === saved.source &&
    (board.source === "mill"
      ? board.supplierMaterialId === saved.supplierMaterialId
      : board.stockBoardPartId === saved.stockBoardPartId);
  const lookUp = !unchanged && board.source === "mill" && board.supplierMaterialId !== null;
  const prices = useLoaded(
    queryIf(lookUp && canCall("listSupplierMaterials"), () => supplierMaterialsAtom({})),
  );
  const materials = useLoaded(
    queryIf(lookUp && canCall("listMaterials"), () => materialsAtom({ includeInactive: true })),
  );
  if (unchanged) return { combination: savedCombination, known: true };
  const materialId = prices?.find((p) => p.id === board.supplierMaterialId)?.materialId;
  const material = materials?.find((m) => m.id === materialId);
  return material
    ? { combination: material.boardCombination, known: true }
    : { combination: null, known: false };
}
