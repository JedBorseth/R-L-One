import { LIMITS } from "@rl-one/domain";
import {
  type BaseInputs,
  BOX_TYPES,
  type BoxesInputs,
  boxTypeOf as boxType,
  DIE_CUTTER_LABELS,
  DIE_CUTTERS,
  type DieProcessInputs,
  dieSheetShown,
  firstRollStock,
  inchesText,
  largestSheet,
  type PadRollStock,
  padOffRoll,
  padOnRollStock,
  rollPadLayout,
  sheeterRates,
  strippedByHand,
} from "@rl-one/domain/quoting";
import { type ReactNode, useMemo } from "react";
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
import { InkFields } from "./boxes/print-fields.tsx";
import { BoxesRates } from "./boxes/rates-editor.tsx";
import {
  Allowances,
  BoardSection,
  type BoxFormProps,
  type BoxParts,
  BoxPricing,
  BoxShipping,
  BoxStockSheets,
  boxGeometryOf,
  boxParts,
  IdOdSelect,
  MachinesSection,
  OrderSheetSection,
  PrintSection,
  SCORES_HELP,
  SheetAndScores,
  summary,
  TypedSheet,
  useBoxStock,
} from "./boxes/shared.tsx";
import { DieProcessesFields } from "./die-processes-fields.tsx";
import { DieSheetFields } from "./die-sheet-fields.tsx";
import { fieldsOf, within } from "./fields-of.ts";
import { withOptional } from "./flags.ts";
import { JobPrintSection } from "./job-print-section.tsx";
import { DieFields, LevelPicker, LiveLine, RollStockButtons } from "./parts.tsx";

/**
 * Input forms for the box quote types (engine: @rl-one/domain quoting/types/boxes.ts, a port
 * of rl-erp's boxpad.js).
 */

export { BoxesRates, BoxPricing, BoxShipping, BoxStockSheets };

/** A box type's own section, then the board, printing, machines and sheets they all have. */
function BoxForm({ children, ...p }: BoxParts & { readonly children: ReactNode }) {
  return (
    <QuoteForm readOnly={p.readOnly}>
      {children}
      <BoardSection {...p} />
      <PrintSection {...p} />
      <MachinesSection {...p} />
      <OrderSheetSection {...p} />
    </QuoteForm>
  );
}

const SIZES = [
  ["L", "Length"],
  ["W", "Width"],
  ["D", "Depth"],
] as const;

/**
 * Length, width and depth, each with its size the other way round (ID or OD) under it in light
 * italic, lined up with the number typed. None when the style has no allowances to convert with.
 */
function SizeFields(p: BoxParts) {
  const { dims } = boxGeometryOf(p);
  const [word, other] =
    p.inputs.dimsAre === "OD" ? (["Inside", dims?.id] as const) : (["Outside", dims?.od] as const);
  return SIZES.map(([side, label]) => {
    const converted = `${word} ${label.toLowerCase()}`;
    return (
      <InchInput
        key={side}
        label={label}
        className={span(2)}
        hint={
          other && (
            <span
              className="block pr-6 text-right font-light italic tabular-nums"
              title={converted}
            >
              <span className="sr-only">{converted} </span>
              {inchesText(other[side])}
            </span>
          )
        }
        {...p.f.of(side)}
      />
    );
  });
}

/** Slotted boxes: RSC, HSC, FOL and sleeves. */
export function SlottedForm(props: BoxFormProps) {
  const p = boxParts(props);
  return (
    <BoxForm {...p}>
      <QuoteSection
        title="Box"
        help={
          <>
            <Allowances {...p} />
            <p>The standard glue tab is 1.625 in. {SCORES_HELP}</p>
          </>
        }
      >
        <FieldRow>
          <SelectInput
            label="Style"
            className={span(3)}
            options={[
              { value: "RSC", label: "RSC" },
              { value: "HSC", label: "HSC" },
              { value: "FOL", label: "FOL" },
              { value: "SLEEVE", label: "Sleeve" },
            ]}
            {...p.f.of("flaps")}
          />
          <SizeFields {...p} />
          <InchInput label="Glue tab" className={span(3)} {...p.f.of("glueTab")} />
          <IdOdSelect {...p} />
          <TextInput
            label="Score notes"
            placeholder="e.g. depth scores at 10 and 12"
            className={span(4)}
            {...p.f.of("scoreNote")}
          />
          <SheetAndScores {...p} className={span(5)} />
        </FieldRow>
      </QuoteSection>
    </BoxForm>
  );
}

/** Trays shipped flat, from inside sizes. */
export function TrayForm(props: BoxFormProps) {
  return (
    <FlatForm
      {...props}
      title="Tray"
      note="For a roll-over tray, which is cut on a die, start a Die cut quote and pick it under Shape."
    />
  );
}

/** 5-panel wraps shipped flat, from inside sizes. */
export function WrapForm(props: BoxFormProps) {
  return <FlatForm {...props} title="Wrap" />;
}

function FlatForm({
  title,
  note,
  ...props
}: BoxFormProps & { readonly title: string; readonly note?: string }) {
  const p = boxParts(props);
  return (
    <BoxForm {...p}>
      <QuoteSection
        title={title}
        help={
          <>
            <Allowances {...p} />
            <p>{SCORES_HELP}</p>
          </>
        }
      >
        <FieldRow>
          <SizeFields {...p} />
          <IdOdSelect {...p} />
          <TextInput
            label="Score notes"
            placeholder="e.g. score at 5.5 in"
            className={span(6)}
            {...p.f.of("scoreNote")}
          />
          <SheetAndScores {...p} className={span(6)} />
        </FieldRow>
        {note && <QuoteHint>{note}</QuoteHint>}
      </QuoteSection>
    </BoxForm>
  );
}

const SPECIALTY_TYPES = BOX_TYPES.filter((b) =>
  ["two-piece", "dw-fol-rsc", "manual"].includes(b.key),
).map((b) => ({ value: b.key, label: b.label }));

/** Specialty boxes: two-piece, FOL top with RSC bottom, a manual blank. */
export function SpecialtyForm(props: BoxFormProps) {
  const p = boxParts(props);
  const { uses } = boxType(p.inputs.boxType);
  return (
    <BoxForm {...p}>
      <QuoteSection title="Box" help={<p>The standard glue tab is 1.625 in.</p>}>
        <FieldRow>
          <SelectInput
            label="Type of box"
            className={span(4)}
            options={SPECIALTY_TYPES}
            {...p.f.of("boxType")}
          />
          {uses === "LW" ? (
            <>
              <InchInput label="Blank width" className={span(3)} {...p.f.of("W")} />
              <InchInput label="Blank length" className={span(3)} {...p.f.of("L")} />
            </>
          ) : (
            <SizeFields {...p} />
          )}
          {uses === "LWDT" && (
            <InchInput label="Glue tab" className={span(2)} {...p.f.of("glueTab")} />
          )}
        </FieldRow>
      </QuoteSection>
    </BoxForm>
  );
}

/** A sheet typed by hand, for a quote that has none yet. */
const handSheet = (inputs: BoxesInputs) =>
  inputs.orderSheets[0] ?? { auto: false, sheetW: 0, sheetL: 0, up: 1, oversPct: null };

/** What the pieces are cut from; picking Stock sheet opens the sheets on hand there and then. */
function SheetToCutFrom({
  p,
  choose,
  byHand = false,
}: {
  readonly p: BoxParts;
  readonly choose: () => void;
  /** It can be typed by hand. */
  readonly byHand?: boolean;
}) {
  return (
    <Segmented
      label="Sheet to cut from"
      value={p.inputs.padSheet.mode}
      options={[
        { value: "custom", label: "Custom sheet" },
        { value: "stock", label: "Stock sheet" },
        ...(byHand ? [{ value: "manual" as const, label: "By hand" }] : []),
      ]}
      onChange={(mode) => {
        within(p.f, "padSheet").set({ mode });
        if (mode === "stock") choose();
      }}
    />
  );
}

/**
 * A die cut quote's sizes: one piece, the number out, the finished size, the trim and the sheet,
 * made to size or cut from stock. A quote saved with its sheet set by hand keeps it until it is
 * worked out from the die.
 */
function DieCutSheet(p: BoxParts) {
  const { inputs, f, R, readOnly } = p;
  const ps = inputs.padSheet;
  const stock = useBoxStock(p, "Die");
  const [piece] = stock.pieces;
  const flat = inputs.dcShape === "flat";
  const sheet = dieSheetShown(inputs, R);
  if (ps.mode === "manual") {
    const line = handSheet(inputs);
    return (
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <FieldRow>
            <TypedSheet
              line={line}
              onChange={(patch) => f.set({ orderSheets: [{ ...line, ...patch, auto: false }] })}
              name="Number out"
              sizes={3}
              count={3}
            />
          </FieldRow>
        </div>
        {!readOnly && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => f.set({ dieSheet: sheet, padSheet: { ...ps, mode: "custom" } })}
          >
            Work it out from the die
          </Button>
        )}
      </div>
    );
  }
  const onStock = ps.mode === "stock";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SheetToCutFrom p={p} choose={stock.choose} />
        {onStock && !readOnly && stock.button}
      </div>
      <DieSheetFields
        value={sheet}
        onChange={(dieSheet) => f.set({ dieSheet })}
        piece={{ w: piece?.w ?? 0, l: piece?.l ?? 0 }}
        onPiece={flat ? ({ w = inputs.W, l = inputs.L }) => f.set({ W: w, L: l }) : undefined}
        pieceNote={flat ? "cut out, flat" : "flat, from the inside sizes above"}
        gutter={R.dcGutter}
        stock={onStock ? { sheetW: ps.stockW, sheetL: ps.stockL } : undefined}
        onStock={({ sheetW = ps.stockW, sheetL = ps.stockL }) =>
          f.set({ padSheet: { ...ps, stockW: sheetW, stockL: sheetL } })
        }
        readOnly={readOnly}
      />
      {!inputs.dieSheet && !onStock && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">
            Quoted before die-cut sheets had trim: it keeps its sheet and price until you change it.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => f.set({ dieSheet: { ...sheet, trimW: R.dcTrim, trimL: R.dcTrim } })}
          >
            Add {inchesText(R.dcTrim)}" trim
          </Button>
        </div>
      )}
      {stock.dialog}
    </>
  );
}

/** The die cutter, which says when Setup has no largest sheet to check the sheet against. */
function DieCutterSelect({ inputs, f, R, ctx }: BoxParts) {
  const row = R.machines.find((m) => m.key === inputs.dcMachine);
  return (
    <SelectInput
      label="Die cutter"
      className={span(3)}
      options={DIE_CUTTERS.map((value) => ({ value, label: DIE_CUTTER_LABELS[value] }))}
      hint={
        largestSheet(ctx.machines, row?.machineCode) === null
          ? "Setup has no largest sheet for it, so the size isn't checked"
          : undefined
      }
      {...f.of("dcMachine")}
    />
  );
}

/** How hard the waste is to strip by hand, on the cutters that need it. */
function StrippingField({ f, R }: BoxParts) {
  return (
    <InlineField label="Stripping">
      <LevelPicker
        label="Stripping difficulty"
        levels={["None", "1", "2", "3", "4"]}
        {...f.of("stripDiff")}
      />
      <span className="text-muted-foreground text-xs">
        by hand, ${R.stripPerPc.toFixed(3)}/pc per level
      </span>
    </InlineField>
  );
}

/** What a pad is made of, its size and its scores. */
function PadFields({ inputs, onChange, ctx, f }: BoxParts) {
  return (
    <>
      <InlineField label="Made from">
        <Segmented
          label="Made from"
          value={inputs.rollStock ? "roll" : "board"}
          options={[
            { value: "board", label: "Board" },
            { value: "roll", label: "Roll stock" },
          ]}
          onChange={(v) => {
            if (v === "roll") {
              if (!inputs.rollStock) onChange(padOnRollStock(inputs, firstRollStock(ctx)));
            } else if (inputs.rollStock) {
              onChange(withOptional(padOffRoll(inputs), "jobPrint", undefined));
            }
          }}
        />
      </InlineField>
      <FieldRow>
        <InchInput label="Pad length" className={span(3)} {...f.of("L")} />
        <InchInput label="Pad width" className={span(3)} {...f.of("W")} />
        <TextInput
          label="Scores / slots"
          placeholder="e.g. score at 5.5 in"
          className={span(6)}
          {...f.of("scoreNote")}
        />
      </FieldRow>
    </>
  );
}

/** Pads: cut several up from a stock or custom sheet of board, or off a roll. */
export function PadForm(props: BoxFormProps) {
  const p = boxParts(props);
  const { rollStock } = props.inputs;
  return rollStock ? <PadRollForm {...p} stock={rollStock} /> : <PadBoardForm {...p} />;
}

/** Pads cut off a roll: sheeted to size, or sheeted and die cut. */
function PadRollForm({ stock, ...p }: BoxParts & { readonly stock: PadRollStock }) {
  const { inputs, onChange, ctx, result, readOnly, f, R } = p;
  const over = useOverLayout();
  const chips = useMemo(() => sheeterRates(ctx).chips, [ctx]);
  const roll = fieldsOf(stock, (patch) => f.set({ rollStock: { ...stock, ...patch } }));
  const [line] = inputs.orderSheets;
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
        <PadFields {...p} />
        <FieldRow>
          <QField label="How it's cut" className={span(4)}>
            <Segmented
              label="How it's cut"
              options={[
                { value: "sheeted", label: "Sheeted" },
                { value: "die", label: "Die cut" },
              ]}
              {...roll.of("cut")}
            />
          </QField>
          <NumberInput
            label="Roll width"
            className={span(2)}
            suffix="in"
            placeholder={stock.rollW === null && lay ? `best: ${inchesText(lay.rollW)}` : "best"}
            {...roll.orAuto("rollW")}
          />
          {dieCut && (
            <>
              <NumberInput
                label="Number out"
                className={span(2)}
                placeholder={stock.numberOut === null && lay ? `most: ${lay.out}` : "most"}
                whole
                hint={over.at("roll", stock.numberOut)}
                {...roll.orAuto("numberOut")}
                min={1}
              />
              <NumberInput
                label="Die trim"
                className={span(2)}
                suffix="in"
                placeholder={inchesText(R.dcTrim)}
                {...roll.orBlank("trim")}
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
              f.set({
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
        <RollStockButtons
          chips={chips}
          picked={stock.material}
          onPick={(c) => onChange(padOnRollStock(inputs, c))}
        />
        <FieldRow>
          <TextInput label="Material" className={span(6)} {...roll.of("material")} />
          <NumberInput
            label="Cost per ton"
            className={span(3)}
            prefix="$"
            {...roll.num("costPerTon")}
          />
          <NumberInput
            label="Weight per MSF"
            className={span(3)}
            suffix="lb"
            {...roll.num("weightPerMSF")}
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
            <DieCutterSelect {...p} />
            <BoxDie {...p} />
          </FieldRow>
          {strippedByHand(inputs.dcMachine) && <StrippingField {...p} />}
        </QuoteSection>
      )}
      <JobPrintSection inputs={inputs as BoxesInputs & BaseInputs} onChange={onChange} />
    </QuoteForm>
  );
}

const BoxDie = ({ inputs, f }: BoxParts) => (
  <DieFields
    die={inputs.die}
    onChange={(die) => f.set({ die })}
    numberClass={span(6)}
    costClass={span(3)}
  />
);

function PadBoardForm(p: BoxParts) {
  const { inputs, result, readOnly, f, R } = p;
  const ps = inputs.padSheet;
  const padSheet = within(f, "padSheet");
  const stock = useBoxStock(p, "Pad");
  const line = handSheet(inputs);
  return (
    <BoxForm {...p}>
      <QuoteSection
        title="Pad"
        help={
          <>
            <p>A custom sheet adds ${R.padCustomSetup} one-time, so it only wins at volume.</p>
            <p>{SCORES_HELP}</p>
          </>
        }
      >
        <PadFields {...p} />
        <FieldRow>
          <QField label="Cut from" className={span(8)}>
            <SheetToCutFrom p={p} choose={stock.choose} byHand />
          </QField>
          {ps.mode === "manual" ? (
            <TypedSheet
              line={line}
              onChange={(patch) => f.set({ orderSheets: [{ ...line, ...patch, auto: false }] })}
              sizes={2}
              count={2}
            />
          ) : (
            <>
              <InchInput label="Stock sheet W" className={span(2)} {...padSheet.of("stockW")} />
              <InchInput label="Stock sheet L" className={span(2)} {...padSheet.of("stockL")} />
              {ps.mode === "stock" && !readOnly && (
                <div className={cn(span(2), "flex items-end")}>{stock.button}</div>
              )}
            </>
          )}
        </FieldRow>
        {stock.dialog}
        <LiveLine>
          {ps.mode === "manual" ? (
            <>
              Cutting <b>{line.up} up</b> from {inchesText(line.sheetW)} × {inchesText(line.sheetL)}
              .
            </>
          ) : (
            summary(result, /per sheet$/) || "The pad doesn't fit on that sheet."
          )}
        </LiveLine>
      </QuoteSection>
    </BoxForm>
  );
}

/** Die cut on the rotary, Jumbo, flatbed or handfed: flat blanks, mailers and roll-over trays. */
export function DiecutForm(props: BoxFormProps) {
  const p = boxParts(props);
  const { inputs, onChange, ctx, readOnly, f, R } = p;
  const shaped = inputs.dcShape !== "flat";
  const printable = !strippedByHand(inputs.dcMachine);
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Die cut"
        help={
          <>
            {shaped ? (
              <Allowances {...p} />
            ) : (
              <p>The flat blank comes from the customer or the ArtiosCAD drawing.</p>
            )}
            <p>
              The finished size is the size of the die, every piece it cuts out. The sheet size is
              what you buy: the finished size and the trim. A new quote takes {inchesText(R.dcTrim)}
              " of trim (both sides together): type over it for more or less, or type the sheet size
              and the trim follows. Type over the finished size when the pieces nest.{" "}
              {R.dcGutter > 0
                ? `Pieces are spaced ${inchesText(R.dcGutter)}" apart.`
                : "Pieces share cut lines, with no gap between them."}{" "}
              A custom sheet adds ${R.padCustomSetup} one-time.
            </p>
          </>
        }
      >
        <FieldRow>
          <DieCutterSelect {...p} />
          <SelectInput
            label="Shape"
            className={span(3)}
            options={[
              { value: "flat", label: "Flat blank" },
              { value: "mailer", label: "Mailer" },
              { value: "rotray", label: "Roll-over tray" },
            ]}
            {...f.of("dcShape")}
          />
          {shaped ? (
            <>
              <SizeFields {...p} />
              <IdOdSelect {...p} />
            </>
          ) : (
            inputs.padSheet.mode === "manual" && (
              <>
                <InchInput label="Piece width" className={span(3)} {...f.of("W")} />
                <InchInput label="Piece length" className={span(3)} {...f.of("L")} />
              </>
            )
          )}
        </FieldRow>
        <DieCutSheet {...p} />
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
          <BoxDie {...p} />
        </FieldRow>
        <DieProcessesFields
          value={(inputs as BoxesInputs & DieProcessInputs).dieProcesses}
          cutters={DIE_CUTTERS}
          ownSheet
          onChange={(next) => onChange(withOptional(inputs, "dieProcesses", next))}
        />
      </QuoteSection>
      <BoardSection {...p} />
      {printable && (
        <QuoteSection
          title="Printing"
          help={<p>{R.printSetupMinPerColour} min set-up per colour.</p>}
        >
          <CheckChip {...f.tick("dcPrinted")}>
            Printed on the {DIE_CUTTER_LABELS[inputs.dcMachine]}
          </CheckChip>
          {inputs.dcPrinted && (
            <InkFields print={inputs.print} onChange={(print) => f.set({ print })} ctx={ctx} />
          )}
        </QuoteSection>
      )}
      <MachinesSection {...p}>{!printable && <StrippingField {...p} />}</MachinesSection>
      <OrderSheetSection {...p} />
    </QuoteForm>
  );
}
