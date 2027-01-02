import { LIMITS } from "@rl-one/domain";
import {
  BOX_STYLES,
  type BoxesInputs,
  type BoxesRates,
  boxesRates,
  boxGeometry,
  boxMachineCost,
  boxScoreText,
  boxStockPieces,
  type CalcResult,
  defaultBoxesRates,
  inchesText,
  intText,
  isHexBoard,
  pricesPrint,
  type QuotingContext,
  round16,
  scoreOverrideMismatch,
  stockSheetFit,
  stockSheetOnBox,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { RotateCcwIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { freightText } from "@/components/quotes/editor/facts";
import { Button } from "@/components/ui/button";
import { fillsBox } from "@/lib/fills-box";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BoardPicker } from "../../board-picker.tsx";
import {
  CheckChip,
  FieldRow,
  InchInput,
  InlineField,
  NumberInput,
  QuoteForm,
  QuoteSection,
  Segmented,
  SelectInput,
  SideTick,
  span,
  TextInput,
} from "../../fields.tsx";
import type { HexOffer } from "../../hex-board.tsx";
import { useOverLayout } from "../../over-layout.tsx";
import { StockSheetDialog, StockSheetsCard } from "../../stock-sheets-card.tsx";
import { BoardAndPrice } from "../board-and-price.tsx";
import { withFlag } from "../flags.ts";
import type { QuoteFormProps } from "../form-types.ts";
import { GpField } from "../pricing.tsx";
import { PalletCard } from "./pallet-card.tsx";
import { PrintFields, PrintHelp } from "./print-fields.tsx";
import { EditScoresButton, withoutBlankOverride, withoutScoreOverride } from "./score-editor.tsx";

/**
 * Pieces the box quote forms share (boxes-form.tsx). They edit `BoxesInputs` immutably
 * through `set(patch)` and read live hints from the last calculation's summary.
 */

export type BoxFormProps = QuoteFormProps<BoxesInputs>;
export type SetInputs = (patch: Partial<BoxesInputs>) => void;

export const useSet =
  (inputs: BoxesInputs, onChange: (next: BoxesInputs) => void): SetInputs =>
  (patch) =>
    onChange({ ...inputs, ...patch });

export const ratesFor = (ctx: QuotingContext): BoxesRates => boxesRates(ctx.savedRates("boxes"));

/** A summary line from the last calculation ("Blank (W × L)", "$/MSF", ...). */
export const summary = (result: CalcResult, label: string | RegExp): string | null =>
  result.summary.find((s) => (typeof label === "string" ? s.label === label : label.test(s.label)))
    ?.value ?? null;

/** A muted live line under a group of fields. */
export function LiveLine({ children }: { readonly children: ReactNode }) {
  return (
    <p className="bg-muted/60 rounded-md px-2.5 py-1.5 text-xs leading-relaxed tabular-nums">
      {children}
    </p>
  );
}

/** Inside or outside sizes; switching keeps the same box and shows it the other way. */
export function IdOdSelect({
  inputs,
  set,
  ctx,
  className,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
  readonly className?: string | undefined;
}) {
  return (
    <SelectInput
      label="Sizes are"
      className={className}
      value={inputs.dimsAre}
      options={[
        { value: "ID", label: "Inside (ID)" },
        { value: "OD", label: "Outside (OD)" },
      ]}
      onChange={(to) => {
        if (to === inputs.dimsAre) return;
        const g = boxGeometry(inputs, ratesFor(ctx), ctx.settings, "");
        const d = g.dims
          ? to === "OD"
            ? g.dims.od
            : g.dims.id
          : { L: inputs.L, W: inputs.W, D: inputs.D };
        set({ dimsAre: to, L: round16(d.L), W: round16(d.W), D: round16(d.D) });
      }}
    />
  );
}

/** "C flute allowances: length +0.1875, …": what turns inside sizes into outside ones. */
export function Allowances({
  inputs,
  ctx,
}: {
  readonly inputs: BoxesInputs;
  readonly ctx: QuotingContext;
}) {
  const R = ratesFor(ctx);
  const g = boxGeometry(inputs, R, ctx.settings, "");
  if (!g.dims) return null;
  const a = R.allow[g.dims.flute];
  return (
    <p>
      {g.dims.flute} flute allowances: length +{inchesText(a?.l ?? 0)}, width +
      {inchesText(a?.w ?? 0)}, depth +{inchesText(a?.d ?? 0)} per panel
      {g.blank.kind === "tray" ? "; sides get half the depth allowance" : ""}
      {g.blank.kind === "slotted" && g.blank.panels
        ? `; flaps ${inchesText(g.blank.panels.flap)}`
        : ""}
      .
    </p>
  );
}

/** A box size typed one way round, shown the other: the outside size under an inside one. */
export interface ConvertedSizes {
  readonly word: "Inside" | "Outside";
  readonly L: number;
  readonly W: number;
  readonly D: number;
}

/**
 * The sizes typed, the other way round: outside sizes when they are typed as inside (ID), inside
 * ones when typed as outside (OD). Null when the style has no allowances to convert with.
 */
export const convertedSizes = (inputs: BoxesInputs, ctx: QuotingContext): ConvertedSizes | null => {
  const g = boxGeometry(inputs, ratesFor(ctx), ctx.settings, "");
  if (!g.dims) return null;
  return inputs.dimsAre === "OD"
    ? { word: "Inside", ...g.dims.id }
    : { word: "Outside", ...g.dims.od };
};

/** A converted size in light italic under its input, lined up with the number typed. */
export function ConvertedSize({
  word,
  dimension,
  inches,
}: {
  readonly word: ConvertedSizes["word"];
  readonly dimension: "length" | "width" | "depth";
  readonly inches: number;
}) {
  return (
    <span
      className="block pr-6 text-right font-light italic tabular-nums"
      title={`${word} ${dimension}`}
    >
      <span className="sr-only">
        {word} {dimension}{" "}
      </span>
      {inchesText(inches)}
    </span>
  );
}

/**
 * The sheet to order (the blank) and its mill scores, as the calculation works them out for the
 * sheet order, or as set by hand in the score editor. "Blank" when the sheet ordered is another
 * size or several up. With `onChange`, "Edit scores…" opens the score editor, and a blank size
 * set by hand there has Reset to calculated.
 */
export function SheetAndScores({
  inputs,
  ctx,
  className,
  onChange,
}: {
  readonly inputs: BoxesInputs;
  readonly ctx: QuotingContext;
  readonly className?: string | undefined;
  readonly onChange?: ((next: BoxesInputs) => void) | undefined;
}) {
  const g = boxGeometry(inputs, ratesFor(ctx), ctx.settings, "");
  const sl = g.scores;
  const w = sl ? sl.width : g.blank.w;
  const l = sl ? sl.length : g.blank.l;
  if (!(w > 0 && l > 0)) return null;
  const off = scoreOverrideMismatch(sl);
  return (
    <div className={cn("min-w-0 self-end pb-0.5", className)}>
      {/* One block of text, the editor's links inline, so the row is no taller than the
          fields beside it (a slotted quote fits a 1440 × 900 screen in compact view). */}
      <p className="text-muted-foreground min-w-0 text-xs leading-4 tabular-nums">
        {g.customSheet ? "Blank" : "Sheet"}{" "}
        <b className="text-foreground font-medium">
          {inchesText(w)} × {inchesText(l)} in
        </b>
        {g.blank.manual && (
          <>
            {" · "}
            <span
              className="font-medium text-amber-700 dark:text-amber-400"
              data-testid="manual-sheet-size"
            >
              Manual sheet size, calculated {inchesText(g.blank.manual.w)} ×{" "}
              {inchesText(g.blank.manual.l)}
            </span>
            {onChange && (
              <>
                {" · "}
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto gap-1 p-0 text-xs leading-4 [&_svg:not([class*='size-'])]:size-3.5"
                  onClick={() => onChange(withoutBlankOverride(inputs))}
                >
                  <RotateCcwIcon />
                  Reset to calculated
                </Button>
              </>
            )}
          </>
        )}
        {sl && (
          <>
            <br />
            Mill scores{" "}
            <b className="text-foreground font-medium">
              {sl.corrugator.length > 0 ? `${boxScoreText(sl)} in` : "none"}
            </b>
            {sl.manual && (
              <>
                {" · "}
                <span className="font-medium text-amber-700 dark:text-amber-400">Set by hand</span>
              </>
            )}
            {onChange && (
              <>
                {" · "}
                <EditScoresButton inputs={inputs} onChange={onChange} ctx={ctx} />
                {sl.manual && (
                  <>
                    {" · "}
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto gap-1 p-0 text-xs leading-4 [&_svg:not([class*='size-'])]:size-3.5"
                      onClick={() => onChange(withoutScoreOverride(inputs))}
                    >
                      <RotateCcwIcon />
                      Use worked-out scores
                    </Button>
                  </>
                )}
              </>
            )}
          </>
        )}
      </p>
      {off && (
        <p role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-400">
          {off}
        </p>
      )}
    </div>
  );
}

export function ScoreNote({
  inputs,
  set,
  label,
  placeholder,
  className,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly label: string;
  readonly placeholder: string;
  readonly className?: string | undefined;
}) {
  return (
    <TextInput
      label={label}
      className={className}
      value={inputs.scoreNote}
      placeholder={placeholder}
      onChange={(scoreNote) => set({ scoreNote })}
    />
  );
}

/** What the scores and score notes are for, for a section's help. */
export const SCORES_HELP =
  "Edit scores… opens the score editor: change, add, reorder or reverse the scores worked out from the sizes, or unlock Change sheet size to set the blank's width and length by hand. Score notes go on the sheet order and the job, at no charge.";

/** Board picker and the manual $/MSF. The price in use is beside the prices. */
export function BoardSection({
  inputs,
  onChange,
  set,
  ctx,
  result,
  readOnly,
}: BoxFormProps & { readonly set: SetInputs }) {
  const first = result.columns.find((c) => c.key !== "small") ?? result.columns[0];
  // Pads and die cuts can be cut from hex: a box can't be folded from it.
  const R = ratesFor(ctx);
  const hex: HexOffer | undefined = BOX_STYLES[inputs.style].padSheet
    ? {
        ...boxStockPieces(inputs, R),
        what: inputs.style === "pad" ? "Pad" : "Die",
        onUse: (sheet) => {
          const next = stockSheetOnBox(inputs, sheet, R);
          if (next) set(next);
        },
      }
    : undefined;
  return (
    <QuoteSection
      title="Board"
      hint="grade + upgrades from the price books"
      help={
        <p>
          Your $/MSF prices the board yourself: use it when the books can't price it. Blank takes
          the price book's. Single or double wall boxes follow the board's wall.
          {hex && " Hex is priced at what the stock sheet you choose cost."}
        </p>
      }
      side={
        <>
          <SideTick
            label="Customer supplies the board"
            title="Customer supplies the board: it is not in the price, and the item names none"
            checked={inputs.boardSupplied === true}
            onChange={(on) => onChange(withFlag(inputs, "boardSupplied", on))}
          >
            Customer's board
          </SideTick>
          {(inputs.style === "slotted" || inputs.style === "specialty") && (
            <SideTick
              label="Joined from two sheets"
              title="For a box too big for one sheet: two equal blanks, with two joints to glue"
              checked={inputs.twoSheets === true}
              onChange={(on) => onChange(withFlag(inputs, "twoSheets", on))}
            >
              Two sheets
            </SideTick>
          )}
        </>
      }
    >
      <BoardAndPrice
        price={
          !inputs.board.custom && (
            <NumberInput
              label="Your $/MSF"
              prefix="$"
              allowBlank
              min={0}
              value={inputs.msfOverride}
              placeholder={isHexBoard(inputs.board) ? "" : "book"}
              onChange={(msfOverride) =>
                set({ msfOverride: msfOverride && msfOverride > 0 ? msfOverride : null })
              }
            />
          )
        }
      >
        <BoardPicker
          value={inputs.board}
          onChange={(board) => set({ board })}
          ctx={ctx}
          msf={first?.msf ?? undefined}
          sheet={first?.orderSheets[0]}
          supplied={inputs.boardSupplied === true}
          compact
          readOnly={readOnly}
          hex={hex}
        />
      </BoardAndPrice>
    </QuoteSection>
  );
}

/** Colours, coverage and plates, for a box printed on the Jumbo. */
export function PrintSection({
  inputs,
  set,
  ctx,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
}) {
  const st = BOX_STYLES[inputs.style];
  // A specialty quote saved before its printing could be priced keeps its price until someone
  // asks for it here.
  const unpriced = inputs.style === "specialty" && !pricesPrint(inputs);
  if (st.dieCut || !(pricesPrint(inputs) || unpriced)) return null;
  return (
    <QuoteSection title="Printing" help={<PrintHelp ctx={ctx} />}>
      {unpriced && (
        <CheckChip checked={false} onChange={() => set({ pricedPrint: true })}>
          Price the colours, ink and plates
        </CheckChip>
      )}
      {unpriced ? null : inputs.machines.jumboprint ? (
        <PrintFields inputs={inputs} set={set} ctx={ctx} />
      ) : (
        <p className="text-muted-foreground py-1 text-[13px]">
          Plain. Tick Jumbo printing under Making it to print it.
        </p>
      )}
    </QuoteSection>
  );
}

/** Machine ticks and gluing difficulty; each one's cost shows on hover. */
export function MachinesSection({
  inputs,
  set,
  ctx,
  exclude = [],
  children,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
  /** Machines picked elsewhere (the die cutter). */
  readonly exclude?: ReadonlyArray<string>;
  readonly children?: ReactNode;
}) {
  const R = ratesFor(ctx);
  const st = BOX_STYLES[inputs.style];
  const offered = R.machines.filter(
    (m) =>
      !exclude.includes(m.key) &&
      (st.machineKeys === null || st.machineKeys.includes(m.key) || inputs.machines[m.key]),
  );
  const [showAll, setShowAll] = useState(false);
  const lessUsed = (key: string) => st.lessUsedMachineKeys?.includes(key) ?? false;
  const tick = (key: string, on: boolean) => {
    // One just unticked stays where it was, to be ticked again.
    if (!on && lessUsed(key)) setShowAll(true);
    set({ machines: { ...inputs.machines, [key]: on } });
  };
  const costs = offered.map((m) => {
    const c = boxMachineCost(m, ctx.settings);
    return {
      m,
      rate:
        c.hourly > 0 && m.pcsPerHr > 0
          ? `${unitPriceText(c.perPc)}/${m.basis === "sheet" ? "sheet" : "pc"}`
          : null,
    };
  });
  const shown = costs.filter(({ m }) => showAll || !lessUsed(m.key) || inputs.machines[m.key]);
  const difficulty = inputs.machines.gluing && (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground text-xs font-medium">Gluing difficulty</span>
      <Segmented
        label="Gluing difficulty"
        value={String(inputs.difficulty)}
        options={["1", "2", "3", "4"].map((v) => ({ value: v, label: v }))}
        onChange={(v) => set({ difficulty: Number(v) })}
      />
    </div>
  );
  return (
    <QuoteSection
      title="Making it"
      hint="tick what the job runs on"
      help={
        <ul className="space-y-0.5 tabular-nums">
          {costs.map(({ m, rate }) => (
            <li key={m.key}>
              {m.label}: {rate ?? "no rate"}
            </li>
          ))}
          <li>Gluing difficulty multiplies the gluing cost.</li>
        </ul>
      }
      side={
        showAll || shown.length < costs.length ? (
          <button
            type="button"
            aria-expanded={showAll}
            className="text-muted-foreground hover:text-foreground text-left text-xs leading-4 underline underline-offset-2"
            onClick={() => setShowAll(!showAll)}
          >
            {/* One word on screen: two wrap, and make the row taller than its machines. */}
            {showAll ? "Fewer" : "More"}
            <span className="sr-only"> machines</span>
          </button>
        ) : undefined
      }
    >
      {costs.length === 0 ? (
        difficulty
      ) : (
        <InlineField label="Machines">
          {shown.map(({ m, rate }) => (
            <CheckChip
              key={m.key}
              checked={!!inputs.machines[m.key]}
              title={rate ?? undefined}
              onChange={(on) => tick(m.key, on)}
            >
              {m.label}
              {rate === null && (
                <span className="text-warning-ink text-xs font-normal">no rate</span>
              )}
            </CheckChip>
          ))}
          {difficulty}
        </InlineField>
      )}
      {children}
    </QuoteSection>
  );
}

/**
 * The sheet bought from the supplier (the blank 1 up, or a size and number up typed in), its
 * overs, and the stock sheet small runs are cut from (rl-erp's "actual sheet").
 */
export function OrderSheetSection({
  inputs,
  set,
  ctx,
  readOnly,
  smallRuns = true,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
  readonly readOnly: boolean;
  /** Offer the small-run sheet (every box but pads and die cut). */
  readonly smallRuns?: boolean | undefined;
}) {
  const st = BOX_STYLES[inputs.style];
  const over = useOverLayout();
  const line = inputs.orderSheets[0] ?? { auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null };
  const byLayout = st.padSheet && inputs.padSheet.mode !== "manual";
  const setLine = (patch: Partial<typeof line>) =>
    set({ orderSheets: [{ ...line, ...patch }, ...inputs.orderSheets.slice(1)] });
  const [choosing, setChoosing] = useState(false);
  const R = ratesFor(ctx);
  const onStock = !st.padSheet && !line.auto && line.stock === true;
  const { pieces, rotate } = boxStockPieces(inputs, R);
  const fit = stockSheetFit(line.sheetW, line.sheetL, pieces, rotate);
  const orderAs = (v: "blank" | "stock" | "custom") => {
    const { stock: _was, ...typed } = line;
    const rest = inputs.orderSheets.slice(1);
    if (v === "blank") return set({ orderSheets: [{ ...typed, auto: true, up: 1 }, ...rest] });
    const b = boxGeometry(inputs, R, ctx.settings, "").blank;
    set({
      orderSheets: [
        {
          ...typed,
          auto: false,
          sheetW: line.sheetW > 0 ? line.sheetW : round16(b.w),
          sheetL: line.sheetL > 0 ? line.sheetL : round16(b.l),
          ...(v === "stock" ? { stock: true as const } : {}),
        },
        ...rest,
      ],
    });
    if (v === "stock") setChoosing(true);
  };
  return (
    <QuoteSection
      title="Sheets"
      hint="what you buy from the board supplier"
      help={
        <>
          <p>
            Material per piece = ordered sheet sq ft ÷ number up × waste. Overs only change how many
            sheets you order.
            {byLayout ? " The size and number up follow the sheet layout above." : ""}
          </p>
          {smallRuns && (
            <p>
              Small runs (under the small-run sq ft) are costed on the stock sheet you cut them
              from. Leave it blank to use the blank.
            </p>
          )}
        </>
      }
    >
      <FieldRow>
        {!st.padSheet && (
          <SelectInput
            label="Order as"
            className={span(4)}
            value={line.auto ? "blank" : onStock ? "stock" : "custom"}
            options={[
              { value: "blank", label: "The blank, 1 up" },
              { value: "stock", label: "A stock sheet" },
              { value: "custom", label: "Another size / number up" },
            ]}
            onChange={orderAs}
          />
        )}
        {!line.auto && !byLayout && (
          <>
            <InchInput
              label="Sheet width"
              className={span(3)}
              value={line.sheetW}
              onChange={(sheetW) => setLine({ sheetW })}
            />
            <InchInput
              label="Sheet length"
              className={span(3)}
              value={line.sheetL}
              onChange={(sheetL) => setLine({ sheetL })}
            />
            {onStock ? (
              !readOnly && (
                <div className={cn(span(3), "flex items-end")}>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setChoosing(true)}
                  >
                    Choose from stock…
                  </Button>
                </div>
              )
            ) : (
              <NumberInput
                label="Number up"
                className={span(2)}
                min={1}
                value={line.up}
                whole
                onChange={(v) => setLine({ up: Math.max(1, Math.round(v ?? 1)) })}
                hint={over.at("sheet", line.up)}
              />
            )}
          </>
        )}
        <NumberInput
          label="Overs"
          className={span(2)}
          suffix="%"
          allowBlank
          min={0}
          max={LIMITS.overs}
          value={line.oversPct}
          placeholder={String(ctx.settings.oversPct)}
          onChange={(oversPct) => setLine({ oversPct })}
        />
        {smallRuns && (
          <>
            <NumberInput
              label="Small-run W"
              className={span(2)}
              suffix="in"
              allowBlank
              min={0}
              value={inputs.actualW}
              placeholder="blank"
              onChange={(actualW) => set({ actualW })}
            />
            <NumberInput
              label="Small-run L"
              className={span(2)}
              suffix="in"
              allowBlank
              min={0}
              value={inputs.actualL}
              placeholder="blank"
              onChange={(actualL) => set({ actualL })}
            />
            <NumberInput
              label="Small-run up"
              className={span(2)}
              allowBlank
              min={0}
              value={inputs.perSheet}
              onChange={(perSheet) => set({ perSheet })}
              hint={over.at("small", inputs.perSheet)}
            />
          </>
        )}
      </FieldRow>
      {onStock && (
        <LiveLine>
          {fit.fits ? (
            <>
              <b>{fit.up} up</b> from {inchesText(line.sheetW)} × {inchesText(line.sheetL)} · trim{" "}
              {fit.trimPct.toFixed(1)}% · {(100 - fit.trimPct).toFixed(1)}% board used
            </>
          ) : (
            "The blank doesn't fit on that sheet."
          )}
        </LiveLine>
      )}
      {!st.padSheet && (
        <StockSheetDialog
          open={choosing}
          onOpenChange={setChoosing}
          board={inputs.board}
          pieces={pieces}
          rotate={rotate}
          readOnly={readOnly}
          onUse={(sheet) => {
            const next = stockSheetOnBox(inputs, sheet, R);
            if (next) set({ orderSheets: next.orderSheets });
          }}
        />
      )}
    </QuoteSection>
  );
}

/**
 * Full stock sheets on hand for the board (rl-erp round 21), on Board and costing. Use: pads
 * and die cut cut from that sheet (stock layout); other boxes order it at its number up.
 */
export function BoxStockSheets({ inputs, onChange, ctx, readOnly }: BoxFormProps) {
  const R = ratesFor(ctx);
  const { pieces, rotate } = boxStockPieces(inputs, R);
  // Off a roll there is no sheet to pick.
  if (inputs.rollStock) return null;
  return (
    <StockSheetsCard
      board={inputs.board}
      pieces={pieces}
      rotate={rotate}
      readOnly={readOnly}
      what={inputs.style === "pad" ? "Pad" : "Blank"}
      onUse={(sheet) => {
        const next = stockSheetOnBox(inputs, sheet, R);
        if (next) onChange(next);
      }}
    />
  );
}

/** The quote's gross profit, taken by every break that has none of its own. */
export function BoxPricing({ inputs, onChange, ctx }: BoxFormProps) {
  // New quotes start from the rate table's gross profit, a made-up one until it is set or imported.
  const R = ratesFor(ctx);
  const placeholderGp = R.gpPct === defaultBoxesRates().gpPct && inputs.gpPct === R.gpPct;
  return (
    <GpField
      label="Gross profit, all breaks"
      value={inputs.gpPct}
      onChange={(gpPct) => onChange({ ...inputs, gpPct, gpByCol: {} })}
      note={
        placeholderGp ? (
          <span className="text-warning-ink">
            The {inputs.gpPct}% RL One came with: enter your own on Quoting rates
          </span>
        ) : undefined
      }
    />
  );
}

/** Truck freight, and how the job goes on pallets and trucks. */
export function BoxShipping({ inputs, onChange, ctx, result, readOnly }: BoxFormProps) {
  const set = useSet(inputs, onChange);
  const freight = freightText(result);
  const R = ratesFor(ctx);
  const st = BOX_STYLES[inputs.style];
  const pallet = result.pallet;
  const worked = pallet?.worked ?? 0;
  const typed = inputs.freight.perPallet > 0;
  // Bundles: blank takes the rates' default for how the piece ships (knocked down or flat).
  const typedBundle = inputs.freight.bundleQty ?? null;
  const defaultBundle = (pallet?.folded ? R.bundleQtyFolded : R.bundleQtyFlat) || 0;
  const bundleQty = pallet?.bundleQty ?? 0;
  const offBundles = typed && bundleQty > 0 && pallet !== undefined && pallet.bundles === null;
  const setFreight = (patch: Partial<BoxesInputs["freight"]>) =>
    set({ freight: { ...inputs.freight, ...patch } });
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Freight"
        help={
          <p>
            The cost of a truck, shared over the boxes it carries: each column's quantity, unless
            you type the order quantity to share it over. The customer's copy can show it as a
            delivered price.
          </p>
        }
      >
        <FieldRow>
          <NumberInput
            label="Truck freight"
            className={span(3)}
            prefix="$"
            min={0}
            value={inputs.freight.truck}
            onChange={(v) => setFreight({ truck: v ?? 0 })}
          />
          <NumberInput
            label="Order qty (freight ÷)"
            className={span(3)}
            allowBlank
            min={0}
            value={inputs.freight.orderQty}
            placeholder="each column's"
            onChange={(orderQty) =>
              setFreight({ orderQty: orderQty && orderQty > 0 ? orderQty : null })
            }
          />
          {inputs.freight.truck > 0 && freight !== null && (
            <p className="text-muted-foreground col-span-6 self-end pb-1 text-xs">
              Freight {freight} ({formatMoney(inputs.freight.truck)} a truck).
            </p>
          )}
        </FieldRow>
      </QuoteSection>
      <QuoteSection
        title="Pallet"
        help={
          <p>
            Blank takes the worked-out quantity, and the rates' pallet and stack height. What you
            type is for this job only. With a bundle quantity the worked-out quantity rounds down to
            whole bundles. What a pallet costs the customer is under the prices.
          </p>
        }
      >
        <FieldRow>
          <NumberInput
            label="Qty per pallet"
            className={span(3)}
            allowBlank
            min={0}
            value={typed ? inputs.freight.perPallet : null}
            placeholder={worked > 0 ? `auto ${intText(worked)}` : "auto"}
            onChange={(v) => setFreight({ perPallet: v && v > 0 ? v : 0 })}
            hint={
              typed ? (
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-[11px]"
                  {...fillsBox}
                  onClick={() => setFreight({ perPallet: 0 })}
                >
                  Use the worked-out {worked > 0 ? intText(worked) : "quantity"}
                </Button>
              ) : undefined
            }
          />
          <NumberInput
            label="Bundle qty"
            className={span(3)}
            allowBlank
            min={0}
            value={typedBundle}
            placeholder={defaultBundle > 0 ? String(defaultBundle) : "none"}
            whole
            onChange={(v) =>
              setFreight({ bundleQty: v === null ? null : Math.max(0, Math.round(v)) })
            }
            hint={
              <fieldset
                aria-label="Bundles of"
                className="m-0 flex min-w-0 flex-wrap gap-x-2 border-0 p-0"
              >
                {[15, 25].map((q) => (
                  <Button
                    key={q}
                    type="button"
                    variant="link"
                    size="xs"
                    className="h-auto p-0 text-[11px]"
                    aria-pressed={bundleQty === q}
                    {...fillsBox}
                    onClick={() => setFreight({ bundleQty: q })}
                  >
                    {q}
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="link"
                  size="xs"
                  className="h-auto p-0 text-[11px]"
                  aria-pressed={bundleQty === 0}
                  {...fillsBox}
                  onClick={() => setFreight({ bundleQty: 0 })}
                >
                  None
                </Button>
              </fieldset>
            }
          />
          {offBundles && (
            <p className="text-warning-ink col-span-6 self-end pb-1 text-xs">
              {intText(inputs.freight.perPallet)} is not a whole number of bundles of{" "}
              {intText(bundleQty)}.
            </p>
          )}
        </FieldRow>
        <FieldRow>
          <NumberInput
            label="Pallet W"
            className={span(3)}
            suffix="in"
            allowBlank
            min={0}
            value={inputs.freight.palletW}
            placeholder={String(R.palletWidthIn)}
            onChange={(v) => setFreight({ palletW: v && v > 0 ? v : null })}
          />
          <NumberInput
            label="Pallet L"
            className={span(3)}
            suffix="in"
            allowBlank
            min={0}
            value={inputs.freight.palletL}
            placeholder={String(R.palletLengthIn)}
            onChange={(v) => setFreight({ palletL: v && v > 0 ? v : null })}
          />
          <NumberInput
            label="Max stack"
            className={span(3)}
            suffix="in"
            allowBlank
            min={0}
            value={inputs.freight.loadHeight}
            placeholder={String(R.palletLoadHeightIn)}
            onChange={(v) => setFreight({ loadHeight: v && v > 0 ? v : null })}
          />
        </FieldRow>
        {pallet && (
          <PalletCard pallet={pallet} columns={result.columns} unit={st.many} one={st.one} />
        )}
      </QuoteSection>
    </QuoteForm>
  );
}
