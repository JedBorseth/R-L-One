import { LIMITS } from "@rl-one/domain";
import {
  type BaseInputs,
  BOX_TYPES,
  type BoxesInputs,
  boxStockPieces,
  boxTypeOf as boxType,
  DIE_CUTTER_LABELS,
  DIE_CUTTERS,
  type DieCutter,
  type DieProcessInputs,
  dieSheetShown,
  firstRollStock,
  inchesText,
  largestSheet,
  type PadRollStock,
  padOffRoll,
  padOnRollStock,
  type QuotingContext,
  rollPadLayout,
  sheeterRates,
  stockSheetOnBox,
  strippedByHand,
} from "@rl-one/domain/quoting";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  CheckChip,
  FieldRow,
  InchInput,
  InlineField,
  NumberInput,
  QField,
  QuoteForm,
  QuoteHint,
  QuoteSection,
  Segmented,
  SelectInput,
  span,
  TextInput,
} from "../fields.tsx";
import { useOverLayout } from "../over-layout.tsx";
import { RollPriceLinks } from "../price-book-link.tsx";
import { StockSheetDialog } from "../stock-sheets-card.tsx";
import { hasNoAmount, ToolingStateFields, withToolingState } from "../to-confirm.tsx";
import { PrintFields } from "./boxes/print-fields.tsx";
import { BoxesRates } from "./boxes/rates-editor.tsx";
import {
  Allowances,
  BoardSection,
  type BoxFormProps,
  BoxPricing,
  BoxShipping,
  BoxStockSheets,
  ConvertedSize,
  convertedSizes,
  IdOdSelect,
  LiveLine,
  MachinesSection,
  OrderSheetSection,
  PrintSection,
  ratesFor,
  SCORES_HELP,
  ScoreNote,
  type SetInputs,
  SheetAndScores,
  summary,
  useSet,
} from "./boxes/shared.tsx";
import { DieNumberInput } from "./die-number-input.tsx";
import { DieProcessesFields } from "./die-processes-fields.tsx";
import { DieSheetFields } from "./die-sheet-fields.tsx";
import { withOptional } from "./flags.ts";
import { JobPrintSection } from "./job-print-section.tsx";

/**
 * Input forms for the box quote types (engine: @rl-one/domain quoting/types/boxes.ts, a port
 * of rl-erp's boxpad.js). The editor draws the quantities and prices; these draw everything
 * else, with live hints (the sizes the other way round, the sheet and its mill scores, number up,
 * trim) from the inputs and `result`. Freight and
 * pallets (`BoxShipping`), the margin (`BoxPricing`) and the stock sheets (`BoxStockSheets`)
 * are separate pieces the editor places.
 */

export { BoxesRates, BoxPricing, BoxShipping, BoxStockSheets };

/** Length, width and depth, each with its size the other way round (ID or OD) under it. */
function SizeFields({
  inputs,
  set,
  ctx,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
}) {
  const other = convertedSizes(inputs, ctx);
  const under = (dimension: "length" | "width" | "depth", inches: number | undefined) =>
    other && inches !== undefined ? (
      <ConvertedSize word={other.word} dimension={dimension} inches={inches} />
    ) : undefined;
  return (
    <>
      <InchInput
        label="Length"
        className={span(2)}
        value={inputs.L}
        onChange={(L) => set({ L })}
        hint={under("length", other?.L)}
      />
      <InchInput
        label="Width"
        className={span(2)}
        value={inputs.W}
        onChange={(W) => set({ W })}
        hint={under("width", other?.W)}
      />
      <InchInput
        label="Depth"
        className={span(2)}
        value={inputs.D}
        onChange={(D) => set({ D })}
        hint={under("depth", other?.D)}
      />
    </>
  );
}

function GlueTab({
  inputs,
  set,
  className = span(2),
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly className?: string | undefined;
}) {
  return (
    <InchInput
      label="Glue tab"
      className={className}
      value={inputs.glueTab}
      onChange={(v) => set({ glueTab: v })}
    />
  );
}

/** Slotted boxes: RSC, HSC, FOL and sleeves. */
export function SlottedForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, readOnly } = props;
  const set = useSet(inputs, onChange);
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Box"
        help={
          <>
            <Allowances inputs={inputs} ctx={ctx} />
            <p>The standard glue tab is 1.625 in. {SCORES_HELP}</p>
          </>
        }
      >
        <FieldRow>
          <SelectInput
            label="Style"
            className={span(3)}
            value={inputs.flaps}
            options={[
              { value: "RSC", label: "RSC" },
              { value: "HSC", label: "HSC" },
              { value: "FOL", label: "FOL" },
              { value: "SLEEVE", label: "Sleeve" },
            ]}
            onChange={(flaps) => set({ flaps })}
          />
          <SizeFields inputs={inputs} set={set} ctx={ctx} />
          <GlueTab inputs={inputs} set={set} className={span(3)} />
          <IdOdSelect inputs={inputs} set={set} ctx={ctx} className={span(3)} />
          <ScoreNote
            inputs={inputs}
            set={set}
            label="Score notes"
            placeholder="e.g. depth scores at 10 and 12"
            className={span(4)}
          />
          <SheetAndScores inputs={inputs} ctx={ctx} className={span(5)} onChange={onChange} />
        </FieldRow>
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <PrintSection inputs={inputs} set={set} ctx={ctx} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx} />
      <OrderSheetSection inputs={inputs} set={set} ctx={ctx} readOnly={readOnly} />
    </QuoteForm>
  );
}

/** Trays shipped flat, from inside sizes. */
export function TrayForm(props: BoxFormProps) {
  return <FlatForm {...props} title="Tray" note={TRAY_NOTE} />;
}

/** 5-panel wraps shipped flat, from inside sizes. */
export function WrapForm(props: BoxFormProps) {
  return <FlatForm {...props} title="Wrap" />;
}

/** Which form makes the trays this one doesn't. */
const TRAY_NOTE =
  "For a roll-over tray, which is cut on a die, start a Die cut quote and pick it under Shape.";

/** Says when nothing checks the sheet against the die cutter: Setup has no size for it. */
const cutterSizeHint = (ctx: QuotingContext, cutter: DieCutter) =>
  largestSheet(ctx.machines, ratesFor(ctx).machines.find((m) => m.key === cutter)?.machineCode) ===
  null
    ? "Setup has no largest sheet for it, so the size isn't checked"
    : undefined;

function FlatForm({
  title,
  note,
  ...props
}: BoxFormProps & { readonly title: string; readonly note?: string }) {
  const { inputs, onChange, ctx, readOnly } = props;
  const set = useSet(inputs, onChange);
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title={title}
        help={
          <>
            <Allowances inputs={inputs} ctx={ctx} />
            <p>{SCORES_HELP}</p>
          </>
        }
      >
        <FieldRow>
          <SizeFields inputs={inputs} set={set} ctx={ctx} />
          <IdOdSelect inputs={inputs} set={set} ctx={ctx} className={span(3)} />
          <ScoreNote
            inputs={inputs}
            set={set}
            label="Score notes"
            placeholder="e.g. score at 5.5 in"
            className={span(6)}
          />
          <SheetAndScores inputs={inputs} ctx={ctx} className={span(6)} onChange={onChange} />
        </FieldRow>
        {note && <QuoteHint>{note}</QuoteHint>}
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <PrintSection inputs={inputs} set={set} ctx={ctx} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx} />
      <OrderSheetSection inputs={inputs} set={set} ctx={ctx} readOnly={readOnly} />
    </QuoteForm>
  );
}

const SPECIALTY_TYPES = BOX_TYPES.filter((b) =>
  ["two-piece", "dw-fol-rsc", "manual"].includes(b.key),
).map((b) => ({
  value: b.key,
  label: b.label,
}));

/** Specialty boxes: two-piece, FOL top with RSC bottom, a manual blank. */
export function SpecialtyForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, readOnly } = props;
  const set = useSet(inputs, onChange);
  const bt = boxType(inputs.boxType);
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection title="Box" help={<p>The standard glue tab is 1.625 in.</p>}>
        <FieldRow>
          <SelectInput
            label="Type of box"
            className={span(4)}
            value={inputs.boxType}
            options={SPECIALTY_TYPES}
            onChange={(boxType) => set({ boxType })}
          />
          {bt.uses === "LW" ? (
            <>
              <InchInput
                label="Blank width"
                className={span(3)}
                value={inputs.W}
                onChange={(W) => set({ W })}
              />
              <InchInput
                label="Blank length"
                className={span(3)}
                value={inputs.L}
                onChange={(L) => set({ L })}
              />
            </>
          ) : (
            <>
              <SizeFields inputs={inputs} set={set} ctx={ctx} />
              {bt.uses === "LWDT" && <GlueTab inputs={inputs} set={set} />}
            </>
          )}
        </FieldRow>
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <PrintSection inputs={inputs} set={set} ctx={ctx} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx} />
      <OrderSheetSection inputs={inputs} set={set} ctx={ctx} readOnly={readOnly} />
    </QuoteForm>
  );
}

/** How the custom sheet and die cut layouts are worked out, for the section's help. */
function layoutHelp(inputs: BoxesInputs, R: ReturnType<typeof ratesFor>) {
  if (inputs.style === "diecut") {
    return (
      <p>
        The finished size is the size of the die, every piece it cuts out. The sheet size is what
        you buy: the finished size and the trim. A new quote takes {inchesText(R.dcTrim)}" of trim
        (both sides together): type over it for more or less, or type the sheet size and the trim
        follows. Type over the finished size when the pieces nest.{" "}
        {R.dcGutter > 0
          ? `Pieces are spaced ${inchesText(R.dcGutter)}" apart.`
          : "Pieces share cut lines, with no gap between them."}{" "}
        A custom sheet adds ${R.padCustomSetup} one-time.
      </p>
    );
  }
  return <p>A custom sheet adds ${R.padCustomSetup} one-time, so it only wins at volume.</p>;
}

/**
 * A die cut quote's sizes: one piece, the number out, the finished size, the trim and the sheet,
 * made to size or cut from stock. A quote saved with its sheet set by hand keeps it until it is
 * worked out from the die.
 */
function DieCutSheet({
  inputs,
  set,
  R,
  readOnly,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly R: ReturnType<typeof ratesFor>;
  readonly readOnly: boolean;
}) {
  const ps = inputs.padSheet;
  const [choosing, setChoosing] = useState(false);
  const { pieces, rotate } = boxStockPieces(inputs, R);
  const [piece] = pieces;
  const flat = inputs.dcShape === "flat";
  const sheet = dieSheetShown(inputs, R);
  if (ps.mode === "manual") {
    return (
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <SheetByHand inputs={inputs} set={set} />
        </div>
        {!readOnly && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => set({ dieSheet: sheet, padSheet: { ...ps, mode: "custom" } })}
          >
            Work it out from the die
          </Button>
        )}
      </div>
    );
  }
  const stock = ps.mode === "stock";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Sheet to cut from"
          value={ps.mode}
          options={[
            { value: "custom", label: "Custom sheet" },
            { value: "stock", label: "Stock sheet" },
          ]}
          onChange={(mode) => {
            set({ padSheet: { ...ps, mode } });
            if (mode === "stock") setChoosing(true);
          }}
        />
        {stock && !readOnly && (
          <Button type="button" variant="outline" size="sm" onClick={() => setChoosing(true)}>
            Choose from stock…
          </Button>
        )}
      </div>
      <DieSheetFields
        value={sheet}
        onChange={(dieSheet) => set({ dieSheet })}
        piece={{ w: piece?.w ?? 0, l: piece?.l ?? 0 }}
        onPiece={
          flat
            ? ({ w, l }) =>
                set({
                  ...(w === undefined ? {} : { W: w }),
                  ...(l === undefined ? {} : { L: l }),
                })
            : undefined
        }
        pieceNote={flat ? "cut out, flat" : "flat, from the inside sizes above"}
        gutter={R.dcGutter}
        stock={stock ? { sheetW: ps.stockW, sheetL: ps.stockL } : undefined}
        onStock={({ sheetW, sheetL }) =>
          set({
            padSheet: { ...ps, stockW: sheetW ?? ps.stockW, stockL: sheetL ?? ps.stockL },
          })
        }
        readOnly={readOnly}
      />
      {!inputs.dieSheet && !stock && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">
            Quoted before die-cut sheets had trim: it keeps its sheet and price until you change it.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => set({ dieSheet: { ...sheet, trimW: R.dcTrim, trimL: R.dcTrim } })}
          >
            Add {inchesText(R.dcTrim)}" trim
          </Button>
        </div>
      )}
      <StockSheetDialog
        open={choosing}
        onOpenChange={setChoosing}
        board={inputs.board}
        pieces={pieces}
        rotate={rotate}
        readOnly={readOnly}
        what="Die"
        onUse={(picked) => {
          const next = stockSheetOnBox(inputs, picked, R);
          if (next) set(next);
        }}
      />
    </>
  );
}

/** The sheet and number up typed by hand. */
function SheetByHand({ inputs, set }: { readonly inputs: BoxesInputs; readonly set: SetInputs }) {
  const over = useOverLayout();
  const line = inputs.orderSheets[0] ?? {
    auto: false,
    sheetW: 0,
    sheetL: 0,
    up: 1,
    oversPct: null,
  };
  const setLine = (patch: Partial<typeof line>) =>
    set({ orderSheets: [{ ...line, ...patch, auto: false }] });
  return (
    <FieldRow>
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
      <NumberInput
        label="Number out"
        className={span(3)}
        min={1}
        value={line.up}
        whole
        onChange={(v) => setLine({ up: Math.max(1, Math.round(v ?? 1)) })}
        hint={over.at("sheet", line.up)}
      />
    </FieldRow>
  );
}

/**
 * Custom sheet, stock sheet or by hand, with the layout line (pads). Picking Stock sheet
 * opens the stock sheets on hand to choose one there and then.
 */
function SheetLayoutFields({
  inputs,
  set,
  result,
  R,
  readOnly,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly result: BoxFormProps["result"];
  readonly R: ReturnType<typeof ratesFor>;
  readonly readOnly: boolean;
}) {
  const over = useOverLayout();
  const ps = inputs.padSheet;
  const [choosing, setChoosing] = useState(false);
  const { pieces, rotate } = boxStockPieces(inputs, R);
  const line = inputs.orderSheets[0] ?? {
    auto: false,
    sheetW: 0,
    sheetL: 0,
    up: 1,
    oversPct: null,
  };
  const lay = summary(result, /per sheet$/);
  const setLine = (patch: Partial<typeof line>) =>
    set({ orderSheets: [{ ...line, ...patch, auto: false }] });
  return (
    <>
      <FieldRow>
        <QField label="Cut from" className={span(8)}>
          <Segmented
            label="Sheet to cut from"
            value={ps.mode}
            options={[
              { value: "custom", label: "Custom sheet" },
              { value: "stock", label: "Stock sheet" },
              { value: "manual", label: "By hand" },
            ]}
            onChange={(mode) => {
              set({ padSheet: { ...ps, mode } });
              if (mode === "stock") setChoosing(true);
            }}
          />
        </QField>
        {ps.mode === "manual" ? (
          <>
            <InchInput
              label="Sheet width"
              className={span(2)}
              value={line.sheetW}
              onChange={(sheetW) => setLine({ sheetW })}
            />
            <InchInput
              label="Sheet length"
              className={span(2)}
              value={line.sheetL}
              onChange={(sheetL) => setLine({ sheetL })}
            />
            <NumberInput
              label="Number up"
              className={span(2)}
              min={1}
              value={line.up}
              whole
              onChange={(v) => setLine({ up: Math.max(1, Math.round(v ?? 1)) })}
              hint={over.at("sheet", line.up)}
            />
          </>
        ) : (
          <>
            <InchInput
              label="Stock sheet W"
              className={span(2)}
              value={ps.stockW}
              onChange={(stockW) => set({ padSheet: { ...ps, stockW } })}
            />
            <InchInput
              label="Stock sheet L"
              className={span(2)}
              value={ps.stockL}
              onChange={(stockL) => set({ padSheet: { ...ps, stockL } })}
            />
            {ps.mode === "stock" && !readOnly && (
              <div className={cn(span(2), "flex items-end")}>
                <Button type="button" variant="outline" size="sm" onClick={() => setChoosing(true)}>
                  Choose from stock…
                </Button>
              </div>
            )}
          </>
        )}
      </FieldRow>
      <StockSheetDialog
        open={choosing}
        onOpenChange={setChoosing}
        board={inputs.board}
        pieces={pieces}
        rotate={rotate}
        readOnly={readOnly}
        what="Pad"
        onUse={(sheet) => {
          const next = stockSheetOnBox(inputs, sheet, R);
          if (next) set({ board: next.board, padSheet: next.padSheet });
        }}
      />
      {ps.mode === "manual" ? (
        <LiveLine>
          Cutting <b>{line.up} up</b> from {inchesText(line.sheetW)} × {inchesText(line.sheetL)}.
        </LiveLine>
      ) : lay ? (
        <LiveLine>{lay}</LiveLine>
      ) : (
        <LiveLine>The pad doesn't fit on that sheet.</LiveLine>
      )}
    </>
  );
}

/** The die: its number, new or existing, and a new one's one-time cost. */
function DieFields({ inputs, set }: { readonly inputs: BoxesInputs; readonly set: SetInputs }) {
  return (
    <>
      <DieNumberInput
        label="Die number"
        className={span(6)}
        value={inputs.die.number}
        onChange={(number) => set({ die: { ...inputs.die, number } })}
      />
      <NumberInput
        toCustomer
        label="New die (one-time)"
        className={span(3)}
        prefix="$"
        min={0}
        disabled={hasNoAmount(inputs.die)}
        value={inputs.die.cost}
        onChange={(v) => set({ die: { ...inputs.die, cost: v ?? 0 } })}
      />
      <ToolingStateFields
        what="New die"
        className={`self-end ${span(3)}`}
        value={inputs.die}
        onChange={(state) => set({ die: withToolingState(inputs.die, state) })}
      />
    </>
  );
}

/** How hard the waste is to strip by hand, on the cutters that need it. */
function StrippingField({
  inputs,
  set,
  R,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly R: ReturnType<typeof ratesFor>;
}) {
  return (
    <InlineField label="Stripping">
      <Segmented
        label="Stripping difficulty"
        value={String(inputs.stripDiff)}
        options={["0", "1", "2", "3", "4"].map((v) => ({
          value: v,
          label: v === "0" ? "None" : v,
        }))}
        onChange={(v) => set({ stripDiff: Number(v) })}
      />
      <span className="text-muted-foreground text-xs">
        by hand, ${R.stripPerPc.toFixed(3)}/pc per level
      </span>
    </InlineField>
  );
}

const DIE_CUTTER_OPTIONS = DIE_CUTTERS.map((value) => ({
  value,
  label: DIE_CUTTER_LABELS[value],
}));

const MADE_FROM = [
  { value: "board", label: "Board" },
  { value: "roll", label: "Roll stock" },
];

/** Whether the pads are cut from sheets of board or off a roll. */
function PadMadeFrom({ inputs, onChange, ctx }: Pick<BoxFormProps, "inputs" | "onChange" | "ctx">) {
  return (
    <InlineField label="Made from">
      <Segmented
        label="Made from"
        value={inputs.rollStock ? "roll" : "board"}
        options={MADE_FROM}
        onChange={(v) => {
          if (v === "roll") {
            if (!inputs.rollStock) onChange(padOnRollStock(inputs, firstRollStock(ctx)));
          } else if (inputs.rollStock) {
            const { jobPrint: _, ...rest } = padOffRoll(inputs) as BoxesInputs & BaseInputs;
            onChange(rest);
          }
        }}
      />
    </InlineField>
  );
}

/** Pads cut off a roll: sheeted to size, or sheeted and die cut. */
function PadRollForm(props: BoxFormProps & { readonly stock: PadRollStock }) {
  const { inputs, stock, onChange, ctx, result, readOnly } = props;
  const over = useOverLayout();
  const set = useSet(inputs, onChange);
  const R = ratesFor(ctx);
  const chips = useMemo(() => sheeterRates(ctx).chips, [ctx]);
  const setStock = (patch: Partial<PadRollStock>) => set({ rollStock: { ...stock, ...patch } });
  const line = inputs.orderSheets[0];
  const lay = rollPadLayout(inputs, R, ctx);
  const dieCut = stock.cut === "die";
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Pad"
        help={
          <p>
            Sheeted: the sheeter cuts the pads to size, as many across the roll as fit. Die cut: it
            cuts sheets the roll's full width and a die cuts the pads. The pads are tried both ways
            round on each roll width, and the one that wastes least is used.
          </p>
        }
      >
        <PadMadeFrom inputs={inputs} onChange={onChange} ctx={ctx} />
        <FieldRow>
          <InchInput
            label="Pad length"
            className={span(3)}
            value={inputs.L}
            onChange={(L) => set({ L })}
          />
          <InchInput
            label="Pad width"
            className={span(3)}
            value={inputs.W}
            onChange={(W) => set({ W })}
          />
          <ScoreNote
            inputs={inputs}
            set={set}
            label="Scores / slots"
            placeholder="e.g. score at 5.5 in"
            className={span(6)}
          />
        </FieldRow>
        <FieldRow>
          <QField label="How it's cut" className={span(4)}>
            <Segmented
              label="How it's cut"
              value={stock.cut}
              options={[
                { value: "sheeted", label: "Sheeted" },
                { value: "die", label: "Die cut" },
              ]}
              onChange={(cut) => setStock({ cut })}
            />
          </QField>
          <NumberInput
            label="Roll width"
            className={span(2)}
            suffix="in"
            allowBlank
            min={0}
            value={stock.rollW}
            placeholder={stock.rollW === null && lay ? `best: ${inchesText(lay.rollW)}` : "best"}
            onChange={(v) => setStock({ rollW: v && v > 0 ? v : null })}
          />
          {dieCut && (
            <>
              <NumberInput
                label="Number out"
                className={span(2)}
                allowBlank
                min={1}
                value={stock.numberOut}
                placeholder={stock.numberOut === null && lay ? `most: ${lay.out}` : "most"}
                whole
                onChange={(v) => setStock({ numberOut: v && v > 0 ? Math.round(v) : null })}
                hint={over.at("roll", stock.numberOut)}
              />
              <NumberInput
                label="Die trim"
                className={span(2)}
                suffix="in"
                allowBlank
                min={0}
                value={stock.trim}
                placeholder={inchesText(R.dcTrim)}
                onChange={(trim) => setStock({ trim })}
              />
            </>
          )}
          <NumberInput
            label="Overs"
            className={span(2)}
            suffix="%"
            allowBlank
            min={0}
            max={LIMITS.overs}
            value={line?.oversPct ?? null}
            placeholder={String(ctx.settings.oversPct)}
            onChange={(oversPct) =>
              set({
                orderSheets: [{ auto: true, sheetW: 0, sheetL: 0, up: 1, ...line, oversPct }],
              })
            }
          />
        </FieldRow>
        <LiveLine>
          {lay ? summary(result, "Off the roll") : "The pad doesn't fit on the roll."}
        </LiveLine>
      </QuoteSection>
      <QuoteSection
        title="Roll stock"
        hint="priced per ton"
        help={<p>The reference prices fill cost and weight; edit them in Quoting rates.</p>}
      >
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <Button
              key={c.label}
              type="button"
              size="sm"
              variant={stock.material === c.label ? "secondary" : "ghost"}
              aria-pressed={stock.material === c.label}
              onClick={() => onChange(padOnRollStock(inputs, c))}
            >
              {c.label}
            </Button>
          ))}
        </div>
        <FieldRow>
          <TextInput
            label="Material"
            className={span(6)}
            value={stock.material}
            onChange={(material) => setStock({ material })}
          />
          <NumberInput
            label="Cost per ton"
            className={span(3)}
            prefix="$"
            min={0}
            value={stock.costPerTon}
            onChange={(v) => setStock({ costPerTon: v ?? 0 })}
          />
          <NumberInput
            label="Weight per MSF"
            className={span(3)}
            suffix="lb"
            min={0}
            value={stock.weightPerMSF}
            onChange={(v) => setStock({ weightPerMSF: v ?? 0 })}
          />
        </FieldRow>
        <RollPriceLinks rates="Prices on Quoting rates" />
      </QuoteSection>
      {dieCut && (
        <QuoteSection
          title="Die"
          hint="a new die is billed separately"
          help={
            <p>
              The number names the die, new or existing. A new die is billed as its own line. A
              number with no cost is a die they already have: no die charge on this quote.
            </p>
          }
        >
          <FieldRow>
            <SelectInput
              label="Die cutter"
              className={span(3)}
              value={inputs.dcMachine}
              options={DIE_CUTTER_OPTIONS}
              hint={cutterSizeHint(ctx, inputs.dcMachine)}
              onChange={(dcMachine) => set({ dcMachine })}
            />
            <DieFields inputs={inputs} set={set} />
          </FieldRow>
          {strippedByHand(inputs.dcMachine) && <StrippingField inputs={inputs} set={set} R={R} />}
        </QuoteSection>
      )}
      <JobPrintSection inputs={inputs as BoxesInputs & BaseInputs} onChange={onChange} />
    </QuoteForm>
  );
}

/** Pads: cut several up from a stock or custom sheet of board, or off a roll. */
export function PadForm(props: BoxFormProps) {
  const { rollStock } = props.inputs;
  return rollStock ? <PadRollForm {...props} stock={rollStock} /> : <PadBoardForm {...props} />;
}

function PadBoardForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, result, readOnly } = props;
  const set = useSet(inputs, onChange);
  const R = ratesFor(ctx);
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Pad"
        help={
          <>
            {layoutHelp(inputs, R)}
            <p>{SCORES_HELP}</p>
          </>
        }
      >
        <PadMadeFrom inputs={inputs} onChange={onChange} ctx={ctx} />
        <FieldRow>
          <InchInput
            label="Pad length"
            className={span(3)}
            value={inputs.L}
            onChange={(L) => set({ L })}
          />
          <InchInput
            label="Pad width"
            className={span(3)}
            value={inputs.W}
            onChange={(W) => set({ W })}
          />
          <ScoreNote
            inputs={inputs}
            set={set}
            label="Scores / slots"
            placeholder="e.g. score at 5.5 in"
            className={span(6)}
          />
        </FieldRow>
        <SheetLayoutFields inputs={inputs} set={set} result={result} R={R} readOnly={readOnly} />
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <PrintSection inputs={inputs} set={set} ctx={ctx} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx} />
      <OrderSheetSection
        inputs={inputs}
        set={set}
        ctx={ctx}
        readOnly={readOnly}
        smallRuns={false}
      />
    </QuoteForm>
  );
}

/** Die cut on the rotary, Jumbo, flatbed or handfed: flat blanks, mailers and roll-over trays. */
export function DiecutForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, readOnly } = props;
  const set = useSet(inputs, onChange);
  const R = ratesFor(ctx);
  const byHand = inputs.padSheet.mode === "manual";
  const shaped = inputs.dcShape !== "flat";
  const printable = !strippedByHand(inputs.dcMachine);
  const { dieProcesses } = inputs as BoxesInputs & DieProcessInputs;
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Die cut"
        help={
          <>
            {shaped ? (
              <Allowances inputs={inputs} ctx={ctx} />
            ) : (
              <p>The flat blank comes from the customer or the ArtiosCAD drawing.</p>
            )}
            {layoutHelp(inputs, R)}
          </>
        }
      >
        <FieldRow>
          <SelectInput
            label="Die cutter"
            className={span(3)}
            value={inputs.dcMachine}
            options={DIE_CUTTER_OPTIONS}
            hint={cutterSizeHint(ctx, inputs.dcMachine)}
            onChange={(dcMachine) => set({ dcMachine })}
          />
          <SelectInput
            label="Shape"
            className={span(3)}
            value={inputs.dcShape}
            options={[
              { value: "flat", label: "Flat blank" },
              { value: "mailer", label: "Mailer" },
              { value: "rotray", label: "Roll-over tray" },
            ]}
            onChange={(dcShape) => set({ dcShape })}
          />
          {shaped ? (
            <>
              <SizeFields inputs={inputs} set={set} ctx={ctx} />
              <IdOdSelect inputs={inputs} set={set} ctx={ctx} className={span(3)} />
            </>
          ) : (
            byHand && (
              <>
                <InchInput
                  label="Piece width"
                  className={span(3)}
                  value={inputs.W}
                  onChange={(W) => set({ W })}
                />
                <InchInput
                  label="Piece length"
                  className={span(3)}
                  value={inputs.L}
                  onChange={(L) => set({ L })}
                />
              </>
            )
          )}
        </FieldRow>
        <DieCutSheet inputs={inputs} set={set} R={R} readOnly={readOnly} />
      </QuoteSection>
      <QuoteSection
        title="Die"
        hint="a new die is billed separately"
        help={
          <p>
            The number names the die, new or existing. A new die is billed as its own line, like
            plates. A number with no cost is a die they already have: no die charge on this quote.
          </p>
        }
      >
        <FieldRow>
          <DieFields inputs={inputs} set={set} />
        </FieldRow>
        <DieProcessesFields
          value={dieProcesses}
          cutters={DIE_CUTTERS}
          ownSheet
          onChange={(next) => onChange(withOptional(inputs, "dieProcesses", next))}
        />
      </QuoteSection>
      <BoardSection {...props} set={set} />
      {printable && (
        <QuoteSection
          title="Printing"
          help={<p>{R.printSetupMinPerColour} min set-up per colour.</p>}
        >
          <CheckChip checked={inputs.dcPrinted} onChange={(dcPrinted) => set({ dcPrinted })}>
            Printed on the {DIE_CUTTER_LABELS[inputs.dcMachine]}
          </CheckChip>
          {inputs.dcPrinted && <PrintFields inputs={inputs} set={set} ctx={ctx} />}
        </QuoteSection>
      )}
      <MachinesSection inputs={inputs} set={set} ctx={ctx} exclude={DIE_CUTTERS}>
        {!printable && <StrippingField inputs={inputs} set={set} R={R} />}
      </MachinesSection>
      <OrderSheetSection
        inputs={inputs}
        set={set}
        ctx={ctx}
        readOnly={readOnly}
        smallRuns={false}
      />
    </QuoteForm>
  );
}
