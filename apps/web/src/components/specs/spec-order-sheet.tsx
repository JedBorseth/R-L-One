import { useAtomValue } from "@effect/atom-react";
import {
  checkSheet,
  type OrderLayout,
  orderSheetOf,
  orderSheetsNeeded,
  pressSheetsPerOrderSheet,
  type SheetDims,
  type SheetSizeSetup,
  sheetLimitMissText,
  suggestOrderLayouts,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertTriangleIcon, CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import { sheetSizeSetupAtom } from "@/rpc/sheet-sizes";
import { formatSixteenths } from "./spec-format";

/** The supplier sheet limits and target order sheet, once loaded; null until then. */
export const useSheetSizeSetup = (): SheetSizeSetup | null =>
  AsyncResult.getOrElse(useAtomValue(sheetSizeSetupAtom), () => null);

const sizeText = (sheet: SheetDims) =>
  `${formatSixteenths(sheet.width16ths)} × ${formatSixteenths(sheet.length16ths)}`;

/**
 * The order sheet (Trello card 101): what is bought, holding one or more press sheets across
 * and along, width to width (the board never turns). Suggests layouts near the target (40 × 48
 * or 48 × 40) even when the press sheet could be bought as it is, checks the order sheet against
 * the item's board supplier's limits, and counts the order sheets a quantity needs.
 */
export function OrderSheetPanel({
  press,
  layout,
  onLayout,
  numberUp,
  quantity,
  supplierCode,
}: {
  /** The press sheet; null when it has no size yet. */
  readonly press: SheetDims | null;
  readonly layout: OrderLayout;
  readonly onLayout: (layout: Pick<OrderLayout, "across" | "along">) => void;
  /** Blanks per press sheet. */
  readonly numberUp: number;
  /** The quantity to count sheets for: the item's first quantity break. */
  readonly quantity: number;
  /** The item's board supplier; null when it has none. */
  readonly supplierCode: string | null;
}) {
  const setup = useSheetSizeSetup();
  if (press === null || !(press.width16ths > 0 && press.length16ths > 0)) {
    return (
      <p className="text-muted-foreground text-xs" data-testid="order-sheet">
        The order sheet is worked out once the press sheet has a size.
      </p>
    );
  }
  const limits = setup?.limits ?? [];
  const order = orderSheetOf(press, layout);
  const per = pressSheetsPerOrderSheet(layout);
  const sheets = orderSheetsNeeded(quantity, numberUp, per);
  const check = checkSheet(order, limits, supplierCode);
  const suggestions = setup
    ? suggestOrderLayouts(press, {
        target: { width16ths: setup.targetWidth16ths, length16ths: setup.targetLength16ths },
        trim: { width16ths: layout.trimWidth16ths, length16ths: layout.trimLength16ths },
        limits,
      })
    : [];
  return (
    <div className="grid gap-3 rounded-md border px-3 py-2.5" data-testid="order-sheet">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="text-sm">
          <span className="text-muted-foreground">Order sheet </span>
          <span className="font-medium tabular" data-testid="order-sheet-size">
            {sizeText(order)}
          </span>
          <span className="text-muted-foreground">
            {per > 1
              ? ` · ${layout.across} across × ${layout.along} along, ${per} press sheets each`
              : " · the press sheet, one each"}
          </span>
        </div>
        <div className="text-sm tabular" data-testid="order-sheets-needed">
          {formatInteger(sheets)} order sheets for {formatInteger(quantity)}
          {per > 1 && (
            <span className="text-muted-foreground">
              , cut down to {formatInteger(sheets * per)} press sheets
            </span>
          )}
          <span className="text-muted-foreground"> (no spoilage)</span>
        </div>
      </div>
      {suggestions.length > 0 && (
        <div className="grid gap-1.5">
          <div className="text-muted-foreground text-xs">
            Suggested layouts, aiming for {formatSixteenths(setup?.targetWidth16ths ?? 0)} ×{" "}
            {formatSixteenths(setup?.targetLength16ths ?? 0)} or the other way round. Width stays
            width: the board is never turned.
          </div>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => {
              const current = s.across === layout.across && s.along === layout.along;
              return (
                <Button
                  key={`${s.across}x${s.along}`}
                  type="button"
                  size="sm"
                  variant={current ? "secondary" : "outline"}
                  className="h-7"
                  aria-pressed={current}
                  aria-label={`Use ${s.across} across × ${s.along} along, ${sizeText(s.sheet)}`}
                  onClick={() => onLayout({ across: s.across, along: s.along })}
                >
                  {current && <CheckIcon />}
                  {s.across} × {s.along} → {sizeText(s.sheet)}
                </Button>
              );
            })}
          </div>
        </div>
      )}
      <SupplierCheck check={check} hasLimits={limits.length > 0} supplierCode={supplierCode} />
    </div>
  );
}

function SupplierCheck({
  check,
  hasLimits,
  supplierCode,
}: {
  readonly check: ReturnType<typeof checkSheet>;
  readonly hasLimits: boolean;
  readonly supplierCode: string | null;
}) {
  if (!hasLimits) {
    return (
      <p className="text-muted-foreground text-xs" data-testid="sheet-limit-check">
        No supplier sheet limits yet: add them on Setup › Supplier sheet limits to check this sheet.
      </p>
    );
  }
  const others = check.canMake.map((s) => s.supplierCode).join(", ") || "none";
  const chosen = check.chosen;
  if (chosen && chosen.misses.length > 0) {
    return (
      <div
        role="alert"
        className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400"
        data-testid="sheet-limit-check"
      >
        <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
        <span>
          {chosen.supplierCode} can't make this order sheet:{" "}
          {chosen.misses.map(sheetLimitMissText).join(", ")}. Suppliers that can: {others}.
        </span>
      </div>
    );
  }
  return (
    <p className="text-muted-foreground text-xs" data-testid="sheet-limit-check">
      {chosen
        ? `Within ${chosen.supplierCode}'s sheet limits.`
        : supplierCode
          ? `${supplierCode} has no sheet limits recorded.`
          : "No board supplier chosen."}{" "}
      Suppliers that can make it: {others}.
      {check.cannotMake.length > 0 &&
        ` Can't: ${check.cannotMake
          .map((s) => `${s.supplierCode} (${s.misses.map(sheetLimitMissText).join(", ")})`)
          .join("; ")}.`}
    </p>
  );
}
