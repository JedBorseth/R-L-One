import { useAtomValue } from "@effect/atom-react";
import type { BoardSpec, StockSheet } from "@rl-one/domain";
import {
  type HexGrade,
  hexBoardSpec,
  hexGradesOf,
  hexThickness,
  inchesText,
  type StockSheetPiece,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { openedLater } from "@/lib/preloadable";
import { materialsAtom } from "@/rpc/estimating";
import { SelectInput } from "./fields.tsx";

const StockSheetDialog = openedLater(() =>
  import("./stock-sheet-dialog.tsx").then((m) => m.StockSheetDialog),
);

/**
 * Hex (honeycomb) board on a quote (docs/quoting.md, "Hex board"). No supplier's price book
 * lists hex, so instead of the books' choices it has a thickness, from the hex grades on the
 * board list, and the stock sheet it is cut from, whose cost prices it.
 */

/** A quote that can be cut from hex: how its pieces lie on a sheet and what Use writes. */
export interface HexOffer {
  readonly pieces: ReadonlyArray<StockSheetPiece>;
  readonly rotate: boolean;
  /** What doesn't fit a sheet: "Pad", "Blank". */
  readonly what?: string;
  readonly onUse: (sheet: StockSheet) => void;
}

const hexMaterialsAtom = materialsAtom({});

/** The hex boards on the board list. */
const useHexGrades = (): ReadonlyArray<HexGrade> => {
  const result = useAtomValue(hexMaterialsAtom);
  const materials = AsyncResult.isSuccess(result) ? result.value : null;
  return useMemo(() => (materials ? hexGradesOf(materials) : []), [materials]);
};

/** "Hex" beside the flutes; nothing when the board list has no hex grade. */
export function HexButton({
  className,
  onPick,
}: {
  readonly className?: string;
  readonly onPick: (board: BoardSpec) => void;
}) {
  const [first] = useHexGrades();
  if (!first) return null;
  return (
    <button
      type="button"
      title="Hex (honeycomb) board, from stock sheets"
      aria-pressed={false}
      onClick={() => onPick(hexBoardSpec(first.grade, first.liner))}
      className={className}
    >
      Hex
    </button>
  );
}

const keyOf = (g: { readonly grade: string; readonly liner: string }) => `${g.grade}|${g.liner}`;
const textOf = (g: HexGrade) =>
  `${inchesText(g.thickness)}"${g.liner === "kraft" ? "" : ` ${g.liner}`}`;

/** The hex board picked: its thickness, its stock sheet and its price. */
export function HexBoard({
  board,
  offer,
  label,
  price,
  onChange,
  onCorrugated,
}: {
  readonly board: BoardSpec;
  /** Absent where the quote type has no sheet to choose: the thickness and price only. */
  readonly offer?: HexOffer | undefined;
  readonly label?: string | undefined;
  readonly price: ReactNode;
  readonly onChange: (next: BoardSpec) => void;
  /** Back to the price books' boards. */
  readonly onCorrugated: () => void;
}) {
  const listed = useHexGrades();
  const [choosing, setChoosing] = useState(false);
  const thickness = hexThickness(board.grade) ?? 0;
  // The quote's own thickness stays pickable when its grade has left the board list.
  const grades = listed.some((g) => keyOf(g) === keyOf(board))
    ? listed
    : [{ grade: board.grade, liner: board.liner, thickness }, ...listed];
  return (
    <section aria-label="Hex board" className="min-w-0 space-y-2">
      {label && <h4 className="text-muted-foreground text-xs font-medium">{label}</h4>}
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <SelectInput
          label="Hex thickness"
          className="w-36"
          value={keyOf(board)}
          options={grades.map((g) => ({ value: keyOf(g), label: textOf(g) }))}
          onChange={(key) => {
            const g = grades.find((x) => keyOf(x) === key);
            // Another thickness is another sheet, at another cost.
            if (g) onChange(hexBoardSpec(g.grade, g.liner));
          }}
        />
        {offer && (
          <Button variant="outline" size="sm" onClick={() => setChoosing(true)}>
            Choose a hex sheet…
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onCorrugated}>
          Use corrugated board
        </Button>
      </div>
      {price}
      {board.custom && (
        <button
          type="button"
          onClick={() => {
            const { custom: _gone, ...rest } = board;
            onChange(rest);
          }}
          className="text-info-ink min-h-8 text-left text-sm font-medium hover:underline"
        >
          Type a price instead
        </button>
      )}
      {offer && (
        <StockSheetDialog
          open={choosing}
          onOpenChange={setChoosing}
          board={board}
          pieces={offer.pieces}
          rotate={offer.rotate}
          readOnly={false}
          what={offer.what ?? "Blank"}
          onUse={offer.onUse}
        />
      )}
    </section>
  );
}
