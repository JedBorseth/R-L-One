import type { BoardSpec } from "@rl-one/domain";
import { inchesText, type PieceStockSheet, stockSheetFit } from "@rl-one/domain/quoting";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { StockSheetDialog } from "../stock-sheets-card.tsx";
import { LiveLine } from "./boxes/shared.tsx";

/**
 * A laminated piece or layer cut from a stock sheet (docs/quoting.md, "Stock sheets"). Usually
 * its blank is ordered to size, so this is one quiet button until a sheet is chosen.
 */
export function PieceStockSheetField({
  what,
  board,
  blank,
  value,
  onChange,
  readOnly,
}: {
  /** "Outer piece", "Layer 2": names the buttons. */
  readonly what: string;
  readonly board: BoardSpec;
  /** The piece, inches; it keeps its direction on the sheet. */
  readonly blank: { readonly w: number; readonly l: number };
  readonly value: PieceStockSheet | null;
  readonly onChange: (sheet: PieceStockSheet | null) => void;
  readonly readOnly: boolean;
}) {
  const [choosing, setChoosing] = useState(false);
  const fit = value && stockSheetFit(value.w, value.l, [blank], false);
  return (
    <div className="space-y-2 compact:space-y-1">
      {value && fit && (
        <LiveLine>
          Cut from stock sheet{" "}
          <b>
            {inchesText(value.w)} × {inchesText(value.l)}
          </b>
          {fit.fits
            ? `, ${fit.up} up · trim ${fit.trimPct.toFixed(1)}% · ${(100 - fit.trimPct).toFixed(1)}% board used`
            : ": the blank doesn't fit on that sheet."}
        </LiveLine>
      )}
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={value ? "outline" : "ghost"}
            size="sm"
            aria-label={`${value ? "Choose another stock sheet" : "Cut from a stock sheet"}, ${what}`}
            onClick={() => setChoosing(true)}
          >
            {value ? "Choose another…" : "Cut from a stock sheet…"}
          </Button>
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Order the blank instead, ${what}`}
              onClick={() => onChange(null)}
            >
              Order the blank instead
            </Button>
          )}
        </div>
      )}
      <StockSheetDialog
        open={choosing}
        onOpenChange={setChoosing}
        closeLabel="Cancel"
        board={board}
        pieces={[blank]}
        rotate={false}
        readOnly={readOnly}
        onUse={(sheet) => onChange({ w: sheet.sheetW, l: sheet.sheetL })}
      />
    </div>
  );
}
