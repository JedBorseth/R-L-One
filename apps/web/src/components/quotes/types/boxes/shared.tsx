import { LIMITS } from "@rl-one/domain";
import {
  BOX_STYLES,
  type BoxesInputs,
  type BoxesRates,
  type BoxOrderLine,
  boxesRatesOf,
  boxGeometry,
  boxMachineCost,
  boxScoreText,
  boxStockPieces,
  type CalcResult,
  DIE_CUTTERS,
  type DieCutter,
  defaultBoxesRates,
  inchesText,
  intText,
  isHexBoard,
  pricesPrint,
  round16,
  scoreOverrideMismatch,
  stockSheetFit,
  stockSheetOnBox,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { RotateCcwIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { freightText } from "@/components/quotes/editor/facts";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CheckChip,
  FieldRow,
  InchInput,
  InlineField,
  NumberInput,
  QuoteForm,
  QuoteSection,
  SelectInput,
  SideTick,
  span,
} from "../../fields.tsx";
import { useOverLayout } from "../../over-layout.tsx";
import { StockSheetsCard } from "../../stock-sheets-card.tsx";
import { BoardAndPrice } from "../board-and-price.tsx";
import { useStockSheetDialog } from "../choose-stock.tsx";
import { countOf, type FieldsOf, fieldsOf, within } from "../fields-of.ts";
import { flagTick, withOptional } from "../flags.ts";
import type { QuoteFormProps } from "../form-types.ts";
import { GluingDifficulty, HintLink, LiveLine, PerPalletInput } from "../parts.tsx";
import { GpField } from "../pricing.tsx";
import { PalletCard } from "./pallet-card.tsx";
import { InkFields, PrintHelp } from "./print-fields.tsx";
import { EditScoresButton, ScoresLink } from "./score-editor.tsx";

/** Pieces the box quote forms share (boxes-form.tsx). */

export type BoxFormProps = QuoteFormProps<BoxesInputs>;

/** What every piece of a box form is given: the form's own props, its fields and the rates. */
export interface BoxParts extends BoxFormProps {
  readonly f: FieldsOf<BoxesInputs>;
  readonly R: BoxesRates;
}
export const boxParts = (props: BoxFormProps): BoxParts => ({
  ...props,
  f: fieldsOf(props.inputs, (patch) => props.onChange({ ...props.inputs, ...patch })),
  R: boxesRatesOf(props.ctx),
});

export const boxGeometryOf = ({ inputs, R, ctx }: BoxParts) =>
  boxGeometry(inputs, R, ctx.settings, "");

/** A summary line from the last calculation ("Blank (W × L)", "$/MSF", ...). */
export const summary = (result: CalcResult, label: string | RegExp): string | null =>
  result.summary.find((s) => (typeof label === "string" ? s.label === label : label.test(s.label)))
    ?.value ?? null;

/** Inside or outside sizes; switching keeps the same box and shows it the other way. */
export function IdOdSelect(p: BoxParts) {
  const { inputs } = p;
  return (
    <SelectInput
      label="Sizes are"
      className={span(3)}
      value={inputs.dimsAre}
      options={[
        { value: "ID", label: "Inside (ID)" },
        { value: "OD", label: "Outside (OD)" },
      ]}
      onChange={(to) => {
        if (to === inputs.dimsAre) return;
        const { dims } = boxGeometryOf(p);
        const d = dims ? (to === "OD" ? dims.od : dims.id) : inputs;
        p.f.set({ dimsAre: to, L: round16(d.L), W: round16(d.W), D: round16(d.D) });
      }}
    />
  );
}

/** "C flute allowances: length +0.1875, …": what turns inside sizes into outside ones. */
export function Allowances(p: BoxParts) {
  const { dims, blank } = boxGeometryOf(p);
  if (!dims) return null;
  const a = p.R.allow[dims.flute];
  return (
    <p>
      {dims.flute} flute allowances: length +{inchesText(a?.l ?? 0)}, width +{inchesText(a?.w ?? 0)}
      , depth +{inchesText(a?.d ?? 0)} per panel
      {blank.kind === "tray" ? "; sides get half the depth allowance" : ""}
      {blank.kind === "slotted" && blank.panels ? `; flaps ${inchesText(blank.panels.flap)}` : ""}.
    </p>
  );
}

const ByHand = (props: ComponentProps<"span">) => (
  <span className="font-medium text-amber-700 dark:text-amber-400" {...props} />
);

/**
 * The sheet to order (the blank) and its mill scores, as the calculation works them out for the
 * sheet order, or as set by hand in the score editor. "Blank" when the sheet ordered is another
 * size or several up.
 */
export function SheetAndScores({ className, ...p }: BoxParts & { readonly className: string }) {
  const { inputs, onChange, ctx } = p;
  const g = boxGeometryOf(p);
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
            <ByHand data-testid="manual-sheet-size">
              Manual sheet size, calculated {inchesText(g.blank.manual.w)} ×{" "}
              {inchesText(g.blank.manual.l)}
            </ByHand>
            {" · "}
            <ScoresLink onClick={() => onChange(withOptional(inputs, "blankOverride", undefined))}>
              <RotateCcwIcon />
              Reset to calculated
            </ScoresLink>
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
                <ByHand>Set by hand</ByHand>
              </>
            )}
            {" · "}
            <EditScoresButton inputs={inputs} onChange={onChange} ctx={ctx} />
            {sl.manual && (
              <>
                {" · "}
                <ScoresLink
                  onClick={() => onChange(withOptional(inputs, "scoreOverride", undefined))}
                >
                  <RotateCcwIcon />
                  Use worked-out scores
                </ScoresLink>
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

/** What the scores and score notes are for, for a section's help. */
export const SCORES_HELP =
  "Edit scores… opens the score editor: change, add, reorder or reverse the scores worked out from the sizes, or unlock Change sheet size to set the blank's width and length by hand. Score notes go on the sheet order and the job, at no charge.";

/** The popup that picks a stock sheet for a box quote, and puts `uses` of it in the quote. */
export const useBoxStock = (
  { inputs, R, readOnly, f }: BoxParts,
  what?: string,
  uses: (next: BoxesInputs) => Partial<BoxesInputs> = (next) => next,
) =>
  useStockSheetDialog({
    board: inputs.board,
    ...boxStockPieces(inputs, R),
    readOnly,
    ...(what ? { what } : {}),
    onUse: (sheet) => {
      const next = stockSheetOnBox(inputs, sheet, R);
      if (next) f.set(uses(next));
    },
  });

/** The sheet and number up typed by hand; `stock` takes the number's place on a stock sheet. */
export function TypedSheet({
  line,
  onChange,
  name = "Number up",
  sizes,
  count,
  stock,
}: {
  readonly line: BoxOrderLine;
  readonly onChange: (patch: Partial<BoxOrderLine>) => void;
  readonly name?: string;
  /** Twelfths of the row (`span`) each size takes, and the number. */
  readonly sizes: 2 | 3;
  readonly count: 2 | 3;
  readonly stock?: ReactNode;
}) {
  const over = useOverLayout();
  const f = fieldsOf(line, onChange);
  return (
    <>
      <InchInput label="Sheet width" className={span(sizes)} {...f.of("sheetW")} />
      <InchInput label="Sheet length" className={span(sizes)} {...f.of("sheetL")} />
      {stock === undefined ? (
        <NumberInput
          label={name}
          className={span(count)}
          min={1}
          value={line.up}
          whole
          onChange={(v) => onChange({ up: countOf(v) })}
          hint={over.at("sheet", line.up)}
        />
      ) : (
        stock
      )}
    </>
  );
}

/** Board picker and the manual $/MSF. The price in use is beside the prices. */
export function BoardSection({ inputs, onChange, f, R, ctx, result, readOnly }: BoxParts) {
  const first = result.columns.find((c) => c.key !== "small") ?? result.columns[0];
  // Pads and die cuts can be cut from hex: a box can't be folded from it.
  const hex = BOX_STYLES[inputs.style].padSheet
    ? {
        ...boxStockPieces(inputs, R),
        what: inputs.style === "pad" ? "Pad" : "Die",
        onUse: (sheet: Parameters<typeof stockSheetOnBox>[1]) => {
          const next = stockSheetOnBox(inputs, sheet, R);
          if (next) onChange(next);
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
            {...flagTick(inputs, onChange, "boardSupplied")}
          >
            Customer's board
          </SideTick>
          {(inputs.style === "slotted" || inputs.style === "specialty") && (
            <SideTick
              label="Joined from two sheets"
              title="For a box too big for one sheet: two equal blanks, with two joints to glue"
              {...flagTick(inputs, onChange, "twoSheets")}
            >
              Two sheets
            </SideTick>
          )}
        </>
      }
    >
      <BoardAndPrice
        of={inputs}
        onChange={f.set}
        placeholder={isHexBoard(inputs.board) ? "" : "book"}
        ctx={ctx}
        msf={first?.msf ?? undefined}
        sheet={first?.orderSheets[0]}
        readOnly={readOnly}
        hex={hex}
      />
    </QuoteSection>
  );
}

/** Colours, coverage and plates, for a box printed on the Jumbo. */
export function PrintSection({ inputs, f, ctx }: BoxParts) {
  // A specialty quote saved before its printing could be priced keeps its price until someone
  // asks for it here.
  const unpriced = inputs.style === "specialty" && !pricesPrint(inputs);
  return (
    <QuoteSection title="Printing" help={<PrintHelp ctx={ctx} />}>
      {unpriced ? (
        <CheckChip checked={false} onChange={() => f.set({ pricedPrint: true })}>
          Price the colours, ink and plates
        </CheckChip>
      ) : inputs.machines.jumboprint ? (
        <InkFields print={inputs.print} onChange={(print) => f.set({ print })} ctx={ctx} />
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
  f,
  R,
  ctx,
  children,
}: BoxParts & { readonly children?: ReactNode }) {
  const st = BOX_STYLES[inputs.style];
  const costs = R.machines
    .filter(
      (m) =>
        // A die cut quote picks its die cutter above.
        !(st.dieCut && DIE_CUTTERS.includes(m.key as DieCutter)) &&
        (st.machineKeys === null || st.machineKeys.includes(m.key) || inputs.machines[m.key]),
    )
    .map((m) => {
      const c = boxMachineCost(m, ctx.settings);
      return {
        ...m,
        rate:
          c.hourly > 0 && m.pcsPerHr > 0
            ? `${unitPriceText(c.perPc)}/${m.basis === "sheet" ? "sheet" : "pc"}`
            : null,
      };
    });
  const [showAll, setShowAll] = useState(false);
  const lessUsed = (key: string) => st.lessUsedMachineKeys?.includes(key) ?? false;
  const tick = (key: string, on: boolean) => {
    // One just unticked stays where it was, to be ticked again.
    if (!on && lessUsed(key)) setShowAll(true);
    f.set({ machines: { ...inputs.machines, [key]: on } });
  };
  const shown = costs.filter((m) => showAll || !lessUsed(m.key) || inputs.machines[m.key]);
  const difficulty = inputs.machines.gluing && (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground text-xs font-medium">Gluing difficulty</span>
      <GluingDifficulty {...f.of("difficulty")} />
    </div>
  );
  return (
    <QuoteSection
      title="Making it"
      hint="tick what the job runs on"
      help={
        <ul className="space-y-0.5 tabular-nums">
          {costs.map((m) => (
            <li key={m.key}>
              {m.label}: {m.rate ?? "no rate"}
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
          {shown.map((m) => (
            <CheckChip
              key={m.key}
              checked={!!inputs.machines[m.key]}
              title={m.rate ?? undefined}
              onChange={(on) => tick(m.key, on)}
            >
              {m.label}
              {m.rate === null && (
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
export function OrderSheetSection(p: BoxParts) {
  const { inputs, f, R, ctx, readOnly } = p;
  // Pads and die cut are laid out on a sheet above, and have no small-run sheet.
  const { padSheet } = BOX_STYLES[inputs.style];
  const byLayout = padSheet && inputs.padSheet.mode !== "manual";
  const over = useOverLayout();
  const stock = useBoxStock(p, undefined, ({ orderSheets }) => ({ orderSheets }));
  const [line = { auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null }, ...others] =
    inputs.orderSheets;
  const putLine = (next: BoxOrderLine) => f.set({ orderSheets: [next, ...others] });
  const setLine = (patch: Partial<BoxOrderLine>) => putLine({ ...line, ...patch });
  const onStock = !padSheet && !line.auto && line.stock === true;
  const { pieces, rotate } = boxStockPieces(inputs, R);
  const fit = stockSheetFit(line.sheetW, line.sheetL, pieces, rotate);
  const orderAs = (v: "blank" | "stock" | "custom") => {
    const { stock: _was, ...typed } = line;
    if (v === "blank") return putLine({ ...typed, auto: true, up: 1 });
    const { blank } = boxGeometryOf(p);
    putLine({
      ...typed,
      auto: false,
      sheetW: line.sheetW > 0 ? line.sheetW : round16(blank.w),
      sheetL: line.sheetL > 0 ? line.sheetL : round16(blank.l),
      ...(v === "stock" ? { stock: true as const } : {}),
    });
    if (v === "stock") stock.choose();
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
          {!padSheet && (
            <p>
              Small runs (under the small-run sq ft) are costed on the stock sheet you cut them
              from. Leave it blank to use the blank.
            </p>
          )}
        </>
      }
    >
      <FieldRow>
        {!padSheet && (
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
          <TypedSheet
            line={line}
            onChange={setLine}
            sizes={3}
            count={2}
            stock={
              onStock
                ? !readOnly && <div className={cn(span(3), "flex items-end")}>{stock.button}</div>
                : undefined
            }
          />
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
        {!padSheet && (
          <>
            <NumberInput
              label="Small-run W"
              className={span(2)}
              suffix="in"
              placeholder="blank"
              {...f.orBlank("actualW")}
            />
            <NumberInput
              label="Small-run L"
              className={span(2)}
              suffix="in"
              placeholder="blank"
              {...f.orBlank("actualL")}
            />
            <NumberInput
              label="Small-run up"
              className={span(2)}
              hint={over.at("small", inputs.perSheet)}
              {...f.orBlank("perSheet")}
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
      {!padSheet && stock.dialog}
    </QuoteSection>
  );
}

/**
 * Full stock sheets on hand for the board (rl-erp round 21), on Board and costing. Use: pads
 * and die cut cut from that sheet (stock layout); other boxes order it at its number up.
 */
export function BoxStockSheets({ inputs, onChange, ctx, readOnly }: BoxFormProps) {
  // Off a roll there is no sheet to pick.
  if (inputs.rollStock) return null;
  const R = boxesRatesOf(ctx);
  return (
    <StockSheetsCard
      board={inputs.board}
      {...boxStockPieces(inputs, R)}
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
  const { gpPct } = boxesRatesOf(ctx);
  const madeUp = gpPct === defaultBoxesRates().gpPct && inputs.gpPct === gpPct;
  return (
    <GpField
      label="Gross profit, all breaks"
      value={inputs.gpPct}
      onChange={(gpPct) => onChange({ ...inputs, gpPct, gpByCol: {} })}
      note={
        madeUp ? (
          <span className="text-warning-ink">
            The {inputs.gpPct}% RL One came with: enter your own on Quoting rates
          </span>
        ) : undefined
      }
    />
  );
}

/** Truck freight, and how the job goes on pallets and trucks. */
export function BoxShipping(props: BoxFormProps) {
  const { inputs, result, readOnly } = props;
  const { f, R } = boxParts(props);
  const freight = within(f, "freight");
  const { truck, perPallet } = inputs.freight;
  const eachText = freightText(result);
  const st = BOX_STYLES[inputs.style];
  const pallet = result.pallet;
  // Bundles: blank takes the rates' default for how the piece ships (knocked down or flat).
  const defaultBundle = (pallet?.folded ? R.bundleQtyFolded : R.bundleQtyFlat) || 0;
  const bundleQty = pallet?.bundleQty ?? 0;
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
            {...freight.num("truck")}
          />
          <NumberInput
            label="Order qty (freight ÷)"
            className={span(3)}
            placeholder="each column's"
            {...freight.orAuto("orderQty")}
          />
          {truck > 0 && eachText !== null && (
            <p className="text-muted-foreground col-span-6 self-end pb-1 text-xs">
              Freight {eachText} ({formatMoney(truck)} a truck).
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
          <PerPalletInput
            className={span(3)}
            worked={pallet?.worked ?? 0}
            {...freight.of("perPallet")}
          />
          <NumberInput
            label="Bundle qty"
            className={span(3)}
            whole
            placeholder={defaultBundle > 0 ? String(defaultBundle) : "none"}
            {...freight.orBlank("bundleQty")}
            hint={
              <fieldset
                aria-label="Bundles of"
                className="m-0 flex min-w-0 flex-wrap gap-x-2 border-0 p-0"
              >
                {[15, 25, 0].map((q) => (
                  <HintLink
                    key={q}
                    aria-pressed={bundleQty === q}
                    onClick={() => freight.set({ bundleQty: q })}
                  >
                    {q || "None"}
                  </HintLink>
                ))}
              </fieldset>
            }
          />
          {perPallet > 0 && bundleQty > 0 && pallet?.bundles === null && (
            <p className="text-warning-ink col-span-6 self-end pb-1 text-xs">
              {intText(perPallet)} is not a whole number of bundles of {intText(bundleQty)}.
            </p>
          )}
        </FieldRow>
        <FieldRow>
          <NumberInput
            label="Pallet W"
            className={span(3)}
            suffix="in"
            placeholder={String(R.palletWidthIn)}
            {...freight.orAuto("palletW")}
          />
          <NumberInput
            label="Pallet L"
            className={span(3)}
            suffix="in"
            placeholder={String(R.palletLengthIn)}
            {...freight.orAuto("palletL")}
          />
          <NumberInput
            label="Max stack"
            className={span(3)}
            suffix="in"
            placeholder={String(R.palletLoadHeightIn)}
            {...freight.orAuto("loadHeight")}
          />
        </FieldRow>
        {pallet && (
          <PalletCard pallet={pallet} columns={result.columns} unit={st.many} one={st.one} />
        )}
      </QuoteSection>
    </QuoteForm>
  );
}
