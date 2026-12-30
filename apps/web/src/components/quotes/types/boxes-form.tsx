import {
  BOX_TYPES,
  type BoxesInputs,
  boxStockPieces,
  boxTypeOf as boxType,
  DIE_CUTTER_LABELS,
  DIE_CUTTERS,
  type DieProcessInputs,
  inchesText,
  type QuotingContext,
  stockSheetOnBox,
  strippedByHand,
} from "@rl-one/domain/quoting";
import { useState } from "react";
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
  QuoteSection,
  Segmented,
  SelectInput,
  span,
  TextInput,
} from "../fields.tsx";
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
import { DieProcessesFields } from "./die-processes-fields.tsx";
import { withOptional } from "./flags.ts";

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
  return <FlatForm {...props} title="Tray" />;
}

/** 5-panel wraps shipped flat, from inside sizes. */
export function WrapForm(props: BoxFormProps) {
  return <FlatForm {...props} title="Wrap" />;
}

function FlatForm({ title, ...props }: BoxFormProps & { readonly title: string }) {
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
        {R.dcGutter > 0 || R.dcMargin > 0
          ? `Blanks are spaced ${inchesText(R.dcGutter)} apart with ${inchesText(R.dcMargin)} at the edges.`
          : "Common-line layout: blanks share cut lines, no gaps."}{" "}
        A custom sheet adds ${R.padCustomSetup} one-time.
      </p>
    );
  }
  return <p>A custom sheet adds ${R.padCustomSetup} one-time, so it only wins at volume.</p>;
}

/**
 * Custom sheet, stock sheet or by hand, with the layout line (pads and die cut). Picking Stock
 * sheet opens the stock sheets on hand to choose one there and then.
 */
function SheetLayoutFields({
  inputs,
  set,
  result,
  what,
  R,
  readOnly,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly result: BoxFormProps["result"];
  readonly what: string;
  readonly R: ReturnType<typeof ratesFor>;
  readonly readOnly: boolean;
}) {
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
              onChange={(v) => setLine({ up: Math.max(1, Math.round(v ?? 1)) })}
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
        what={what === "pad" ? "Pad" : "Blank"}
        onUse={(sheet) => {
          const next = stockSheetOnBox(inputs, sheet, R);
          if (next) set({ board: next.board, padSheet: next.padSheet });
        }}
      />
      {ps.mode === "manual" ? (
        <LiveLine>
          Cutting <b>{line.up} up</b> from {inchesText(line.sheetW)} × {inchesText(line.sheetL)}
          {inputs.style === "diecut" ? " (e.g. from the ArtiosCAD layout)" : ""}.
        </LiveLine>
      ) : lay ? (
        <LiveLine>{lay}</LiveLine>
      ) : (
        <LiveLine>The {what} doesn't fit on that sheet.</LiveLine>
      )}
    </>
  );
}

/** Pads cut several up from a stock or custom sheet. */
export function PadForm(props: BoxFormProps) {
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
        <SheetLayoutFields
          inputs={inputs}
          set={set}
          result={result}
          what="pad"
          R={R}
          readOnly={readOnly}
        />
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <PrintSection inputs={inputs} set={set} ctx={ctx} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx}>
        <InlineField label="Packing">
          <CheckChip checked={inputs.band} onChange={(band) => set({ band })}>
            Count & band
            <span className="text-muted-foreground text-xs font-normal">
              +${R.bandPerPc.toFixed(3)} per pad
            </span>
          </CheckChip>
        </InlineField>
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

/** Die cut on the rotary, Jumbo, flatbed or handfed: flat blanks, mailers and roll-over trays. */
export function DiecutForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, result, readOnly } = props;
  const set = useSet(inputs, onChange);
  const R = ratesFor(ctx);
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
            options={DIE_CUTTERS.map((value) => ({ value, label: DIE_CUTTER_LABELS[value] }))}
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
          )}
        </FieldRow>
        <SheetLayoutFields
          inputs={inputs}
          set={set}
          result={result}
          what="blank"
          R={R}
          readOnly={readOnly}
        />
      </QuoteSection>
      <QuoteSection
        title="Die"
        hint="a new die is billed separately"
        help={
          <p>
            A new die is billed as its own line, like plates. With the customer's existing die there
            is no die charge on this quote.
          </p>
        }
      >
        <FieldRow>
          <TextInput
            label="Customer's existing die"
            className={span(6)}
            value={inputs.die.existingId}
            placeholder="Die number, if they have one"
            onChange={(existingId) => set({ die: { ...inputs.die, existingId } })}
          />
          {!inputs.die.existingId.trim() && (
            <>
              <NumberInput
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
          )}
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
        {!printable && (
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
        )}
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
