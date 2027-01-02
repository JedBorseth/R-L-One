import { useAtomValue } from "@effect/atom-react";
import {
  type CalcColumn,
  CUSTOM_BLANK_STYLES,
  CUSTOM_COST_SOURCE_TEXT,
  CUSTOM_DEFAULT_RATES,
  CUSTOM_QUICK_OPS,
  CUSTOM_STYLES,
  type CustomBoardLine,
  type CustomCostSource,
  type CustomExtra,
  type CustomInputs,
  type CustomOp,
  type CustomRates as CustomRateTable,
  type CustomTooling,
  type CustomWorkCentre,
  customBlankNow,
  customBlankTurns,
  customDieCut,
  customDieLayout,
  customFluteListed,
  customOldBlank,
  customOutsOnSheet,
  customRates,
  customRatesInUse,
  type DieSheet,
  type DieSheetLayout,
  defaultBoardSpec,
  inchesText,
  isFreeTooling,
  isHexBoard,
  mergeRates,
  newCustomBoardLine,
  newCustomOp,
  newDieSheet,
  noCentreRate,
  outText,
  readyMadeRoutings,
  readyMadeSteps,
  stockSheetOnLine,
  unitPriceText,
  withBlankNow,
  withCustomDie,
  withNumberOut,
  withSheetSize,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { outsideProcessesAtom } from "@/rpc/outwork";
import { BoardPicker } from "../board-picker.tsx";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  InchInput,
  LineItem,
  NumberInput,
  QField,
  QuantityListInput,
  QuoteForm,
  QuoteHint,
  QuoteSection,
  Segmented,
  SelectInput,
  TextInput,
} from "../fields.tsx";
import { useOverLayout } from "../over-layout.tsx";
import { StockSheetDialog } from "../stock-sheets-card.tsx";
import { hasNoAmount, ToolingStateFields, withToolingState } from "../to-confirm.tsx";
import { ratesFor } from "./boxes/shared.tsx";
import { DieNumberInput } from "./die-number-input.tsx";
import { DieSheetFields } from "./die-sheet-fields.tsx";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { InksSection } from "./job-print-section.tsx";
import { fedBy, fedHint, MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { PricingField } from "./pricing.tsx";
import { StartingRate } from "./starting-rate.tsx";

/**
 * Custom (free-form) quote form: rl-erp's custom quote editor (legacy/js/modules/quotes.js).
 * Board lines, operations, extras, tooling and freight, each with a live hint at the largest
 * quantity. The editor host draws the quantities and prices, with `CustomPricing` under them.
 */

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The column with the largest quantity: the form's hints show it. */
const topColumn = (columns: ReadonlyArray<CalcColumn>): CalcColumn | null =>
  columns.reduce<CalcColumn | null>((a, c) => (a === null || c.qty > a.qty ? c : a), null);

const move = <T,>(list: ReadonlyArray<T>, i: number, to: number): ReadonlyArray<T> => {
  if (to < 0 || to >= list.length) return list;
  const out = [...list];
  const [x] = out.splice(i, 1);
  if (x !== undefined) out.splice(to, 0, x);
  return out;
};
const replace = <T,>(list: ReadonlyArray<T>, i: number, patch: Partial<T>): ReadonlyArray<T> =>
  list.map((x, j) => (j === i ? { ...x, ...patch } : x));

export function CustomForm({
  inputs,
  onChange,
  ctx,
  result,
  readOnly,
}: QuoteFormProps<CustomInputs>) {
  const R = customRates(ctx);
  const top = topColumn(result.columns);
  // A die sets the first line's sheet and outs, whatever changed.
  const set = (patch: Partial<CustomInputs>) => onChange(withCustomDie({ ...inputs, ...patch }));
  return (
    <QuoteForm readOnly={readOnly}>
      <BoxSection inputs={inputs} set={set} R={R} ctx={ctx} />
      {customDieCut(inputs) && (
        <DieSection inputs={inputs} set={set} ctx={ctx} readOnly={readOnly} />
      )}
      <BoardSection inputs={inputs} set={set} ctx={ctx} top={top} readOnly={readOnly} />
      <InksSection
        inks={inputs.print?.inks ?? []}
        onChange={(inks) => {
          const { print: _, ...rest } = inputs;
          onChange(inks.length === 0 ? rest : { ...rest, print: { inks } });
        }}
        costing="cost the printing as an operation, the ink as an extra and the plates as tooling"
      />
      <OpsSection inputs={inputs} set={set} R={customRatesInUse(ctx)} top={top} />
      {inputs.extras.length > 0 && <OwnExtrasSection inputs={inputs} set={set} top={top} />}
      <ToolingSection inputs={inputs} set={set} onChange={onChange} />
    </QuoteForm>
  );
}

/** The target margin every break takes unless it has its own; blank takes the rate table's. */
export function CustomPricing({ inputs, onChange, ctx }: QuoteFormProps<CustomInputs>) {
  const R = customRates(ctx);
  return (
    <PricingField
      label="Target margin, all breaks"
      allowBlank
      placeholder={String(R.defaultMarginPct)}
      value={inputs.marginPct}
      onChange={(marginPct) => onChange({ ...inputs, marginPct, gpByCol: {} })}
      note={inputs.marginPct === null ? `Blank = ${R.defaultMarginPct}%` : undefined}
    />
  );
}

type SectionProps = {
  readonly inputs: CustomInputs;
  readonly set: (patch: Partial<CustomInputs>) => void;
};

// ---------------------------------------------------------------------------------------
// Box: style, inside size, blank, waste and overhead

function BoxSection({
  inputs,
  set,
  R,
  ctx,
}: SectionProps & {
  readonly R: CustomRateTable;
  readonly ctx: QuoteFormProps["ctx"];
}) {
  const [blankOpen, setBlankOpen] = useState(false);
  const first = inputs.board[0];
  const flute = first?.board?.flute ?? "C";
  const blank = customBlankNow(inputs);
  const canBlank = CUSTOM_BLANK_STYLES.includes(inputs.style);
  const outs =
    blank && first && first.sheetW > 0 && first.sheetL > 0
      ? customOutsOnSheet(blank, first.sheetW, first.sheetL)
      : 0;
  const old = customOldBlank(inputs);
  const fresh = old && withBlankNow(inputs);
  const freshLine = fresh?.board[0];
  const dims = (k: "L" | "W" | "D") => (v: number) => set({ dims: { ...inputs.dims, [k]: v } });
  const useBlank = () => {
    if (!blank) return;
    const lines = inputs.board.length ? inputs.board : [newCustomBoardLine("Box")];
    set({
      blank,
      board: replace(lines, 0, { sheetW: blank.w, sheetL: blank.l, outs: 1 }),
    });
  };
  const fitBlank = () => {
    if (!blank || !first) return;
    set({ blank, board: replace(inputs.board, 0, { outs: outs || 1 }) });
  };
  return (
    <QuoteSection title="Box" hint="style, inside size, waste and overhead">
      <FieldGrid cols={4}>
        <SelectInput
          label="Style"
          value={inputs.style}
          options={
            CUSTOM_STYLES.some((s) => s.value === inputs.style)
              ? CUSTOM_STYLES
              : [...CUSTOM_STYLES, { value: inputs.style, label: inputs.style }]
          }
          onChange={(style) => set({ style })}
        />
        <InchInput label="Inside length" value={inputs.dims.L} onChange={dims("L")} />
        <InchInput label="Inside width" value={inputs.dims.W} onChange={dims("W")} />
        <InchInput label="Inside depth" value={inputs.dims.D} onChange={dims("D")} />
      </FieldGrid>
      <div className="flex flex-wrap items-center gap-2">
        {!customDieCut(inputs) && (
          <Button type="button" size="sm" variant="outline" onClick={() => setBlankOpen((o) => !o)}>
            Suggest blank
          </Button>
        )}
        {inputs.blank && !customDieCut(inputs) && (
          <span className="text-muted-foreground text-xs">
            Blank on the quote: {inchesText(inputs.blank.w)} × {inchesText(inputs.blank.l)} in
          </span>
        )}
      </div>
      {old && fresh && (
        <div className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm">
          <span>
            That blank is for an earlier size, style or flute. The box now makes{" "}
            {inchesText(old.now.w)} × {inchesText(old.now.l)} in.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => set({ blank: fresh.blank, board: fresh.board })}
          >
            Take the new blank
            {freshLine &&
              `: ${freshLine.outs} out of a ${inchesText(freshLine.sheetW)} × ${inchesText(freshLine.sheetL)} sheet`}
          </Button>
        </div>
      )}
      {blankOpen && !customDieCut(inputs) && (
        <div className="bg-muted/50 space-y-2 rounded-lg p-3 text-sm">
          {!canBlank ? (
            <QuoteHint>
              Blank suggestions cover RSC, HSC, FOL and tray. Draw {inputs.style || "this style"} in
              ArtiosCAD and type the sheet size on the board line.
            </QuoteHint>
          ) : !blank ? (
            <QuoteHint>Enter the inside length, width and depth first.</QuoteHint>
          ) : (
            <>
              <p>
                <b>
                  Blank ≈ {inchesText(blank.w)} × {inchesText(blank.l)} in
                </b>{" "}
                <span className="text-muted-foreground text-xs">
                  ({formatNumber((blank.w * blank.l) / 144)} sq ft · {inputs.style}, {flute} flute,
                  approximate allowances; confirm in ArtiosCAD)
                </span>
              </p>
              {!customFluteListed(flute) && (
                <p className="text-warning-ink text-xs">
                  There is no allowance for {flute} flute: this uses C's.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={useBlank}>
                  Order sheets to this size
                </Button>
                {first && first.sheetW > 0 && first.sheetL > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={fitBlank}
                    disabled={outs < 1}
                  >
                    {outs >= 1
                      ? `Cut from the ${inchesText(first.sheetW)} × ${inchesText(first.sheetL)} sheet: ${outs} out`
                      : `Doesn't fit the ${inchesText(first.sheetW)} × ${inchesText(first.sheetL)} sheet`}
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      <FieldGrid cols={3}>
        <NumberInput
          label="Board waste"
          suffix="%"
          allowBlank
          min={0}
          value={inputs.wastePct}
          onChange={(wastePct) => set({ wastePct })}
          hint={inputs.wastePct === null ? `Default ${R.defaultWastePct}%` : undefined}
        />
        <NumberInput
          label="Overhead on labour"
          suffix="%"
          allowBlank
          min={0}
          value={inputs.overheadPct}
          onChange={(overheadPct) => set({ overheadPct })}
          hint={inputs.overheadPct === null ? `Settings: ${ctx.settings.overheadPct}%` : undefined}
        />
      </FieldGrid>
    </QuoteSection>
  );
}

// ---------------------------------------------------------------------------------------
// The die: the finished size, the trim and the sheet size of a die-cut quote

/**
 * What the die cuts out and the sheet it needs (docs/quoting.md, "Finished size and sheet size").
 * They set the first board line's sheet size and outs. A quote whose sheet was typed keeps it
 * until it is worked out from the die.
 */
function DieSection({
  inputs,
  set,
  ctx,
  readOnly,
}: SectionProps & { readonly ctx: QuoteFormProps["ctx"]; readonly readOnly: boolean }) {
  const trim = ratesFor(ctx).dcTrim;
  const line = inputs.board[0];
  const piece = inputs.blank ?? { w: 0, l: 0 };
  const setDie = (dieSheet: DieSheet, blank: CustomInputs["blank"] = inputs.blank) =>
    set({
      blank,
      board: inputs.board.length
        ? replace(inputs.board, 0, { dieSheet })
        : [{ ...newCustomBoardLine("Box"), dieSheet }],
    });
  // The outs and sheet typed, as a die: what the pieces leave of the sheet is its trim.
  const fromTyped = () => {
    const laid = withNumberOut(newDieSheet(trim), line?.outs ?? 1, piece);
    const typed = inputs.blank && line && withSheetSize(laid, piece, line);
    setDie(typed || laid);
  };
  const typedSheet = line !== undefined && !line.dieSheet && line.sheetW > 0 && line.sheetL > 0;
  const value = line?.dieSheet ?? newDieSheet(trim);
  return (
    <QuoteSection
      title="Die"
      hint="finished size, trim and sheet size"
      help={
        <p>
          The finished size is the size of the die, every piece it cuts out. The sheet size is what
          you buy: the finished size and the trim, which starts at {inchesText(trim)}" (both sides
          together). They fill in the first board line.
        </p>
      }
    >
      {typedSheet ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">
            The sheet size and outs are typed on the board line.
          </span>
          {!readOnly && (
            <Button type="button" size="sm" variant="outline" onClick={fromTyped}>
              Work them out from the die
            </Button>
          )}
        </div>
      ) : (
        <>
          <DieSheetFields
            value={value}
            onChange={(dieSheet) => setDie(dieSheet)}
            piece={piece}
            onPiece={(patch) => setDie(value, { ...piece, ...patch })}
            pieceNote="cut out, flat"
            stock={line?.stock ? { sheetW: line.sheetW, sheetL: line.sheetL } : undefined}
            onStock={({ sheetW, sheetL }) => {
              // A size typed by hand is no longer the stock sheet's: the trim takes it up.
              const next =
                line &&
                withSheetSize(value, piece, {
                  sheetW: sheetW ?? line.sheetW,
                  sheetL: sheetL ?? line.sheetL,
                });
              if (next)
                set({ board: inputs.board.map((l, i) => (i === 0 ? typedLine(l, next) : l)) });
            }}
            readOnly={readOnly}
          />
          {line?.stock && !readOnly && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                set({
                  board: inputs.board.map((l, i) =>
                    i === 0 ? typedLine(l, { ...value, trimW: trim, trimL: trim }) : l,
                  ),
                })
              }
            >
              Order a sheet made to size instead
            </Button>
          )}
        </>
      )}
    </QuoteSection>
  );
}

/** The line on a sheet made to size for its die, no longer from stock. */
const typedLine = (line: CustomBoardLine, dieSheet: DieSheet): CustomBoardLine => {
  const { stock: _, ...rest } = line;
  return { ...rest, dieSheet };
};

// ---------------------------------------------------------------------------------------
// Board lines

const BOARD_ADDS: ReadonlyArray<readonly [string, string]> = [
  ["", "Board line"],
  ["Insert", "Insert"],
  ["Partitions", "Partitions"],
  ["Header / riser", "Display part"],
];

function BoardSection({
  inputs,
  set,
  ctx,
  top,
  readOnly,
}: SectionProps & {
  readonly ctx: QuoteFormProps["ctx"];
  readonly top: CalcColumn | null;
  readonly readOnly: boolean;
}) {
  const setLines = (board: ReadonlyArray<CustomBoardLine>) => set({ board });
  const die = customDieLayout(inputs);
  const remove = (i: number) =>
    set({
      board: inputs.board.filter((_, j) => j !== i),
      // keep ops pointing at the same line (rl-erp: del-board)
      ops: inputs.ops.map((op) =>
        op.boardIdx === null
          ? op
          : op.boardIdx === i
            ? { ...op, boardIdx: null }
            : op.boardIdx > i
              ? { ...op, boardIdx: op.boardIdx - 1 }
              : op,
      ),
    });
  return (
    <QuoteSection
      title="Board"
      hint={top ? `Sheets incl. waste · cost at ${formatInteger(top.qty)}` : "Sheets incl. waste"}
    >
      {inputs.board.length === 0 && (
        <QuoteHint>No board yet. Add a line for each sheet the job is cut from.</QuoteHint>
      )}
      {inputs.board.map((ln, i) => (
        <BoardLineRow
          key={i}
          i={i}
          line={ln}
          blank={i === 0 ? inputs.blank : null}
          turns={customBlankTurns(inputs)}
          die={i === 0 ? die : null}
          ctx={ctx}
          top={top}
          readOnly={readOnly}
          onChange={(patch) => setLines(replace(inputs.board, i, patch))}
          onTyped={(patch) => {
            // A size typed by hand is no longer the stock sheet's.
            const { stock: _was, dieSheet: _die, ...typed } = ln;
            setLines(inputs.board.map((l, j) => (j === i ? { ...typed, ...patch } : l)));
          }}
          onRemove={() => remove(i)}
        />
      ))}
      <ChipRow>
        {BOARD_ADDS.map(([desc, label], k) => (
          <Button
            key={label}
            type="button"
            size="sm"
            variant={k === 0 ? "outline" : "ghost"}
            onClick={() => setLines([...inputs.board, newCustomBoardLine(desc)])}
          >
            + {label}
          </Button>
        ))}
      </ChipRow>
    </QuoteSection>
  );
}

function BoardLineRow({
  i,
  line,
  blank,
  turns,
  die,
  ctx,
  top,
  readOnly,
  onChange,
  onTyped,
  onRemove,
}: {
  readonly i: number;
  readonly line: CustomBoardLine;
  /** The quote's blank, cut from its first line; null when the line has none. */
  readonly blank: CustomInputs["blank"];
  /** That blank may lie either way round on a sheet. */
  readonly turns: boolean;
  /** The die that sets its sheet size and outs; null when they are typed. */
  readonly die: DieSheetLayout | null;
  readonly ctx: QuoteFormProps["ctx"];
  readonly top: CalcColumn | null;
  readonly readOnly: boolean;
  readonly onChange: (patch: Partial<CustomBoardLine>) => void;
  /** A sheet size typed by hand. */
  readonly onTyped: (patch: Partial<CustomBoardLine>) => void;
  readonly onRemove: () => void;
}) {
  const over = useOverLayout();
  const [choosing, setChoosing] = useState(false);
  const trim = turns ? line.dieSheet : undefined;
  const pieces = blank ? [{ ...blank, trimW: trim?.trimW ?? 0, trimL: trim?.trimL ?? 0 }] : [];
  const v = top?.values ?? {};
  const k = `board.${i}.`;
  const source = v[`${k}source`] as CustomCostSource | undefined;
  const perSheet = n(v[`${k}costPerSheet`]);
  const perMSF = v[`${k}perMSF`];
  const setup = n(v[`${k}setup`]);
  const hint =
    top && source
      ? `${formatInteger(n(v[`${k}sheets`]))} sh · ${formatMoney(n(v[`${k}cost`]))}`
      : undefined;
  return (
    <LineItem title={line.desc || `Board line ${i + 1}`} hint={hint} onRemove={onRemove}>
      <FieldGrid cols={6}>
        <TextInput
          label="Used for"
          value={line.desc}
          placeholder="Box, insert…"
          onChange={(desc) => onChange({ desc })}
          className="col-span-2"
        />
        {die ? (
          <QField label="Sheet size, from the die" className="col-span-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <b className="tabular-nums">
                {inchesText(die.sheetW)} × {inchesText(die.sheetL)} in
              </b>
              <span>{outText(die)}</span>
              {!readOnly && (
                <Button type="button" size="sm" variant="ghost" onClick={() => onTyped({})}>
                  Type them instead
                </Button>
              )}
            </div>
          </QField>
        ) : (
          <>
            <InchInput
              label="Sheet width"
              value={line.sheetW}
              onChange={(sheetW) => onTyped({ sheetW })}
            />
            <InchInput
              label="Sheet length"
              value={line.sheetL}
              onChange={(sheetL) => onTyped({ sheetL })}
            />
            <NumberInput
              label="Outs / sheet"
              value={line.outs}
              min={0}
              onChange={(outs) => onChange({ outs: outs ?? 1 })}
              hint={over.at(`board.${i}`, line.outs)}
            />
          </>
        )}
        <NumberInput
          label="Pieces / unit"
          value={line.piecesPerUnit}
          min={0}
          onChange={(piecesPerUnit) => onChange({ piecesPerUnit: piecesPerUnit ?? 1 })}
        />
      </FieldGrid>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Price the board from"
          value={line.board ? "book" : "typed"}
          options={[
            { value: "book", label: "Price books" },
            { value: "typed", label: "Typed $/sheet" },
          ]}
          onChange={(m) =>
            onChange(
              m === "book"
                ? { board: line.board ?? defaultBoardSpec("SW") }
                : { board: null, msfOverride: null },
            )
          }
        />
        {/* Hex has its own chooser, beside its thickness. */}
        {line.board && !isHexBoard(line.board) && !readOnly && (
          <Button type="button" variant="outline" size="sm" onClick={() => setChoosing(true)}>
            Choose from stock…
          </Button>
        )}
        {top && source && (
          <span className="text-muted-foreground text-xs">
            {CUSTOM_COST_SOURCE_TEXT[source]} {unitPriceText(perSheet)}/sheet
            {typeof perMSF === "number" ? ` · ${formatMoney(perMSF)}/MSF` : ""}
            {setup > 0 ? ` · set-up ${formatMoney(setup)}` : ""}
          </span>
        )}
      </div>
      {line.board && !isHexBoard(line.board) && (
        <StockSheetDialog
          open={choosing}
          onOpenChange={setChoosing}
          board={line.board}
          pieces={pieces}
          rotate={turns}
          what={die ? "Die" : "Blank"}
          readOnly={readOnly}
          onUse={(sheet) => onChange(stockSheetOnLine(line, sheet, blank, turns))}
        />
      )}
      {line.board && (
        <BoardPicker
          value={line.board}
          onChange={(board) => onChange({ board })}
          ctx={ctx}
          msf={
            n(top?.values[`board.${i}.sheets`]) * ((line.sheetW * line.sheetL) / 144000) ||
            undefined
          }
          sheet={{
            sheetW: Math.min(line.sheetW, line.sheetL),
            sheetL: Math.max(line.sheetW, line.sheetL),
          }}
          compact
          readOnly={readOnly}
          hex={{
            pieces,
            rotate: turns,
            onUse: (sheet) => onChange(stockSheetOnLine(line, sheet, blank, turns)),
          }}
        />
      )}
      {/* A board that isn't listed carries its own price. */}
      {!line.board?.custom && (
        <FieldGrid cols={3}>
          <NumberInput
            label="$ per sheet"
            prefix="$"
            allowBlank
            min={0}
            value={line.costPerSheet}
            onChange={(costPerSheet) => onChange({ costPerSheet })}
            hint={
              line.costPerSheet === null
                ? line.board
                  ? "Blank = price books"
                  : "Type the sheet's cost"
                : "Your price beats the books"
            }
          />
          {line.board && (
            <NumberInput
              label="$ per MSF"
              prefix="$"
              allowBlank
              min={0}
              value={line.msfOverride}
              onChange={(msfOverride) => onChange({ msfOverride })}
              hint={line.msfOverride === null ? "Blank = price books" : "Instead of the books"}
            />
          )}
        </FieldGrid>
      )}
    </LineItem>
  );
}

// ---------------------------------------------------------------------------------------
// Operations

function OpsSection({
  inputs,
  set,
  R,
  top,
}: SectionProps & { readonly R: CustomRateTable; readonly top: CalcColumn | null }) {
  const wcs = R.workcenters.filter((w) => w.active);
  const setOps = (ops: ReadonlyArray<CustomOp>) => set({ ops });
  const add = (ops: ReadonlyArray<CustomOp>) => setOps([...inputs.ops, ...ops]);
  const setWc = (i: number, key: string) => {
    const old = inputs.ops[i];
    if (!old) return;
    const oldWc = R.workcenters.find((w) => w.key === old.workcenterId);
    const fresh = newCustomOp(R, key);
    // rl-erp: keep a description the estimator typed
    const keepDesc =
      old.desc !== "" &&
      old.desc !== oldWc?.name &&
      !CUSTOM_QUICK_OPS.some(([, label]) => label === old.desc);
    setOps(
      replace(inputs.ops, i, {
        workcenterId: key,
        setupMin: fresh.setupMin,
        runPerHr: fresh.runPerHr,
        basis: fresh.basis,
        boardIdx: null,
        desc: keepDesc ? old.desc : fresh.desc,
      }),
    );
  };
  return (
    <QuoteSection
      title="Operations"
      hint={top ? `labour and machine hours at ${formatInteger(top.qty)}` : "labour and machine"}
      help={
        <p>
          Every machine is listed: the Custom rates' work centres, the Boxes rates' machines at the
          same rates, then any other machine in Setup. One with no rate yet says so. Rates are
          burdened for the work centre's standard crew. Only fill crew to change it (3 people on a
          2-person table = 1.5× the rate).
        </p>
      }
    >
      {inputs.ops.length === 0 && (
        <>
          <QuoteHint>
            No operations yet. Every job can have as many steps as it needs: add them below, or
            start from a typical routing.
          </QuoteHint>
          <ChipRow>
            {readyMadeRoutings(R).map((s) => (
              <Button
                key={s.label}
                type="button"
                size="sm"
                variant="outline"
                onClick={() => add(s.ops)}
              >
                {s.label}
              </Button>
            ))}
          </ChipRow>
        </>
      )}
      {inputs.ops.map((op, i) => (
        <OpRow
          key={i}
          i={i}
          op={op}
          inputs={inputs}
          wcs={wcs}
          all={R.workcenters}
          top={top}
          onChange={(patch) => setOps(replace(inputs.ops, i, patch))}
          onWc={(key) => setWc(i, key)}
          onUp={i > 0 ? () => setOps(move(inputs.ops, i, i - 1)) : undefined}
          onDown={i < inputs.ops.length - 1 ? () => setOps(move(inputs.ops, i, i + 1)) : undefined}
          onRemove={() => setOps(inputs.ops.filter((_, j) => j !== i))}
        />
      ))}
      <ChipRow>
        {CUSTOM_QUICK_OPS.map(([k, label]) => ({ label, ops: readyMadeSteps(R, k, label) }))
          .filter(({ ops }) => ops.length > 0)
          .map(({ label, ops }) => (
            <Button key={label} type="button" size="sm" variant="ghost" onClick={() => add(ops)}>
              + {label}
            </Button>
          ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            add([
              {
                workcenterId: "",
                desc: "",
                setupMin: 0,
                runPerHr: 0,
                basis: "units",
                boardIdx: null,
                crew: null,
              },
            ])
          }
        >
          + Other step
        </Button>
      </ChipRow>
    </QuoteSection>
  );
}

function OpRow({
  i,
  op,
  inputs,
  wcs,
  all,
  top,
  onChange,
  onWc,
  onUp,
  onDown,
  onRemove,
}: {
  readonly i: number;
  readonly op: CustomOp;
  readonly inputs: CustomInputs;
  readonly wcs: ReadonlyArray<CustomWorkCentre>;
  readonly all: ReadonlyArray<CustomWorkCentre>;
  readonly top: CalcColumn | null;
  readonly onChange: (patch: Partial<CustomOp>) => void;
  readonly onWc: (key: string) => void;
  readonly onUp: (() => void) | undefined;
  readonly onDown: (() => void) | undefined;
  readonly onRemove: () => void;
}) {
  const w = all.find((x) => x.key === op.workcenterId);
  const unrated = w ? noCentreRate(w) : null;
  const wcOptions = [
    { value: "", label: "— Work centre —" },
    ...wcs.map((x) => ({
      value: x.key,
      label: `${x.name} · ${x.ratePerHr > 0 ? `${formatMoney(x.ratePerHr)}/h` : "no rate yet"}`,
    })),
    ...(op.workcenterId && !wcs.some((x) => x.key === op.workcenterId)
      ? [{ value: op.workcenterId, label: w ? `${w.name} (inactive)` : "(missing work centre)" }]
      : []),
  ];
  const basisValue =
    op.basis === "units"
      ? "units"
      : op.boardIdx !== null && inputs.board.length > 1
        ? `sheets:${op.boardIdx}`
        : "sheets";
  const basisOptions = [
    { value: "units", label: "Finished unit" },
    { value: "sheets", label: "Sheet (all board)" },
    ...(inputs.board.length > 1
      ? inputs.board.map((ln, j) => ({
          value: `sheets:${j}`,
          label: `Sheet: ${ln.desc || `line ${j + 1}`}`,
        }))
      : []),
  ];
  const v = top?.values ?? {};
  const hrs = v[`ops.${i}.hrs`];
  const hint =
    typeof hrs === "number" && unrated !== null
      ? `${formatNumber(hrs)} h · no rate yet`
      : typeof hrs === "number"
        ? `${formatNumber(hrs)} h · ${formatMoney(n(v[`ops.${i}.cost`]))} @ ${formatMoney(n(v[`ops.${i}.rate`]))}/h`
        : undefined;
  return (
    <LineItem
      title={op.desc || w?.name || `Step ${i + 1}`}
      hint={hint}
      onUp={onUp}
      onDown={onDown}
      onRemove={onRemove}
    >
      <FieldGrid cols={6}>
        <SelectInput
          label="Work centre"
          value={op.workcenterId}
          options={wcOptions}
          onChange={onWc}
          className="col-span-2"
        />
        <TextInput
          label="What"
          value={op.desc}
          placeholder="Describe the step"
          onChange={(desc) => onChange({ desc })}
          className="col-span-2"
        />
        <NumberInput
          label="Set-up"
          suffix="min"
          min={0}
          value={op.setupMin}
          onChange={(setupMin) => onChange({ setupMin: setupMin ?? 0 })}
        />
        <NumberInput
          label="Run / hr"
          min={0}
          value={op.runPerHr}
          onChange={(runPerHr) => onChange({ runPerHr: runPerHr ?? 0 })}
        />
        <SelectInput
          label="Counted per"
          value={basisValue}
          options={basisOptions}
          onChange={(b) =>
            onChange(
              b === "units"
                ? { basis: "units", boardIdx: null }
                : b === "sheets"
                  ? { basis: "sheets", boardIdx: null }
                  : { basis: "sheets", boardIdx: Number(b.split(":")[1]) },
            )
          }
          className="col-span-2"
        />
        <NumberInput
          label="Crew"
          allowBlank
          min={0}
          value={op.crew}
          onChange={(crew) => onChange({ crew })}
          hint={op.crew === null ? `Standard ${w?.crew ?? 1}` : undefined}
        />
      </FieldGrid>
      {unrated !== null && <p className="text-warning-ink text-xs">{unrated}</p>}
    </LineItem>
  );
}

// ---------------------------------------------------------------------------------------
// Extras

/**
 * The extras a Custom quote saved in a list of its own, before every type had the same Extras
 * section: priced as they were. New ones go in that section.
 */
function OwnExtrasSection({
  inputs,
  set,
  top,
}: SectionProps & { readonly top: CalcColumn | null }) {
  const setExtras = (extras: ReadonlyArray<CustomExtra>) => set({ extras });
  return (
    <QuoteSection
      title="Cost lines"
      hint="extras saved in this quote's own list; add new ones under Extras"
    >
      {inputs.extras.map((x, i) => (
        <LineItem
          key={i}
          title={x.desc || `Extra ${i + 1}`}
          hint={
            top
              ? `${formatMoney(x.cost * (x.per === "job" ? 1 : top.qty))} at ${formatInteger(top.qty)} · ${x.markup ? "+ margin" : "at cost"}`
              : undefined
          }
          onRemove={() => setExtras(inputs.extras.filter((_, j) => j !== i))}
        >
          <FieldGrid cols={4}>
            <TextInput
              label="Description"
              value={x.desc}
              placeholder="e.g. Printed header card"
              onChange={(desc) => setExtras(replace(inputs.extras, i, { desc }))}
              className="col-span-2 sm:col-span-1"
            />
            <NumberInput
              label="Cost"
              prefix="$"
              min={0}
              value={x.cost}
              onChange={(cost) => setExtras(replace(inputs.extras, i, { cost: cost ?? 0 }))}
            />
            <SelectInput
              label="Per"
              value={x.per}
              options={[
                { value: "unit", label: "Per unit" },
                { value: "job", label: "Per job" },
              ]}
              onChange={(per) => setExtras(replace(inputs.extras, i, { per }))}
            />
            <div className="flex items-end">
              <CheckChip
                checked={x.markup}
                onChange={(markup) => setExtras(replace(inputs.extras, i, { markup }))}
              >
                Add margin
              </CheckChip>
            </div>
          </FieldGrid>
        </LineItem>
      ))}
    </QuoteSection>
  );
}

// ---------------------------------------------------------------------------------------
// Tooling & freight

const BILLING: ReadonlyArray<{ readonly value: CustomTooling["billing"]; readonly label: string }> =
  [
    { value: "separate", label: "Bill separately" },
    { value: "amortize", label: "Spread into unit price" },
    { value: "absorb", label: "We absorb it" },
  ];

function ToolingSection({
  inputs,
  set,
  onChange,
}: SectionProps & { readonly onChange: (next: CustomInputs) => void }) {
  const setTooling = (tooling: ReadonlyArray<CustomTooling>) => set({ tooling });
  const add = (desc: string) =>
    setTooling([...inputs.tooling, { desc, cost: 0, billing: "separate" }]);
  return (
    <QuoteSection title="Tooling & freight">
      <FieldGrid cols={3}>
        <DieNumberInput
          label="Die number"
          value={inputs.dieRef ?? ""}
          onChange={(typed) => {
            const { dieRef: _, ...rest } = inputs;
            onChange(typed === "" ? rest : { ...rest, dieRef: typed });
          }}
        />
      </FieldGrid>
      {inputs.tooling.map((t, i) => (
        <LineItem
          key={i}
          title={t.desc || `Tooling ${i + 1}`}
          onRemove={() => setTooling(inputs.tooling.filter((_, j) => j !== i))}
        >
          <FieldGrid cols={3}>
            <TextInput
              label="Tooling"
              value={t.desc}
              placeholder="e.g. Steel rule die"
              onChange={(desc) => setTooling(replace(inputs.tooling, i, { desc }))}
              className="col-span-2 sm:col-span-1"
            />
            <NumberInput
              label="Cost"
              prefix="$"
              min={0}
              disabled={isFreeTooling(t.status) || (t.billing === "separate" && hasNoAmount(t))}
              value={t.cost}
              onChange={(cost) => setTooling(replace(inputs.tooling, i, { cost: cost ?? 0 }))}
            />
            <SelectInput
              label="How it's billed"
              value={t.billing}
              options={BILLING}
              onChange={(billing) => setTooling(replace(inputs.tooling, i, { billing }))}
            />
            {t.billing === "separate" && (
              <ToolingStateFields
                what={t.desc || `Tooling ${i + 1}`}
                className="col-span-full"
                value={t}
                onChange={(state) =>
                  setTooling(
                    inputs.tooling.map((x, j) => (j === i ? withToolingState(x, state) : x)),
                  )
                }
              />
            )}
          </FieldGrid>
        </LineItem>
      ))}
      <ChipRow>
        <Button type="button" size="sm" variant="ghost" onClick={() => add("Cutting die")}>
          + Cutting die
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => add("Print plates")}>
          + Print plates
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => add("")}>
          + Other tooling
        </Button>
      </ChipRow>
      <FieldGrid cols={2}>
        <NumberInput
          label="Freight (per order)"
          prefix="$"
          min={0}
          value={inputs.freight.cost}
          onChange={(cost) => set({ freight: { ...inputs.freight, cost: cost ?? 0 } })}
        />
        <SelectInput
          label="Freight billing"
          value={inputs.freight.billing}
          options={[
            { value: "separate", label: "Bill separately" },
            { value: "include", label: "Include in price" },
          ]}
          onChange={(billing) => set({ freight: { ...inputs.freight, billing } })}
        />
      </FieldGrid>
    </QuoteSection>
  );
}

// ---------------------------------------------------------------------------------------
// Rates editor

const isStarting = (key: string, field: keyof CustomWorkCentre, value: unknown) => {
  const d = CUSTOM_DEFAULT_RATES.workcenters.find((w) => w.key === key);
  return d !== undefined && d[field] === value;
};

export function CustomRates({ value, onChange }: RatesEditorProps) {
  const R = useMemo(() => mergeRates(CUSTOM_DEFAULT_RATES, value), [value]);
  const { shown, machineOf } = useMachineFedRates("custom", R);
  const set = (patch: Partial<CustomRateTable>) => onChange({ ...R, ...patch });
  const setWc = (i: number, patch: Partial<CustomWorkCentre>) =>
    set({ workcenters: replace(R.workcenters, i, patch) });
  const outside = useAtomValue(outsideProcessesAtom);
  const processes = AsyncResult.isSuccess(outside) ? outside.value : [];
  const [newKey, setNewKey] = useState("");
  const keyOk = /^[a-z0-9_]+$/.test(newKey) && !R.workcenters.some((w) => w.key === newKey);
  const same = (k: keyof CustomRateTable) => R[k] === CUSTOM_DEFAULT_RATES[k];
  return (
    <div className="space-y-4">
      <QuoteSection title="Custom quotes" hint="New quotes copy these; each quote can change them">
        <FieldGrid cols={4}>
          <NumberInput
            label="Default margin"
            suffix="%"
            value={R.defaultMarginPct}
            onChange={(v) => set({ defaultMarginPct: v ?? 0 })}
            hint={same("defaultMarginPct") ? <StartingRate /> : undefined}
          />
          <NumberInput
            label="Board waste"
            suffix="%"
            min={0}
            value={R.defaultWastePct}
            onChange={(v) => set({ defaultWastePct: v ?? 0 })}
            hint={same("defaultWastePct") ? <StartingRate /> : undefined}
          />
          <NumberInput
            label="Minimum order"
            prefix="$"
            min={0}
            value={R.minOrderCharge}
            onChange={(v) => set({ minOrderCharge: v ?? 0 })}
            hint={same("minOrderCharge") ? <StartingRate>0 = none</StartingRate> : "0 = none"}
          />
          <QField label="Default quantities">
            <QuantityListInput
              value={R.columns}
              onChange={(columns) => set({ columns: columns.length ? columns : R.columns })}
            />
          </QField>
        </FieldGrid>
      </QuoteSection>
      <QuoteSection
        title="Work centres"
        hint="Burdened labour + machine $/hr for the standard crew"
      >
        <QuoteHint>
          A work centre that names an RL One machine takes its rate, crew, set-up and speed from
          Setup › Machines, and a won quote's route lands on it.
        </QuoteHint>
        {shown.workcenters.map((w, i) => {
          const from = w.kind === "outside" ? null : machineOf(w.machineCode);
          return (
            <LineItem
              key={w.key}
              title={w.name || w.key}
              hint={<code className="font-mono">{w.key}</code>}
              onRemove={
                CUSTOM_DEFAULT_RATES.workcenters.some((d) => d.key === w.key)
                  ? undefined
                  : () => set({ workcenters: R.workcenters.filter((_, j) => j !== i) })
              }
            >
              <FieldGrid cols={6}>
                <TextInput
                  label="Name"
                  value={w.name}
                  onChange={(name) => setWc(i, { name })}
                  className="col-span-2"
                />
                <NumberInput
                  label="Rate"
                  prefix="$"
                  suffix="/hr"
                  min={0}
                  value={w.ratePerHr}
                  onChange={(v) => setWc(i, { ratePerHr: v ?? 0 })}
                  disabled={from !== null}
                  hint={
                    fedHint(from) ??
                    (isStarting(w.key, "ratePerHr", w.ratePerHr) ? <StartingRate /> : undefined)
                  }
                />
                <NumberInput
                  label="Standard crew"
                  min={0}
                  value={w.crew}
                  disabled={from !== null}
                  onChange={(v) => setWc(i, { crew: v ?? 1 })}
                />
                <NumberInput
                  label="Set-up"
                  suffix="min"
                  min={0}
                  value={w.defaultSetupMin}
                  disabled={fedBy(from, "setup")}
                  onChange={(v) => setWc(i, { defaultSetupMin: v ?? 0 })}
                />
                <NumberInput
                  label="Run / hr"
                  min={0}
                  value={w.defaultRunPerHr}
                  disabled={fedBy(from, "speed")}
                  onChange={(v) => setWc(i, { defaultRunPerHr: v ?? 0 })}
                />
                <SelectInput
                  label="Kind"
                  value={w.kind}
                  options={[
                    { value: "machine", label: "Machine" },
                    { value: "manual", label: "Manual" },
                    { value: "outside", label: "Outside" },
                  ]}
                  // A step made in-house has no outside process.
                  onChange={(kind) =>
                    setWc(i, kind === "outside" ? { kind } : { kind, outsideProcessCode: null })
                  }
                />
                <SelectInput
                  label="Counts"
                  value={w.unitLabel}
                  options={[
                    { value: "sheets", label: "Sheets" },
                    { value: "pcs", label: "Pieces" },
                    { value: "boxes", label: "Boxes" },
                  ]}
                  onChange={(unitLabel) => setWc(i, { unitLabel })}
                />
                <MachineCodeField
                  rates={w.kind !== "outside"}
                  value={w.machineCode}
                  onChange={(machineCode) => setWc(i, { machineCode })}
                />
                {w.kind === "outside" && (
                  <SelectInput
                    label="Outside process"
                    value={w.outsideProcessCode ?? ""}
                    options={[
                      { value: "", label: "— None —" },
                      ...processes.map((p) => ({
                        value: p.code,
                        label: p.description || p.code,
                      })),
                      ...(w.outsideProcessCode &&
                      !processes.some((p) => p.code === w.outsideProcessCode)
                        ? [{ value: w.outsideProcessCode, label: w.outsideProcessCode }]
                        : []),
                    ]}
                    onChange={(code) => setWc(i, { outsideProcessCode: code || null })}
                    hint={
                      !w.outsideProcessCode
                        ? "Pick a process, or Outwork doesn't know the step is sent out"
                        : !w.machineCode
                          ? "Pick an RL One machine too, or the step stays off the route"
                          : undefined
                    }
                    className="col-span-2"
                  />
                )}
                <div className="flex items-end">
                  <CheckChip checked={w.active} onChange={(active) => setWc(i, { active })}>
                    Active
                  </CheckChip>
                </div>
              </FieldGrid>
            </LineItem>
          );
        })}
        <div className="flex flex-wrap items-end gap-2">
          <TextInput
            label="New work centre code"
            value={newKey}
            placeholder="e.g. router"
            onChange={(k) => setNewKey(k.toLowerCase())}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!keyOk}
            onClick={() => {
              set({
                workcenters: [
                  ...R.workcenters,
                  {
                    key: newKey,
                    name: newKey,
                    kind: "manual",
                    ratePerHr: 0,
                    crew: 1,
                    defaultSetupMin: 0,
                    defaultRunPerHr: 0,
                    unitLabel: "pcs",
                    active: true,
                    machineCode: null,
                  },
                ],
              });
              setNewKey("");
            }}
          >
            + Add work centre
          </Button>
        </div>
      </QuoteSection>
    </div>
  );
}
