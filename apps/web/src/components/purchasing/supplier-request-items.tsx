import {
  MAX_SUPPLIER_REQUEST_ITEMS,
  type SupplierRequest,
  type SupplierRequestItemInput,
  unitChoice,
  unitCount,
} from "@rl-one/domain";
import { parseInches } from "@rl-one/domain/quoting";
import { PlusIcon, XIcon } from "lucide-react";
import { useId } from "react";
import { GradePicker } from "@/components/stock/grade-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { parseQuantityList } from "@/lib/quantity";
import { inchText } from "@/lib/units";

/**
 * A supplier quote request's kit list (OrderlineBOX `PCKt001dk`) as typed: each item an item
 * number or a description (or both), with up to eight quantities of its own.
 */
export interface ItemDraft {
  readonly key: number;
  readonly specNo: string;
  readonly description: string;
  readonly quantities: string;
  /** The unit its quantities are in; each (EAC) for a new item. */
  readonly unitCode: string;
  /** What the supplier's price is to be per. */
  readonly priceUnitCode: string;
  /** Board sheets: a grade and size, for a price a board PO can be raised at. */
  readonly isBoard: boolean;
  /** The grade's material id as text; "" for none chosen. */
  readonly materialId: string;
  /** The sheet in inches, as typed. */
  readonly width: string;
  readonly length: string;
}

/** What a price can be asked per. */
const PRICE_UNITS: ReadonlyArray<readonly [string, string]> = [
  ["EAC", "Each"],
  ["THO", "1,000"],
  ["MSF", "MSF (1,000 ft²)"],
  ["LB", "Pound"],
  ["TON", "Ton"],
  ["LOT", "The lot"],
];
/** Board is asked per area, or per sheet. */
const BOARD_PRICE_UNITS: ReadonlyArray<readonly [string, string]> = [
  ["MSF", "MSF (1,000 ft²)"],
  ["EAC", "Sheet"],
  ["THO", "1,000 sheets"],
  ["LOT", "The lot"],
];

/** Quantities are counted in pieces or sheets, unless the price is by area or weight. */
const quantityUnit = (priceUnitCode: string, isBoard: boolean) =>
  isBoard || ["EAC", "HUN", "THO", "LOT"].includes(priceUnitCode) ? "EAC" : priceUnitCode;

const sixteenths = (text: string): number | null => {
  const inches = parseInches(text);
  return Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : null;
};

/** Up to eight quantities an item. */
const MAX_BREAKS = 8;

let nextKey = 1;
export const blankItem = (): ItemDraft => ({
  key: nextKey++,
  specNo: "",
  description: "",
  quantities: "",
  unitCode: "EAC",
  priceUnitCode: "EAC",
  isBoard: false,
  materialId: "",
  width: "",
  length: "",
});

/** A saved request's items, to edit. */
export const draftsOf = (request: SupplierRequest): Array<ItemDraft> =>
  request.items.map((item) => {
    const breaks = request.breaks.filter((b) => b.itemSeq === item.seq);
    return {
      key: nextKey++,
      specNo: item.specNo ?? "",
      description: item.description,
      quantities: breaks.map((b) => String(b.quantity)).join(", "),
      unitCode: breaks[0]?.unitCode ?? "EAC",
      priceUnitCode: breaks[0]?.priceUnitCode ?? "EAC",
      isBoard: item.board !== null,
      materialId: item.board === null ? "" : String(item.board.materialId),
      width: item.board === null ? "" : inchText(item.board.width16ths),
      length: item.board === null ? "" : inchText(item.board.length16ths),
    };
  });

/** The quantities typed ("1,000, 5,000", "2.5 5" thousand); null when any can't be read. */
const quantitiesOf = (text: string): ReadonlyArray<number> | null => {
  if (text.trim() === "") return [];
  const whole = parseQuantityList(text);
  if (whole) return whole;
  const parts = text
    .trim()
    .split(/\s*[,;]?\s+|\s*\/\s*/)
    .filter((part) => part !== "");
  const values = parts.map((part) => (/^\d+(\.\d+)?$/.test(part) ? Number(part) : 0));
  return values.every((v) => v > 0) ? values : null;
};

/** The items to send, or what is wrong with them. */
export const itemsToSend = (
  drafts: ReadonlyArray<ItemDraft>,
): { readonly items: Array<SupplierRequestItemInput> } | { readonly error: string } => {
  const items: Array<SupplierRequestItemInput> = [];
  for (const [index, draft] of drafts.entries()) {
    const which = drafts.length === 1 ? "" : ` for item ${index + 1}`;
    const specNo = draft.isBoard ? "" : draft.specNo.trim().toUpperCase();
    const description = draft.description.trim();
    const width16ths = draft.isBoard ? sixteenths(draft.width) : null;
    const length16ths = draft.isBoard ? sixteenths(draft.length) : null;
    if (draft.isBoard && draft.materialId === "") {
      return { error: `Choose the board grade${which}.` };
    }
    if (draft.isBoard && (width16ths === null || length16ths === null)) {
      return { error: `Type the sheet's width and length in inches${which}.` };
    }
    if (!draft.isBoard && !specNo && !description) {
      return {
        error:
          drafts.length === 1
            ? "Say what is to be priced."
            : `Say what item ${index + 1} is: an item number or a description.`,
      };
    }
    const quantities = quantitiesOf(draft.quantities);
    if (quantities === null) {
      return {
        error: `“${draft.quantities.trim()}” can't be read as quantities${which}: put a space between them, like 1,000 5,000.`,
      };
    }
    if (quantities.length === 0) return { error: `Enter at least one quantity${which}.` };
    if (quantities.length > MAX_BREAKS) {
      return { error: `Enter at most ${MAX_BREAKS} quantities${which}.` };
    }
    items.push({
      ...(specNo ? { specNo } : {}),
      ...(description ? { description } : {}),
      ...(width16ths !== null && length16ths !== null
        ? { board: { materialId: Number(draft.materialId), width16ths, length16ths } }
        : {}),
      breaks: quantities.map((quantity) => ({
        quantity,
        unitCode: draft.unitCode,
        ...(draft.priceUnitCode === draft.unitCode ? {} : { priceUnitCode: draft.priceUnitCode }),
      })),
    });
  }
  return { items };
};

/** The units to choose from, with the one a saved request has when it is another. */
const unitChoices = (item: ItemDraft) => {
  const units = item.isBoard ? BOARD_PRICE_UNITS : PRICE_UNITS;
  return units.some(([code]) => code === item.priceUnitCode)
    ? units
    : [...units, [item.priceUnitCode, unitChoice(item.priceUnitCode)] as const];
};

/** The rows of the kit list, with a button to add another item. */
export function RequestItemsEditor({
  items,
  onChange,
}: {
  readonly items: ReadonlyArray<ItemDraft>;
  readonly onChange: (items: Array<ItemDraft>) => void;
}) {
  const id = useId();
  const set = (key: number, patch: Partial<ItemDraft>) =>
    onChange(items.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  return (
    <div className="grid gap-3">
      {items.map((item, index) => {
        const field = `${id}-${item.key}`;
        return (
          <fieldset
            key={item.key}
            className={items.length > 1 ? "grid gap-3 rounded-lg border p-3" : "grid gap-3"}
          >
            <legend className={items.length > 1 ? "px-1 text-sm font-medium" : "sr-only"}>
              Item {index + 1}
            </legend>
            {items.length > 1 && (
              <div className="-mt-2 flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove item ${index + 1}`}
                  onClick={() => onChange(items.filter((i) => i.key !== item.key))}
                >
                  <XIcon />
                  Remove
                </Button>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Checkbox
                id={`${field}-board`}
                checked={item.isBoard}
                onCheckedChange={(checked) => {
                  const isBoard = checked === true;
                  const priceUnitCode = isBoard ? "MSF" : "EAC";
                  set(item.key, {
                    isBoard,
                    priceUnitCode,
                    unitCode: quantityUnit(priceUnitCode, isBoard),
                  });
                }}
              />
              <Label htmlFor={`${field}-board`} className="font-normal">
                Board sheets
              </Label>
            </div>
            {item.isBoard && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_7rem_7rem]">
                <div className="col-span-2 grid min-w-0 gap-1.5 sm:col-span-1">
                  <Label htmlFor={`${field}-grade`}>Grade</Label>
                  <GradePicker
                    id={`${field}-grade`}
                    value={item.materialId}
                    onChange={(materialId) => set(item.key, { materialId })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`${field}-width`}>Width (in)</Label>
                  <Input
                    reads="text"
                    id={`${field}-width`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={item.width}
                    onChange={(e) => set(item.key, { width: e.target.value })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`${field}-length`}>Length (in)</Label>
                  <Input
                    reads="text"
                    id={`${field}-length`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={item.length}
                    onChange={(e) => set(item.key, { length: e.target.value })}
                  />
                </div>
              </div>
            )}
            <div className={item.isBoard ? "grid gap-3" : "grid gap-3 sm:grid-cols-[10rem_1fr]"}>
              {!item.isBoard && (
                <div className="grid gap-1.5">
                  <Label htmlFor={`${field}-spec`}>Item number</Label>
                  <Input
                    id={`${field}-spec`}
                    placeholder="Optional"
                    value={item.specNo}
                    onChange={(e) => set(item.key, { specNo: e.target.value })}
                  />
                </div>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor={`${field}-description`}>Description</Label>
                <Input
                  id={`${field}-description`}
                  placeholder={
                    item.isBoard
                      ? "The grade and size, if left blank"
                      : "The item's own, if left blank"
                  }
                  value={item.description}
                  onChange={(e) => set(item.key, { description: e.target.value })}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
              <div className="grid gap-1.5">
                <Label htmlFor={`${field}-quantities`}>
                  Quantities
                  {item.isBoard
                    ? " (sheets)"
                    : item.unitCode !== "EAC"
                      ? ` (${unitCount(item.unitCode)})`
                      : ""}
                </Label>
                <Input
                  id={`${field}-quantities`}
                  placeholder="1000, 5000, 10000"
                  value={item.quantities}
                  onChange={(e) => set(item.key, { quantities: e.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${field}-per`}>Price per</Label>
                <Select
                  value={item.priceUnitCode}
                  onValueChange={(priceUnitCode) =>
                    set(item.key, {
                      priceUnitCode,
                      unitCode: quantityUnit(priceUnitCode, item.isBoard),
                    })
                  }
                >
                  <SelectTrigger id={`${field}-per`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {unitChoices(item).map(([code, name]) => (
                      <SelectItem key={code} value={code}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </fieldset>
        );
      })}
      {items.length < MAX_SUPPLIER_REQUEST_ITEMS && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange([...items, blankItem()])}
          >
            <PlusIcon />
            Add item
          </Button>
        </div>
      )}
    </div>
  );
}
