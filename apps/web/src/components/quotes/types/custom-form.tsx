import { useAtomValue } from "@effect/atom-react";
import {
  boxesRatesOf,
  type CalcColumn,
  CUSTOM_BLANK_STYLES,
  CUSTOM_COST_SOURCE_TEXT,
  CUSTOM_DEFAULT_RATES,
  CUSTOM_QUICK_OPS,
  CUSTOM_STYLES,
  type CustomBoardLine,
  type CustomCostSource,
  type CustomInputs,
  type CustomTooling,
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
import { hasNoAmount, ToolingStateFields, withToolingState } from "../to-confirm.tsx";
import { useStockSheetDialog } from "./choose-stock.tsx";
import { DieNumberInput } from "./die-number-input.tsx";
import { DieSheetFields } from "./die-sheet-fields.tsx";
import {
  type FieldsOf,
  fieldsOf,
  numberOf,
  ratesOf,
  rowsOf,
  topColumn,
  within,
} from "./fields-of.ts";
import { withOptional } from "./flags.ts";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { InksSection } from "./job-print-section.tsx";
import { fedBy, MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { PricingField } from "./pricing.tsx";

interface SectionProps extends QuoteFormProps<CustomInputs> {
  readonly f: FieldsOf<CustomInputs>;
  readonly top: CalcColumn | null;
}

/** Custom (free-form) quotes: rl-erp's custom quote editor (legacy/js/modules/quotes.js). */
export function CustomForm(props: QuoteFormProps<CustomInputs>) {
  const { inputs, onChange } = props;
  const p: SectionProps = {
    ...props,
    // A die sets the first line's sheet and outs, whatever changed.
    f: fieldsOf(inputs, (patch) => onChange(withCustomDie({ ...inputs, ...patch }))),
    top: topColumn(props.result.columns),
  };
  return (
    <QuoteForm readOnly={props.readOnly}>
      <BoxSection {...p} />
      {customDieCut(inputs) && <DieSection {...p} />}
      <BoardSection {...p} />
      <InksSection
        inks={inputs.print?.inks ?? []}
        onChange={(inks) =>
          onChange(withOptional(inputs, "print", inks.length === 0 ? undefined : { inks }))
        }
        costing="cost the printing as an operation, the ink as an extra and the plates as tooling"
      />
      <OpsSection {...p} />
      {inputs.extras.length > 0 && <OwnExtrasSection {...p} />}
      <ToolingSection {...p} />
    </QuoteForm>
  );
}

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

function BoxSection({ inputs, f, ctx }: SectionProps) {
  const [blankOpen, setBlankOpen] = useState(false);
  const { style } = inputs;
  const dims = within(f, "dims");
  const dieCut = customDieCut(inputs);
  const first = inputs.board[0];
  const flute = first?.board?.flute ?? "C";
  const blank = customBlankNow(inputs);
  const old = customOldBlank(inputs);
  const fresh = withBlankNow(inputs);
  const freshLine = fresh.board[0];
  const sheet = first && first.sheetW > 0 && first.sheetL > 0 ? first : null;
  const outs = blank && sheet ? customOutsOnSheet(blank, sheet.sheetW, sheet.sheetL) : 0;
  const putBlank = (patch: Partial<CustomBoardLine>) => {
    const [line = newCustomBoardLine("Box"), ...others] = inputs.board;
    f.set({ blank, board: [{ ...line, ...patch }, ...others] });
  };
  return (
    <QuoteSection title="Box" hint="style, inside size, waste and overhead">
      <FieldGrid cols={4}>
        <SelectInput
          label="Style"
          options={
            CUSTOM_STYLES.some((s) => s.value === style)
              ? CUSTOM_STYLES
              : [...CUSTOM_STYLES, { value: style, label: style }]
          }
          {...f.of("style")}
        />
        <InchInput label="Inside length" {...dims.of("L")} />
        <InchInput label="Inside width" {...dims.of("W")} />
        <InchInput label="Inside depth" {...dims.of("D")} />
      </FieldGrid>
      <div className="flex flex-wrap items-center gap-2">
        {!dieCut && (
          <Button size="sm" variant="outline" onClick={() => setBlankOpen((o) => !o)}>
            Suggest blank
          </Button>
        )}
        {inputs.blank && !dieCut && (
          <span className="text-muted-foreground text-xs">
            Blank on the quote: {inchesText(inputs.blank.w)} × {inchesText(inputs.blank.l)} in
          </span>
        )}
      </div>
      {old && (
        <div className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm">
          <span>
            That blank is for an earlier size, style or flute. The box now makes{" "}
            {inchesText(old.now.w)} × {inchesText(old.now.l)} in.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => f.set({ blank: fresh.blank, board: fresh.board })}
          >
            Take the new blank
            {freshLine &&
              `: ${freshLine.outs} out of a ${inchesText(freshLine.sheetW)} × ${inchesText(freshLine.sheetL)} sheet`}
          </Button>
        </div>
      )}
      {blankOpen && !dieCut && (
        <div className="bg-muted/50 space-y-2 rounded-lg p-3 text-sm">
          {!CUSTOM_BLANK_STYLES.includes(style) ? (
            <QuoteHint>
              Blank suggestions cover RSC, HSC, FOL and tray. Draw {style || "this style"} in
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
                  ({formatNumber((blank.w * blank.l) / 144)} sq ft · {style}, {flute} flute,
                  approximate allowances; confirm in ArtiosCAD)
                </span>
              </p>
              {!customFluteListed(flute) && (
                <p className="text-warning-ink text-xs">
                  There is no allowance for {flute} flute: this uses C's.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => putBlank({ sheetW: blank.w, sheetL: blank.l, outs: 1 })}
                >
                  Order sheets to this size
                </Button>
                {sheet && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => putBlank({ outs })}
                    disabled={outs < 1}
                  >
                    {outs >= 1
                      ? `Cut from the ${inchesText(sheet.sheetW)} × ${inchesText(sheet.sheetL)} sheet: ${outs} out`
                      : `Doesn't fit the ${inchesText(sheet.sheetW)} × ${inchesText(sheet.sheetL)} sheet`}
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
          {...f.orBlank("wastePct")}
          hint={
            inputs.wastePct === null ? `Default ${customRates(ctx).defaultWastePct}%` : undefined
          }
        />
        <NumberInput
          label="Overhead on labour"
          suffix="%"
          {...f.orBlank("overheadPct")}
          hint={inputs.overheadPct === null ? `Settings: ${ctx.settings.overheadPct}%` : undefined}
        />
      </FieldGrid>
    </QuoteSection>
  );
}

/**
 * The die sets the first board line's sheet size and outs (docs/quoting.md, "Finished size and sheet
 * size"). A quote whose sheet was typed keeps it until it is worked out from the die.
 */
function DieSection({ inputs, f, ctx, readOnly }: SectionProps) {
  const trim = boxesRatesOf(ctx).dcTrim;
  const [line, ...others] = inputs.board;
  const piece = inputs.blank ?? { w: 0, l: 0 };
  const setDie = (dieSheet: DieSheet, blank = inputs.blank) =>
    f.set({
      blank,
      board: [{ ...(line ?? newCustomBoardLine("Box")), dieSheet }, ...others],
    });
  /** The line on a sheet made to size for its die, no longer from stock. */
  const setMadeToSize = (dieSheet: DieSheet) =>
    line && f.set({ board: [withOptional({ ...line, dieSheet }, "stock", undefined), ...others] });
  // The outs and sheet typed, as a die: what the pieces leave of the sheet is its trim.
  const fromTyped = () => {
    const laid = withNumberOut(newDieSheet(trim), line?.outs ?? 1, piece);
    const typed = inputs.blank && line && withSheetSize(laid, piece, line);
    setDie(typed || laid);
  };
  const typedSheet = line !== undefined && !line.dieSheet && line.sheetW > 0 && line.sheetL > 0;
  const value = line?.dieSheet ?? newDieSheet(trim);
  const stock = line?.stock ? { sheetW: line.sheetW, sheetL: line.sheetL } : undefined;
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
            <Button size="sm" variant="outline" onClick={fromTyped}>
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
            stock={stock}
            onStock={(patch) => {
              // A size typed by hand is no longer the stock sheet's: the trim takes it up.
              const next = stock && withSheetSize(value, piece, { ...stock, ...patch });
              if (next) setMadeToSize(next);
            }}
            readOnly={readOnly}
          />
          {stock && !readOnly && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setMadeToSize({ ...value, trimW: trim, trimL: trim })}
            >
              Order a sheet made to size instead
            </Button>
          )}
        </>
      )}
    </QuoteSection>
  );
}

const BOARD_ADDS: ReadonlyArray<readonly [desc: string, label: string]> = [
  ["", "Board line"],
  ["Insert", "Insert"],
  ["Partitions", "Partitions"],
  ["Header / riser", "Display part"],
];

function BoardSection(p: SectionProps) {
  const { inputs, f, top } = p;
  const rows = rowsOf(inputs.board, (board) => f.set({ board }));
  const die = customDieLayout(inputs);
  const remove = (i: number) =>
    f.set({
      board: inputs.board.filter((_, j) => j !== i),
      // Operations keep pointing at the same line (rl-erp: del-board).
      ops: inputs.ops.map((op) =>
        op.boardIdx === null || op.boardIdx < i
          ? op
          : { ...op, boardIdx: op.boardIdx === i ? null : op.boardIdx - 1 },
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
      {inputs.board.map((line, i) => (
        <BoardLineRow
          key={i}
          i={i}
          line={line}
          blank={i === 0 ? inputs.blank : null}
          turns={customBlankTurns(inputs)}
          die={i === 0 ? die : null}
          {...p}
          f={rows.fields(i)}
          onTyped={(patch) => {
            const { stock: _was, dieSheet: _die, ...typed } = line;
            rows.replace(i, { ...typed, ...patch });
          }}
          onRemove={() => remove(i)}
        />
      ))}
      <ChipRow>
        {BOARD_ADDS.map(([desc, label], k) => (
          <Button
            key={label}
            size="sm"
            variant={k === 0 ? "outline" : "ghost"}
            onClick={() => rows.add(newCustomBoardLine(desc))}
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
  f,
  blank,
  turns,
  die,
  ctx,
  top,
  readOnly,
  onTyped,
  onRemove,
}: Pick<SectionProps, "ctx" | "top" | "readOnly"> & {
  readonly i: number;
  readonly line: CustomBoardLine;
  readonly f: FieldsOf<CustomBoardLine>;
  readonly blank: CustomInputs["blank"];
  /** That blank may lie either way round on a sheet. */
  readonly turns: boolean;
  /** The die that sets its sheet size and outs; null when they are typed. */
  readonly die: DieSheetLayout | null;
  /** A sheet size typed by hand: no longer the stock sheet's or the die's. */
  readonly onTyped: (patch: Partial<CustomBoardLine>) => void;
  readonly onRemove: () => void;
}) {
  const over = useOverLayout();
  const typed = fieldsOf(line, onTyped);
  const { board, sheetW, sheetL } = line;
  const trim = turns ? line.dieSheet : undefined;
  const pieces = blank ? [{ ...blank, trimW: trim?.trimW ?? 0, trimL: trim?.trimL ?? 0 }] : [];
  const fromStock = {
    pieces,
    rotate: turns,
    onUse: (sheet: Parameters<typeof stockSheetOnLine>[1]) =>
      f.set(stockSheetOnLine(line, sheet, blank, turns)),
  };
  const stock = useStockSheetDialog({
    board: board ?? defaultBoardSpec("SW"),
    ...fromStock,
    what: die ? "Die" : "Blank",
    readOnly,
  });
  const choosable = board && !isHexBoard(board);
  const worked = (key: string) => top?.values[`board.${i}.${key}`];
  const source = worked("source") as CustomCostSource | undefined;
  const perMSF = worked("perMSF");
  const setup = numberOf(worked("setup"));
  return (
    <LineItem
      title={line.desc || `Board line ${i + 1}`}
      hint={
        top && source
          ? `${formatInteger(numberOf(worked("sheets")))} sh · ${formatMoney(numberOf(worked("cost")))}`
          : undefined
      }
      onRemove={onRemove}
    >
      <FieldGrid cols={6}>
        <TextInput
          label="Used for"
          placeholder="Box, insert…"
          className="col-span-2"
          {...f.of("desc")}
        />
        {die ? (
          <QField label="Sheet size, from the die" className="col-span-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <b className="tabular-nums">
                {inchesText(die.sheetW)} × {inchesText(die.sheetL)} in
              </b>
              <span>{outText(die)}</span>
              {!readOnly && (
                <Button size="sm" variant="ghost" onClick={() => onTyped({})}>
                  Type them instead
                </Button>
              )}
            </div>
          </QField>
        ) : (
          <>
            <InchInput label="Sheet width" {...typed.of("sheetW")} />
            <InchInput label="Sheet length" {...typed.of("sheetL")} />
            <NumberInput
              label="Outs / sheet"
              hint={over.at(`board.${i}`, line.outs)}
              {...f.num("outs", 1)}
            />
          </>
        )}
        <NumberInput label="Pieces / unit" {...f.num("piecesPerUnit", 1)} />
      </FieldGrid>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Price the board from"
          value={board ? "book" : "typed"}
          options={[
            { value: "book", label: "Price books" },
            { value: "typed", label: "Typed $/sheet" },
          ]}
          onChange={(m) =>
            f.set(
              m === "book"
                ? { board: board ?? defaultBoardSpec("SW") }
                : { board: null, msfOverride: null },
            )
          }
        />
        {choosable && !readOnly && stock.button}
        {top && source && (
          <span className="text-muted-foreground text-xs">
            {CUSTOM_COST_SOURCE_TEXT[source]} {unitPriceText(numberOf(worked("costPerSheet")))}
            /sheet
            {typeof perMSF === "number" ? ` · ${formatMoney(perMSF)}/MSF` : ""}
            {setup > 0 ? ` · set-up ${formatMoney(setup)}` : ""}
          </span>
        )}
      </div>
      {choosable && stock.dialog}
      {board && (
        <BoardPicker
          value={board}
          onChange={(next) => f.set({ board: next })}
          ctx={ctx}
          msf={numberOf(worked("sheets")) * ((sheetW * sheetL) / 144000) || undefined}
          sheet={{ sheetW: Math.min(sheetW, sheetL), sheetL: Math.max(sheetW, sheetL) }}
          compact
          readOnly={readOnly}
          hex={fromStock}
        />
      )}
      {!board?.custom && (
        <FieldGrid cols={3}>
          <NumberInput
            label="$ per sheet"
            prefix="$"
            {...f.orBlank("costPerSheet")}
            hint={
              line.costPerSheet !== null
                ? "Your price beats the books"
                : board
                  ? "Blank = price books"
                  : "Type the sheet's cost"
            }
          />
          {board && (
            <NumberInput
              label="$ per MSF"
              prefix="$"
              {...f.orBlank("msfOverride")}
              hint={line.msfOverride === null ? "Blank = price books" : "Instead of the books"}
            />
          )}
        </FieldGrid>
      )}
    </LineItem>
  );
}

function OpsSection({ inputs, f, ctx, top }: SectionProps) {
  const R = customRatesInUse(ctx);
  const rows = rowsOf(inputs.ops, (ops) => f.set({ ops }));
  const centres = R.workcenters.filter((w) => w.active);
  const severalBoards = inputs.board.length > 1;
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
              <Button key={s.label} size="sm" variant="outline" onClick={() => rows.add(...s.ops)}>
                {s.label}
              </Button>
            ))}
          </ChipRow>
        </>
      )}
      {inputs.ops.map((op, i) => {
        const row = rows.fields(i);
        const centre = R.workcenters.find((w) => w.key === op.workcenterId);
        const unrated = centre ? noCentreRate(centre) : null;
        const worked = (key: string) => top?.values[`ops.${i}.${key}`];
        const hrs = worked("hrs");
        return (
          <LineItem
            key={i}
            title={op.desc || centre?.name || `Step ${i + 1}`}
            hint={
              typeof hrs === "number"
                ? `${formatNumber(hrs)} h · ${
                    unrated !== null
                      ? "no rate yet"
                      : `${formatMoney(numberOf(worked("cost")))} @ ${formatMoney(numberOf(worked("rate")))}/h`
                  }`
                : undefined
            }
            {...rows.moves(i)}
            onRemove={rows.onRemove(i)}
          >
            <FieldGrid cols={6}>
              <SelectInput
                label="Work centre"
                className="col-span-2"
                value={op.workcenterId}
                options={[
                  { value: "", label: "— Work centre —" },
                  ...centres.map((w) => ({
                    value: w.key,
                    label: `${w.name} · ${w.ratePerHr > 0 ? `${formatMoney(w.ratePerHr)}/h` : "no rate yet"}`,
                  })),
                  ...(op.workcenterId && !centres.some((w) => w.key === op.workcenterId)
                    ? [
                        {
                          value: op.workcenterId,
                          label: centre ? `${centre.name} (inactive)` : "(missing work centre)",
                        },
                      ]
                    : []),
                ]}
                onChange={(workcenterId) => {
                  const { setupMin, runPerHr, basis, desc } = newCustomOp(R, workcenterId);
                  // A description the estimator typed stays (rl-erp).
                  const typed =
                    op.desc !== "" &&
                    op.desc !== centre?.name &&
                    !CUSTOM_QUICK_OPS.some(([, label]) => label === op.desc);
                  row.set({
                    workcenterId,
                    setupMin,
                    runPerHr,
                    basis,
                    boardIdx: null,
                    desc: typed ? op.desc : desc,
                  });
                }}
              />
              <TextInput
                label="What"
                placeholder="Describe the step"
                className="col-span-2"
                {...row.of("desc")}
              />
              <NumberInput label="Set-up" suffix="min" {...row.num("setupMin")} />
              <NumberInput label="Run / hr" {...row.num("runPerHr")} />
              <SelectInput
                label="Counted per"
                className="col-span-2"
                value={
                  op.basis === "units"
                    ? "units"
                    : op.boardIdx !== null && severalBoards
                      ? `sheets:${op.boardIdx}`
                      : "sheets"
                }
                options={[
                  { value: "units", label: "Finished unit" },
                  { value: "sheets", label: "Sheet (all board)" },
                  ...(severalBoards
                    ? inputs.board.map((line, j) => ({
                        value: `sheets:${j}`,
                        label: `Sheet: ${line.desc || `line ${j + 1}`}`,
                      }))
                    : []),
                ]}
                onChange={(per) => {
                  const [basis, line] = per.split(":");
                  row.set({
                    basis: basis === "units" ? "units" : "sheets",
                    boardIdx: line === undefined ? null : Number(line),
                  });
                }}
              />
              <NumberInput
                label="Crew"
                {...row.orBlank("crew")}
                hint={op.crew === null ? `Standard ${centre?.crew ?? 1}` : undefined}
              />
            </FieldGrid>
            {unrated !== null && <p className="text-warning-ink text-xs">{unrated}</p>}
          </LineItem>
        );
      })}
      <ChipRow>
        {CUSTOM_QUICK_OPS.map(([k, label]) => ({ label, ops: readyMadeSteps(R, k, label) }))
          .filter(({ ops }) => ops.length > 0)
          .map(({ label, ops }) => (
            <Button key={label} size="sm" variant="ghost" onClick={() => rows.add(...ops)}>
              + {label}
            </Button>
          ))}
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            rows.add({
              workcenterId: "",
              desc: "",
              setupMin: 0,
              runPerHr: 0,
              basis: "units",
              boardIdx: null,
              crew: null,
            })
          }
        >
          + Other step
        </Button>
      </ChipRow>
    </QuoteSection>
  );
}

/** Quotes saved before every type had the same Extras section keep their own list, priced as it was. */
function OwnExtrasSection({ inputs, f, top }: SectionProps) {
  const rows = rowsOf(inputs.extras, (extras) => f.set({ extras }));
  return (
    <QuoteSection
      title="Cost lines"
      hint="extras saved in this quote's own list; add new ones under Extras"
    >
      {inputs.extras.map((x, i) => {
        const row = rows.fields(i);
        return (
          <LineItem
            key={i}
            title={x.desc || `Extra ${i + 1}`}
            hint={
              top
                ? `${formatMoney(x.cost * (x.per === "job" ? 1 : top.qty))} at ${formatInteger(top.qty)} · ${x.markup ? "+ margin" : "at cost"}`
                : undefined
            }
            onRemove={rows.onRemove(i)}
          >
            <FieldGrid cols={4}>
              <TextInput
                label="Description"
                placeholder="e.g. Printed header card"
                className="col-span-2 sm:col-span-1"
                {...row.of("desc")}
              />
              <NumberInput label="Cost" prefix="$" {...row.num("cost")} />
              <SelectInput
                label="Per"
                options={[
                  { value: "unit", label: "Per unit" },
                  { value: "job", label: "Per job" },
                ]}
                {...row.of("per")}
              />
              <div className="flex items-end">
                <CheckChip {...row.tick("markup")}>Add margin</CheckChip>
              </div>
            </FieldGrid>
          </LineItem>
        );
      })}
    </QuoteSection>
  );
}

const BILLING: ReadonlyArray<{ readonly value: CustomTooling["billing"]; readonly label: string }> =
  [
    { value: "separate", label: "Bill separately" },
    { value: "amortize", label: "Spread into unit price" },
    { value: "absorb", label: "We absorb it" },
  ];

function ToolingSection({ inputs, f, onChange }: SectionProps) {
  const rows = rowsOf(inputs.tooling, (tooling) => f.set({ tooling }));
  const freight = within(f, "freight");
  return (
    <QuoteSection title="Tooling & freight">
      <FieldGrid cols={3}>
        <DieNumberInput
          label="Die number"
          value={inputs.dieRef ?? ""}
          onChange={(typed) => onChange(withOptional(inputs, "dieRef", typed || undefined))}
        />
      </FieldGrid>
      {inputs.tooling.map((t, i) => {
        const row = rows.fields(i);
        const name = t.desc || `Tooling ${i + 1}`;
        const separate = t.billing === "separate";
        return (
          <LineItem key={i} title={name} onRemove={rows.onRemove(i)}>
            <FieldGrid cols={3}>
              <TextInput
                label="Tooling"
                placeholder="e.g. Steel rule die"
                className="col-span-2 sm:col-span-1"
                {...row.of("desc")}
              />
              <NumberInput
                label="Cost"
                prefix="$"
                disabled={isFreeTooling(t.status) || (separate && hasNoAmount(t))}
                {...row.num("cost")}
              />
              <SelectInput label="How it's billed" options={BILLING} {...row.of("billing")} />
              {separate && (
                <ToolingStateFields
                  what={name}
                  className="col-span-full"
                  value={t}
                  onChange={(state) => rows.replace(i, withToolingState(t, state))}
                />
              )}
            </FieldGrid>
          </LineItem>
        );
      })}
      <ChipRow>
        {(
          [
            ["Cutting die", "Cutting die"],
            ["Print plates", "Print plates"],
            ["", "Other tooling"],
          ] as const
        ).map(([desc, label]) => (
          <Button
            key={label}
            size="sm"
            variant={desc ? "ghost" : "outline"}
            onClick={() => rows.add({ desc, cost: 0, billing: "separate" })}
          >
            + {label}
          </Button>
        ))}
      </ChipRow>
      <FieldGrid cols={2}>
        <NumberInput label="Freight (per order)" prefix="$" {...freight.num("cost")} />
        <SelectInput
          label="Freight billing"
          options={[
            { value: "separate", label: "Bill separately" },
            { value: "include", label: "Include in price" },
          ]}
          {...freight.of("billing")}
        />
      </FieldGrid>
    </QuoteSection>
  );
}

export function CustomRates({ value, onChange }: RatesEditorProps) {
  const R = useMemo(() => mergeRates(CUSTOM_DEFAULT_RATES, value), [value]);
  const { shown, machineOf } = useMachineFedRates("custom", R);
  const f = ratesOf(shown, CUSTOM_DEFAULT_RATES, (patch) => onChange({ ...R, ...patch }));
  const rows = rowsOf(R.workcenters, (workcenters) => f.set({ workcenters }));
  const outside = useAtomValue(outsideProcessesAtom);
  const processes = AsyncResult.isSuccess(outside) ? outside.value : [];
  const [newKey, setNewKey] = useState("");
  const keyOk = /^[a-z0-9_]+$/.test(newKey) && !R.workcenters.some((w) => w.key === newKey);
  return (
    <div className="space-y-4">
      <QuoteSection title="Custom quotes" hint="New quotes copy these; each quote can change them">
        <FieldGrid cols={4}>
          <NumberInput
            label="Default margin"
            suffix="%"
            {...f.rate("defaultMarginPct")}
            min={undefined}
          />
          <NumberInput label="Board waste" suffix="%" {...f.rate("defaultWastePct")} />
          <NumberInput
            label="Minimum order"
            prefix="$"
            {...f.rate("minOrderCharge", { hint: "0 = none" })}
          />
          <QField label="Default quantities">
            <QuantityListInput
              value={R.columns}
              onChange={(columns) => f.set({ columns: columns.length ? columns : R.columns })}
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
          const sentOut = w.kind === "outside";
          const from = sentOut ? null : machineOf(w.machineCode);
          const start = CUSTOM_DEFAULT_RATES.workcenters.find((d) => d.key === w.key);
          const row = ratesOf(w, start, (patch) => rows.change(i, patch));
          const process = w.outsideProcessCode;
          return (
            <LineItem
              key={w.key}
              title={w.name || w.key}
              hint={<code className="font-mono">{w.key}</code>}
              onRemove={start ? undefined : rows.onRemove(i)}
            >
              <FieldGrid cols={6}>
                <TextInput label="Name" className="col-span-2" {...row.of("name")} />
                <NumberInput
                  label="Rate"
                  prefix="$"
                  suffix="/hr"
                  {...row.rate("ratePerHr", { from })}
                />
                <NumberInput
                  label="Standard crew"
                  disabled={from !== null}
                  {...row.num("crew", 1)}
                />
                <NumberInput
                  label="Set-up"
                  suffix="min"
                  disabled={fedBy(from, "setup")}
                  {...row.num("defaultSetupMin")}
                />
                <NumberInput
                  label="Run / hr"
                  disabled={fedBy(from, "speed")}
                  {...row.num("defaultRunPerHr")}
                />
                <SelectInput
                  label="Kind"
                  value={w.kind}
                  options={[
                    { value: "machine", label: "Machine" },
                    { value: "manual", label: "Manual" },
                    { value: "outside", label: "Outside" },
                  ]}
                  onChange={(kind) =>
                    row.set(kind === "outside" ? { kind } : { kind, outsideProcessCode: null })
                  }
                />
                <SelectInput
                  label="Counts"
                  options={[
                    { value: "sheets", label: "Sheets" },
                    { value: "pcs", label: "Pieces" },
                    { value: "boxes", label: "Boxes" },
                  ]}
                  {...row.of("unitLabel")}
                />
                <MachineCodeField rates={!sentOut} {...row.of("machineCode")} />
                {sentOut && (
                  <SelectInput
                    label="Outside process"
                    className="col-span-2"
                    value={process ?? ""}
                    options={[
                      { value: "", label: "— None —" },
                      ...processes.map((p) => ({ value: p.code, label: p.description || p.code })),
                      ...(process && !processes.some((p) => p.code === process)
                        ? [{ value: process, label: process }]
                        : []),
                    ]}
                    onChange={(code) => row.set({ outsideProcessCode: code || null })}
                    hint={
                      !process
                        ? "Pick a process, or Outwork doesn't know the step is sent out"
                        : !w.machineCode
                          ? "Pick an RL One machine too, or the step stays off the route"
                          : undefined
                    }
                  />
                )}
                <div className="flex items-end">
                  <CheckChip {...row.tick("active")}>Active</CheckChip>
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
            size="sm"
            variant="outline"
            disabled={!keyOk}
            onClick={() => {
              rows.add({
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
