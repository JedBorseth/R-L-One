import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PartPicker } from "@/components/stock/part-picker";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
      <Field>
        <FieldLabel htmlFor="board-source">Board from</FieldLabel>
        <Select
          value={value.source}
          onValueChange={(source) => onChange({ ...value, source: source as BoardSource })}
        >
          <SelectTrigger id="board-source" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No board yet</SelectItem>
            <SelectItem value="mill">A mill</SelectItem>
            <SelectItem value="stock">Stock sheets</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {value.source === "mill" && (
        <Field>
          <FieldLabel htmlFor="board-grade">Grade and supplier</FieldLabel>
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
        </Field>
      )}
      {value.source === "stock" && (
        <Field>
          <FieldLabel htmlFor="board-part">Stock board</FieldLabel>
          <PartPicker
            id="board-part"
            placeholder="Choose a board part…"
            emptyText="No board parts match. Add them on Inventory."
            value={value.stockBoardPartId ?? 0}
            onChange={(id) => onChange({ ...value, stockBoardPartId: id })}
            parts={boards ?? []}
          />
          <FieldDescription>Sheets in stock are shown at the right.</FieldDescription>
        </Field>
      )}
    </div>
  );
}

/** The board fields to send for `value`: one of the two, the other cleared. */
export const boardPatch = (value: SpecBoard) => ({
  supplierMaterialId: value.source === "mill" ? value.supplierMaterialId : null,
  stockBoardPartId: value.source === "stock" ? value.stockBoardPartId : null,
});
