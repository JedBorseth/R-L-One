import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Choice } from "@/components/choice";
import { FieldBox } from "@/components/field-box";
import { PartPicker } from "@/components/stock/part-picker";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { supplierMaterialsAtom } from "@/rpc/estimating";
import { partsOfKindAtom } from "@/rpc/stock";

export type BoardSource = "none" | "mill" | "stock";

export interface SpecBoard {
  readonly source: BoardSource;
  /** A grade from one supplier (Setup › Board grades), when the source is a mill. */
  readonly supplierMaterialId: number | null;
  /** A board part held in stock, when the source is stock. */
  readonly stockBoardPartId: number | null;
}

/**
 * A spec's board: a mill grade from a supplier, or sheets from stock. The same searchable
 * chooser the stock screens use for parts; the grades are the supplier prices on Setup ›
 * Board grades, the stock boards the board parts on Stock.
 */
export function SpecBoardPicker({
  value,
  onChange,
}: {
  readonly value: SpecBoard;
  readonly onChange: (next: SpecBoard) => void;
}) {
  const { canCall } = useAccess();
  const grades = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(canCall("listSupplierMaterials") && value.source === "mill", () =>
        supplierMaterialsAtom({}),
      ),
    ),
    () => null,
  );
  const boards = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(canCall("listParts") && value.source === "stock", () => partsOfKindAtom("board")),
    ),
    () => null,
  );

  return (
    <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
      <FieldBox id="board-source" label="Board from">
        <Choice
          value={value.source}
          onChange={(source) => onChange({ ...value, source: source as BoardSource })}
          options={[
            ["none", "No board yet"],
            ["mill", "A mill"],
            ["stock", "Stock sheets"],
          ]}
          id="board-source"
          className="w-full"
        />
      </FieldBox>
      {value.source === "mill" && (
        <FieldBox id="board-grade" label="Grade and supplier">
          <PartPicker
            id="board-grade"
            placeholder="Choose a grade…"
            searchPlaceholder="Search grade or supplier…"
            emptyText="No grade matches. Add supplier prices on Setup › Board grades."
            value={value.supplierMaterialId ?? 0}
            onChange={(id) => onChange({ ...value, supplierMaterialId: id })}
            parts={(grades ?? [])
              .filter((g) => g.active || g.id === value.supplierMaterialId)
              .map((g) => ({
                id: g.id,
                partNo: g.grade,
                description: g.supplierRef
                  ? `${g.supplierCode} · ${g.supplierRef}`
                  : g.supplierCode,
                note: g.supplierCode,
              }))}
          />
        </FieldBox>
      )}
      {value.source === "stock" && (
        <FieldBox
          id="board-part"
          label="Stock board"
          hint="Sheets in stock are shown at the right."
        >
          <PartPicker
            id="board-part"
            placeholder="Choose a board part…"
            emptyText="No board parts match. Add them on Inventory."
            value={value.stockBoardPartId ?? 0}
            onChange={(id) => onChange({ ...value, stockBoardPartId: id })}
            parts={boards ?? []}
          />
        </FieldBox>
      )}
    </div>
  );
}

/** The board fields to send for `value`: one of the two, the other cleared. */
export const boardPatch = (value: SpecBoard) => ({
  supplierMaterialId: value.source === "mill" ? value.supplierMaterialId : null,
  stockBoardPartId: value.source === "stock" ? value.stockBoardPartId : null,
});
