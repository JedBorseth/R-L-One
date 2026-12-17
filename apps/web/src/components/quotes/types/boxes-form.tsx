import {
  BOX_TYPES,
  type BoxesInputs,
  boxTypeOf as boxType,
  inchesText,
  type QuotingContext,
} from "@rl-one/domain/quoting";
import type { ReactNode } from "react";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  InchInput,
  NumberInput,
  QField,
  QuoteHint,
  QuoteSection,
  Segmented,
  SelectInput,
  TextInput,
} from "../fields.tsx";
import { PrintFields } from "./boxes/print-fields.tsx";
import { BoxesRates } from "./boxes/rates-editor.tsx";
import {
  AllowanceHint,
  BlankHint,
  BoardSection,
  type BoxFormProps,
  BoxStockSheets,
  IdOdSwitch,
  LiveLine,
  MachinesSection,
  MarginSection,
  OrderSheetSection,
  ratesFor,
  ScoreNote,
  type SetInputs,
  SmallRunFields,
  summary,
  useSet,
} from "./boxes/shared.tsx";

/**
 * Input forms for the box quote types (engine: @rl-one/domain quoting/types/boxes.ts, a port
 * of rl-erp's boxpad.js). The editor draws the quantity columns and the price table; these
 * draw everything else and show live hints (blank, ID / OD, number up, trim) from `result`.
 */

export { BoxesRates };

function Frame({
  readOnly,
  children,
}: {
  readonly readOnly: boolean;
  readonly children: ReactNode;
}) {
  return (
    <fieldset
      disabled={readOnly}
      className="m-0 grid min-w-0 items-start gap-4 border-0 p-0 xl:grid-cols-2"
    >
      {children}
    </fieldset>
  );
}

/** Wall type in use, e.g. "SW RSC", which follows the board's wall. */
function WallNote({ inputs }: { readonly inputs: BoxesInputs }) {
  return (
    <QuoteHint>
      Single or double wall follows the board below (now <b>{boxType(inputs.boxType).label}</b>).
    </QuoteHint>
  );
}

function SizeFields({
  inputs,
  set,
  glueTab,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly glueTab?: boolean;
}) {
  return (
    <FieldGrid cols={glueTab ? 4 : 3}>
      <InchInput label="Length" value={inputs.L} onChange={(L) => set({ L })} />
      <InchInput label="Width" value={inputs.W} onChange={(W) => set({ W })} />
      <InchInput label="Depth" value={inputs.D} onChange={(D) => set({ D })} />
      {glueTab && (
        <InchInput
          label="Glue tab"
          value={inputs.glueTab}
          onChange={(v) => set({ glueTab: v })}
          hint="Standard 1.625"
        />
      )}
    </FieldGrid>
  );
}

/** Slotted boxes: RSC, HSC, FOL and sleeves. */
export function SlottedForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, result, readOnly } = props;
  const set = useSet(inputs, onChange);
  return (
    <Frame readOnly={readOnly}>
      <QuoteSection title="Box & size">
        <div className="flex flex-wrap items-end gap-3">
          <QField label="Flaps">
            <Segmented
              label="Flap style"
              value={inputs.flaps}
              options={[
                { value: "RSC", label: "RSC" },
                { value: "HSC", label: "HSC" },
                { value: "FOL", label: "FOL" },
                { value: "SLEEVE", label: "Sleeve" },
              ]}
              onChange={(flaps) => set({ flaps })}
            />
          </QField>
          <IdOdSwitch inputs={inputs} set={set} ctx={ctx} />
        </div>
        <WallNote inputs={inputs} />
        <SizeFields inputs={inputs} set={set} glueTab />
        <AllowanceHint inputs={inputs} result={result} ctx={ctx} />
        <ScoreNote
          inputs={inputs}
          set={set}
          label="Extra scores"
          placeholder="e.g. depth scores at 10 and 12 in"
        />
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx} />
      <OrderSheetSection inputs={inputs} set={set} ctx={ctx} result={result} />
      <BoxStockSheets {...props} />
      <QuoteSection title="Small runs" hint="the stock sheet you cut from">
        <SmallRunFields inputs={inputs} set={set} result={result} />
      </QuoteSection>
      <MarginSection inputs={inputs} set={set} ctx={ctx} result={result} />
    </Frame>
  );
}

/** Trays shipped flat, from inside sizes. */
export function TrayForm(props: BoxFormProps) {
  return <FlatForm {...props} />;
}

/** 5-panel wraps shipped flat, from inside sizes. */
export function WrapForm(props: BoxFormProps) {
  return <FlatForm {...props} />;
}

function FlatForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, result, readOnly } = props;
  const set = useSet(inputs, onChange);
  return (
    <Frame readOnly={readOnly}>
      <QuoteSection title="Size">
        <IdOdSwitch inputs={inputs} set={set} ctx={ctx} />
        {inputs.style === "wrap" && <WallNote inputs={inputs} />}
        <SizeFields inputs={inputs} set={set} />
        <AllowanceHint inputs={inputs} result={result} ctx={ctx} />
        <ScoreNote
          inputs={inputs}
          set={set}
          label="Extra scores"
          placeholder="e.g. score at 5.5 in"
        />
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx} />
      <OrderSheetSection inputs={inputs} set={set} ctx={ctx} result={result} />
      <BoxStockSheets {...props} />
      <QuoteSection title="Small runs" hint="the stock sheet you cut from">
        <SmallRunFields inputs={inputs} set={set} result={result} />
      </QuoteSection>
      <MarginSection inputs={inputs} set={set} ctx={ctx} result={result} />
    </Frame>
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
  const { inputs, onChange, ctx, result, readOnly } = props;
  const set = useSet(inputs, onChange);
  const bt = boxType(inputs.boxType);
  return (
    <Frame readOnly={readOnly}>
      <QuoteSection title="Box & size">
        <FieldGrid cols={2}>
          <SelectInput
            label="Type of box"
            value={inputs.boxType}
            options={SPECIALTY_TYPES}
            onChange={(boxType) => set({ boxType })}
          />
        </FieldGrid>
        {bt.uses === "LW" ? (
          <FieldGrid cols={2}>
            <InchInput label="Blank width" value={inputs.W} onChange={(W) => set({ W })} />
            <InchInput label="Blank length" value={inputs.L} onChange={(L) => set({ L })} />
          </FieldGrid>
        ) : (
          <SizeFields inputs={inputs} set={set} glueTab={bt.uses === "LWDT"} />
        )}
        <BlankHint result={result} />
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx} />
      <OrderSheetSection inputs={inputs} set={set} ctx={ctx} result={result} />
      <BoxStockSheets {...props} />
      <QuoteSection title="Small runs" hint="the stock sheet you cut from">
        <SmallRunFields inputs={inputs} set={set} result={result} />
      </QuoteSection>
      <MarginSection inputs={inputs} set={set} ctx={ctx} result={result} />
    </Frame>
  );
}

/** Stock sheet, no-trim sheet or by hand, with the layout line (pads and die cut). */
function SheetLayoutFields({
  inputs,
  set,
  ctx,
  result,
  what,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
  readonly result: CalcResult;
  readonly what: string;
}) {
  const ps = inputs.padSheet;
  const line = inputs.orderSheets[0] ?? {
    auto: false,
    sheetW: 0,
    sheetL: 0,
    up: 1,
    oversPct: null,
  };
  const lay = summary(result, /per sheet$/);
  const R = ratesFor(ctx);
  const setLine = (patch: Partial<typeof line>) =>
    set({ orderSheets: [{ ...line, ...patch, auto: false }] });
  return (
    <div className="space-y-3">
      <QField label="Cut from">
        <Segmented
          label="Sheet to cut from"
          value={ps.mode}
          options={[
            { value: "stock", label: "Stock sheet" },
            { value: "custom", label: "No-trim sheet" },
            { value: "manual", label: "By hand" },
          ]}
          onChange={(mode) => set({ padSheet: { ...ps, mode } })}
        />
      </QField>
      {ps.mode === "manual" ? (
        <FieldGrid cols={3}>
          <InchInput
            label="Sheet width"
            value={line.sheetW}
            onChange={(sheetW) => setLine({ sheetW })}
          />
          <InchInput
            label="Sheet length"
            value={line.sheetL}
            onChange={(sheetL) => setLine({ sheetL })}
          />
          <NumberInput
            label="Number up"
            min={1}
            value={line.up}
            onChange={(v) => setLine({ up: Math.max(1, Math.round(v ?? 1)) })}
          />
        </FieldGrid>
      ) : (
        <FieldGrid cols={2}>
          <InchInput
            label="Stock sheet W"
            value={ps.stockW}
            onChange={(stockW) => set({ padSheet: { ...ps, stockW } })}
          />
          <InchInput
            label="Stock sheet L"
            value={ps.stockL}
            onChange={(stockL) => set({ padSheet: { ...ps, stockL } })}
          />
        </FieldGrid>
      )}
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
      {inputs.style === "diecut" && ps.mode !== "manual" && (
        <QuoteHint>
          {R.dcGutter > 0 || R.dcMargin > 0
            ? `Blanks are spaced ${inchesText(R.dcGutter)} apart with ${inchesText(R.dcMargin)} at the edges.`
            : "Common-line layout: blanks share cut lines, no gaps."}{" "}
          A no-trim sheet adds ${R.padCustomSetup} one-time.
        </QuoteHint>
      )}
      {inputs.style === "pad" && ps.mode !== "manual" && (
        <QuoteHint>
          A no-trim sheet adds ${R.padCustomSetup} one-time, so it only wins at volume.
        </QuoteHint>
      )}
    </div>
  );
}

/** Pads cut several up from a stock or custom sheet. */
export function PadForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, result, readOnly } = props;
  const set = useSet(inputs, onChange);
  const R = ratesFor(ctx);
  return (
    <Frame readOnly={readOnly}>
      <QuoteSection title="Pad & sheet">
        <FieldGrid cols={2}>
          <InchInput label="Pad length" value={inputs.L} onChange={(L) => set({ L })} />
          <InchInput label="Pad width" value={inputs.W} onChange={(W) => set({ W })} />
        </FieldGrid>
        <SheetLayoutFields inputs={inputs} set={set} ctx={ctx} result={result} what="pad" />
        <ScoreNote
          inputs={inputs}
          set={set}
          label="Scores / slots"
          placeholder="e.g. score at 5.5 in"
        />
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx}>
        <ChipRow>
          <CheckChip checked={inputs.band} onChange={(band) => set({ band })}>
            Count & band
            <span className="text-muted-foreground text-xs font-normal">
              +${R.bandPerPc.toFixed(3)} per pad
            </span>
          </CheckChip>
        </ChipRow>
      </MachinesSection>
      <OrderSheetSection inputs={inputs} set={set} ctx={ctx} result={result} />
      <BoxStockSheets {...props} />
      <MarginSection inputs={inputs} set={set} ctx={ctx} result={result} />
    </Frame>
  );
}

const CUTTER_LABEL = { rotary: "rotary", jumbo: "Jumbo", flatbed: "flatbed" } as const;

/** Die cut on the rotary, Jumbo or flatbed: flat blanks, mailers and roll-over trays. */
export function DiecutForm(props: BoxFormProps) {
  const { inputs, onChange, ctx, result, readOnly } = props;
  const set = useSet(inputs, onChange);
  const R = ratesFor(ctx);
  const shaped = inputs.dcShape !== "flat";
  return (
    <Frame readOnly={readOnly}>
      <QuoteSection title="Die cut">
        <div className="flex flex-wrap items-end gap-3">
          <QField label="Die cutter">
            <Segmented
              label="Die cutter"
              value={inputs.dcMachine}
              options={[
                { value: "rotary", label: "Rotary" },
                { value: "jumbo", label: "Jumbo" },
                { value: "flatbed", label: "Flatbed" },
              ]}
              onChange={(dcMachine) => set({ dcMachine })}
            />
          </QField>
          <QField label="Shape">
            <Segmented
              label="Shape"
              value={inputs.dcShape}
              options={[
                { value: "flat", label: "Flat blank" },
                { value: "mailer", label: "Mailer" },
                { value: "rotray", label: "Roll-over tray" },
              ]}
              onChange={(dcShape) => set({ dcShape })}
            />
          </QField>
        </div>
        {shaped ? (
          <>
            <IdOdSwitch inputs={inputs} set={set} ctx={ctx} />
            <SizeFields inputs={inputs} set={set} />
            <AllowanceHint inputs={inputs} result={result} ctx={ctx} />
          </>
        ) : (
          <>
            <FieldGrid cols={2}>
              <InchInput label="Blank width" value={inputs.W} onChange={(W) => set({ W })} />
              <InchInput label="Blank length" value={inputs.L} onChange={(L) => set({ L })} />
            </FieldGrid>
            <QuoteHint>The flat blank from the customer or the ArtiosCAD drawing.</QuoteHint>
          </>
        )}
        {inputs.dcMachine === "flatbed" && (
          <QField label={`Hand stripping (${`$${R.stripPerPc.toFixed(3)}`}/pc per level)`}>
            <Segmented
              label="Stripping difficulty"
              value={String(inputs.stripDiff)}
              options={["0", "1", "2", "3", "4"].map((v) => ({
                value: v,
                label: v === "0" ? "None" : v,
              }))}
              onChange={(v) => set({ stripDiff: Number(v) })}
            />
          </QField>
        )}
        <SheetLayoutFields inputs={inputs} set={set} ctx={ctx} result={result} what="blank" />
      </QuoteSection>
      <QuoteSection title="Cutting die" hint="a new die is billed separately">
        <FieldGrid cols={2}>
          <TextInput
            label="Customer's existing die"
            value={inputs.die.existingId}
            placeholder="Die number, if they have one"
            onChange={(existingId) => set({ die: { ...inputs.die, existingId } })}
          />
          {!inputs.die.existingId.trim() && (
            <NumberInput
              label="New die (one-time)"
              prefix="$"
              min={0}
              value={inputs.die.cost}
              onChange={(v) => set({ die: { ...inputs.die, cost: v ?? 0 } })}
            />
          )}
        </FieldGrid>
        <QuoteHint>
          {inputs.die.existingId.trim()
            ? "Existing die: no die charge on this quote."
            : "Billed as its own line, like plates."}
        </QuoteHint>
      </QuoteSection>
      <BoardSection {...props} set={set} />
      <MachinesSection inputs={inputs} set={set} ctx={ctx} exclude={["rotary", "jumbo", "flatbed"]}>
        {inputs.dcMachine !== "flatbed" && (
          <ChipRow>
            <CheckChip checked={inputs.dcPrinted} onChange={(dcPrinted) => set({ dcPrinted })}>
              Printed on the {CUTTER_LABEL[inputs.dcMachine]}
              <span className="text-muted-foreground text-xs font-normal">
                {R.printSetupMinPerColour} min set-up per colour
              </span>
            </CheckChip>
          </ChipRow>
        )}
        {inputs.dcPrinted && inputs.dcMachine !== "flatbed" && (
          <PrintFields inputs={inputs} set={set} ctx={ctx} />
        )}
      </MachinesSection>
      <OrderSheetSection inputs={inputs} set={set} ctx={ctx} result={result} />
      <BoxStockSheets {...props} />
      <MarginSection inputs={inputs} set={set} ctx={ctx} result={result} />
    </Frame>
  );
}

type CalcResult = BoxFormProps["result"];
