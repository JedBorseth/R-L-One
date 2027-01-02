import { useAtomValue } from "@effect/atom-react";
import { blanksOnSheet, partitionFirstOnSheet, type SpecPartition } from "@rl-one/domain";
import { layoutFitsText, type OverLayout, overLayoutDoubt } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { LayoutGridIcon } from "lucide-react";
import { useState } from "react";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { stockBoardSheetsAtom } from "@/rpc/board-decisions";
import { formatSixteenths } from "./spec-format";

/** The sheet a job of the item runs on, and how the blanks sit on it, sixteenths. */
export interface ProductionSheet {
  readonly blankWidth16ths: number;
  readonly blankLength16ths: number;
  /** The sheet the job runs on: the ordered sheet, else the worked-out one; 0 when unknown. */
  readonly sheetDeckle16ths: number;
  readonly sheetChop16ths: number;
  readonly numberOutDeckle: number;
  readonly numberOutChop: number;
  /** The item runs on its stock board's sheet, whose size is not known here. */
  readonly onStockBoard: boolean;
}

/** What laying the blank out on a sheet sets on the item. */
export interface SheetLayout {
  readonly sheetDeckle16ths: number;
  readonly sheetChop16ths: number;
  readonly numberOutDeckle: number;
  readonly numberOutChop: number;
  /** What is left at the sheet's width and length edges. */
  readonly trimDeckle16ths: number;
  readonly trimChop16ths: number;
  /** A stock size, not one cut to fit; null leaves Custom sheet size as it is. */
  readonly stockSize: boolean | null;
  /** The share of the sheet the blanks take, %. */
  readonly usedPct: number;
}

/**
 * A partition laid out on a sheet: as many whole partitions as it gives, or pieces of its first
 * kind when they are cut apart, which is what its number out counts. A die leaves the rest of the
 * sheet as trim; slotted pieces lie in strips, with no edge trim to keep.
 */
const layOutPartition = (
  p: SpecPartition,
  deckle: number,
  chop: number,
  stockSize: boolean | null,
): SheetLayout | null => {
  const fit = partitionFirstOnSheet(p, deckle / 16, chop / 16);
  if (fit.up < 1) return null;
  const die = p.method === "diecut" ? p.sheets[0] : undefined;
  const trim = (sheet: number, dieIn: number | null | undefined) =>
    dieIn ? Math.max(0, sheet - Math.round(dieIn * 16)) : 0;
  return {
    sheetDeckle16ths: deckle,
    sheetChop16ths: chop,
    numberOutDeckle: fit.turned ? 1 : fit.across,
    numberOutChop: fit.turned ? fit.up : fit.down,
    trimDeckle16ths: trim(deckle, die?.dieWidthIn),
    trimChop16ths: trim(chop, die?.dieLengthIn),
    stockSize,
    usedPct: fit.usedPct,
  };
};

/**
 * The blank laid out on a `deckle` × `chop` sheet, its width across the deckle (scores keep
 * the corrugator direction): as many across and along as fit, the rest trim. A partition's piece
 * list is laid out instead: its blank is one long piece. Null when it does not fit.
 */
export const layOutOnSheet = (
  blankW: number,
  blankL: number,
  deckle: number,
  chop: number,
  stockSize: boolean | null,
  partition: SpecPartition | null = null,
): SheetLayout | null => {
  if (partition) return layOutPartition(partition, deckle, chop, stockSize);
  const fit = blanksOnSheet(blankW, blankL, deckle, chop, false);
  if (!(blankW > 0 && blankL > 0) || fit.across < 1 || fit.down < 1) return null;
  return {
    sheetDeckle16ths: deckle,
    sheetChop16ths: chop,
    numberOutDeckle: fit.across,
    numberOutChop: fit.down,
    trimDeckle16ths: deckle - blankW * fit.across,
    trimChop16ths: chop - blankL * fit.down,
    stockSize,
    usedPct: ((fit.across * fit.down * blankW * blankL) / (deckle * chop)) * 100,
  };
};

/**
 * Plan the sheet the item's jobs run on: a stock sheet size or a typed one with the blanks laid
 * out on it, or a different number out; with the trim, the waste and the sheets a quantity
 * needs. The job sheet, Board to order and board decisions take this sheet and number up.
 */
export function ProductionSheetPlanner({
  sheet,
  over,
  partition,
  quantity,
  onApply,
}: {
  readonly sheet: ProductionSheet;
  /** The number out is more than the sheet gives, as saving asks about it; null when it isn't. */
  readonly over: OverLayout | null;
  /** A partition's pieces: its number out counts them or whole partitions, not blanks. */
  readonly partition: SpecPartition | null;
  /** The quantity to count sheets for at first: the first price break, else 1,000. */
  readonly quantity: number;
  readonly onApply: (layout: SheetLayout) => void;
}) {
  const { canCall } = useAccess();
  const [qty, setQty] = useState(String(quantity));
  const [problem, setProblem] = useState<string | null>(null);
  const up = Math.max(1, sheet.numberOutDeckle * sheet.numberOutChop);
  const known = sheet.sheetDeckle16ths > 0 && sheet.sheetChop16ths > 0;
  const blanks = sheet.blankWidth16ths > 0 && sheet.blankLength16ths > 0;
  const trimW = sheet.sheetDeckle16ths - sheet.blankWidth16ths * sheet.numberOutDeckle;
  const trimL = sheet.sheetChop16ths - sheet.blankLength16ths * sheet.numberOutChop;
  const wastePct =
    known && blanks
      ? (1 -
          (up * sheet.blankWidth16ths * sheet.blankLength16ths) /
            (sheet.sheetDeckle16ths * sheet.sheetChop16ths)) *
        100
      : null;
  const fits = !known || !blanks || (trimW >= 0 && trimL >= 0);
  const count = Math.max(0, Math.round(Number(qty) || 0));
  const sheets = Math.ceil(count / up);

  const layOut = () => {
    const layout = layOutOnSheet(
      sheet.blankWidth16ths,
      sheet.blankLength16ths,
      sheet.sheetDeckle16ths,
      sheet.sheetChop16ths,
      null,
      partition,
    );
    setProblem(
      layout
        ? null
        : partition
          ? "The partition's pieces do not fit on this sheet."
          : "The blank does not fit on this sheet.",
    );
    if (layout) onApply(layout);
  };

  return (
    <div
      className="bg-muted/30 grid min-w-0 gap-2 rounded-lg border px-3 py-2"
      data-testid="production-sheet"
    >
      <span className="text-sm font-medium">Production sheet</span>
      {sheet.onStockBoard && !known ? (
        <p className="text-sm">
          Runs on the stock board's sheet, {sheet.numberOutDeckle} × {sheet.numberOutChop} out.
        </p>
      ) : known ? (
        <dl className="grid gap-0.5 text-sm" data-testid="sheet-figures">
          <Figure label="Sheet">
            {formatSixteenths(sheet.sheetDeckle16ths)} × {formatSixteenths(sheet.sheetChop16ths)}
          </Figure>
          <Figure label="Number up">
            {up} ({sheet.numberOutDeckle} across × {sheet.numberOutChop} along)
          </Figure>
          {blanks && fits && !partition && (
            <>
              <Figure label="Trim">
                {formatSixteenths(trimW)} width · {formatSixteenths(trimL)} length
              </Figure>
              <Figure label="Waste">{(wastePct ?? 0).toFixed(1)}% of the sheet</Figure>
            </>
          )}
          {partition && over && (
            <p role="alert" className="text-destructive">
              {overLayoutDoubt(over)}
            </p>
          )}
          {!partition && !fits && (
            <p role="alert" className="text-destructive">
              The blanks do not fit: {sheet.numberOutDeckle} × {sheet.numberOutChop} blanks need{" "}
              {formatSixteenths(sheet.blankWidth16ths * sheet.numberOutDeckle)} ×{" "}
              {formatSixteenths(sheet.blankLength16ths * sheet.numberOutChop)}.
              {over && ` ${layoutFitsText(over)}.`}
            </p>
          )}
        </dl>
      ) : (
        <p className="text-muted-foreground text-sm">Give the blank a size to plan the sheet.</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex items-center gap-2">
          <Label htmlFor="production-sheet-qty" className="text-xs">
            Sheets for
          </Label>
          <Input
            id="production-sheet-qty"
            inputMode="numeric"
            className="h-7 w-20"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
          />
        </div>
        <p className="text-sm" data-testid="sheets-needed">
          {count > 0 ? `${formatInteger(sheets)} sheets (${up} up, no overs)` : "—"}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {canCall("listStockBoardSheets") && blanks && (
          <StockSheetPicker
            blankW={sheet.blankWidth16ths}
            blankL={sheet.blankLength16ths}
            partition={partition}
            onPick={(layout) => {
              setProblem(null);
              onApply(layout);
            }}
          />
        )}
        {known && blanks && (
          <Button type="button" variant="outline" size="sm" onClick={layOut}>
            <LayoutGridIcon />
            Lay out on this sheet
          </Button>
        )}
      </div>
      <Refusal message={problem} plain />
    </div>
  );
}

function Figure({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex gap-2">
      <dt className="text-muted-foreground w-20 shrink-0">{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

/** Stock board sheet sizes with free stock, each with how many of the blank fit on it. */
function StockSheetPicker({
  blankW,
  blankL,
  partition,
  onPick,
}: {
  readonly blankW: number;
  readonly blankL: number;
  readonly partition: SpecPartition | null;
  readonly onPick: (layout: SheetLayout) => void;
}) {
  const sheets = AsyncResult.getOrElse(useAtomValue(stockBoardSheetsAtom(null)), () => []);
  const options = sheets
    .map((s) => {
      const layout = layOutOnSheet(
        blankW,
        blankL,
        Math.round(s.sheetW * 16),
        Math.round(s.sheetL * 16),
        true,
        partition,
      );
      return { s, layout };
    })
    .filter((o) => o.layout !== null)
    // Least waste first.
    .sort((a, b) => (b.layout?.usedPct ?? 0) - (a.layout?.usedPct ?? 0));
  return (
    <div className="grid min-w-0 flex-1 basis-48 gap-1">
      <Label htmlFor="production-stock-sheet" className="text-xs">
        Run on a stock sheet size
      </Label>
      <Select
        value=""
        onValueChange={(v) => {
          const o = options.find((x) => String(x.s.partId) === v);
          if (o?.layout) onPick(o.layout);
        }}
      >
        <SelectTrigger id="production-stock-sheet" data-adds="" className="h-8 w-full">
          <SelectValue
            placeholder={options.length === 0 ? "No stock sheet fits" : "Choose a stock sheet"}
          />
        </SelectTrigger>
        <SelectContent>
          {options.map(({ s, layout }) => (
            <SelectItem key={s.partId} value={String(s.partId)}>
              {`${s.sheetW}″ × ${s.sheetL}″ · ${s.grade} · ${(layout?.numberOutDeckle ?? 0) * (layout?.numberOutChop ?? 0)} up · ${formatInteger(s.free)} free`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
