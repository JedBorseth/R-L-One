import {
  type CalcColumn,
  type CustomLaminationInputs,
  extraTicks,
  HAND_HOLES_EXTRA,
  inchesText,
  LAMINATION_DEFAULT_RATES,
  LAMINATION_FLAPS,
  LAMINATION_MACHINES,
  type LaminationInputs,
  type LaminationMachine,
  type LaminationPiece,
  type LaminationPieceKey,
  type LaminationRateTable,
  laminationByBlank,
  laminationDieLayout,
  laminationInnerTyped,
  laminationOuterBlank,
  laminationOuterTyped,
  laminationPieceBlank,
  laminationPieceBlanks,
  laminationPieceDims,
  laminationSheetType,
  mergeRates,
  withExtraTick,
} from "@rl-one/domain/quoting";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  CheckChip,
  FieldGrid,
  InchInput,
  NumberInput,
  QField,
  QuantityListInput,
  QuoteForm,
  QuoteHint,
  QuoteSection,
  Segmented,
} from "../fields.tsx";
import { summary } from "./boxes/shared.tsx";
import { fieldsOf, numberOf, ratesOf } from "./fields-of.ts";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import {
  AfterLaminating,
  LaminatorSection,
  PieceBoard,
  PieceTicks,
  sqftText,
} from "./lamination-parts.tsx";
import { MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { LiveLine } from "./parts.tsx";
import { GpField } from "./pricing.tsx";

type Props = QuoteFormProps<LaminationInputs>;

/** The size at the start of a blank's summary: "8 × 46 in · 2.556 sq ft". */
const sizeOf = (blank: string | null) => blank?.split(" · ")[0] ?? null;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** "Sheet 8 × 46 in, 1 up · 1,050 sheets for 1,000": a piece's sheet at the first quantity. */
function PieceSheets({
  which,
  column,
}: {
  readonly which: LaminationPieceKey;
  readonly column: CalcColumn | undefined;
}) {
  return column?.orderSheets
    .filter((s) => s.key.startsWith(`${which}-`))
    .map((s) => (
      <span key={s.key} className="block" data-testid={`${which}-sheet`}>
        Sheet{" "}
        <b>
          {inchesText(s.sheetW)} × {inchesText(s.sheetL)} in
        </b>
        , {Number.isInteger(s.up) ? s.up : r3(s.up)} up · <b>{s.sheets.toLocaleString("en-CA")}</b>{" "}
        sheets for {column.qty.toLocaleString("en-CA")}
      </span>
    ));
}

const MACHINES = (["aopack", "jumbo", "jumboprint"] satisfies Array<LaminationMachine>).map(
  (value) => ({ value, label: LAMINATION_MACHINES[value] }),
);

function PieceSection({
  which,
  inputs,
  onChange,
  ctx,
  result,
  readOnly,
}: Props & { readonly which: LaminationPieceKey }) {
  const p = inputs[which];
  const inner = which === "inner";
  const title = inner ? "Inner piece" : "Outer piece";
  const putPiece = (next: LaminationPiece) => onChange({ ...inputs, [which]: next });
  const f = fieldsOf(p, (patch) => putPiece({ ...p, ...patch }));
  const dims = laminationPieceDims(inputs)[which];
  const byBlank = laminationByBlank(inputs);
  // The inner has its own size as the quote is sized; until then it shows the outer's.
  const innerOwn = byBlank
    ? inputs.inner.ownSize && numberOf(inputs.inner.blankW) > 0 && numberOf(inputs.inner.blankL) > 0
    : laminationInnerTyped(inputs);
  const shown = inner ? dims : p;
  const typed = {
    L: numberOf(shown.L),
    W: numberOf(shown.W),
    D: numberOf(shown.D),
    glueTab: inner && !innerOwn ? inputs.outer.glueTab : p.glueTab,
  };
  // A size typed for the inner makes it its own, starting from the ones it shows.
  const size = fieldsOf(typed, (patch) =>
    f.set(
      inner
        ? { ownSize: true, L: dims.L, W: dims.W, D: dims.D, glueTab: typed.glueTab, ...patch }
        : patch,
    ),
  );
  const { w: blankW, l: blankL } = laminationPieceBlanks(inputs)[which];
  const cut = fieldsOf({ blankW, blankL }, (patch) =>
    inner ? f.set({ ownSize: true, blankW, blankL, ...patch }) : onChange({ ...inputs, ...patch }),
  );
  // Die cut out of a sheet: the board is that size, not the piece's.
  const die = laminationDieLayout(laminationSheetType, inputs, inputs.dieCut?.sheet, ctx);
  const blank = summary(result, `${title} ${die ? "sheet" : "blank"}`);
  // A sleeve the outer's size is priced on its own blank, but the job cuts it to the outer's.
  const outerBlank =
    inner && !innerOwn && !die ? sizeOf(summary(result, "Outer piece blank")) : null;
  const first = result.columns[0];
  const cutTo = `cut to ${!inner ? "the" : innerOwn ? "its own" : "the outer's"} blank`;
  return (
    <QuoteSection
      title={title}
      hint={
        die
          ? "bought at the sheet size, die cut below"
          : byBlank
            ? cutTo
            : !inner
              ? "made to its own inside size"
              : innerOwn
                ? "a sleeve of its own size"
                : "a sleeve, the same size as the outer"
      }
      help={
        <p>
          {!byBlank ? "The standard glue tab is 1.625 in. " : ""}
          {inner
            ? "The inner starts at the outer's size: change any of its sizes to give it its own. "
            : ""}
          Your $/MSF prices the board yourself; blank takes the price book's.
        </p>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        {!inner && !byBlank && (
          <QField label="Style">
            <Segmented label={`${title} style`} options={LAMINATION_FLAPS} {...f.of("flaps")} />
          </QField>
        )}
        <QField label="Machine">
          <Segmented
            label={`${title} machine`}
            options={MACHINES.filter((m) => !inner || m.value !== "jumboprint")}
            {...f.of("machine")}
          />
        </QField>
        <PieceTicks piece={p} onChange={putPiece} of="box" one="piece" />
        {inner && innerOwn && !readOnly && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              f.set({ ownSize: false, L: null, W: null, D: null, blankW: null, blankL: null })
            }
          >
            Same as the outer
          </Button>
        )}
      </div>

      <div className="space-y-2 compact:space-y-1">
        {byBlank ? (
          <FieldGrid cols={4}>
            <InchInput label="Blank width" hint="Across the flutes" {...cut.of("blankW")} />
            <InchInput label="Blank length" {...cut.of("blankL")} />
          </FieldGrid>
        ) : (
          <FieldGrid cols={4}>
            <InchInput label="Inside length" {...size.of("L")} />
            <InchInput label="Inside width" {...size.of("W")} />
            <InchInput
              label="Inside depth"
              hint={
                inner
                  ? "The sleeve's height"
                  : p.flaps === "SLEEVE"
                    ? "A sleeve can leave it blank"
                    : undefined
              }
              {...size.of("D")}
            />
            <InchInput label="Glue tab" {...size.of("glueTab")} />
          </FieldGrid>
        )}
        <LiveLine>
          {byBlank ? (
            <>
              {die ? "Bought at the sheet size" : `C${cutTo.slice(1)}`}
              {blank && (
                <>
                  : <b>{blank}</b>
                </>
              )}
            </>
          ) : (
            <>
              Inside <b>{[dims.L, dims.W, dims.D].map(inchesText).join(" × ")}</b>
              {inner
                ? innerOwn
                  ? " (its own size)"
                  : " (the outer's size until you change it)"
                : laminationOuterTyped(inputs)
                  ? ""
                  : " (the box inside until you type the outer's size)"}
              {blank && (
                <>
                  <br />
                  Blank <b>{blank}</b>
                  {outerBlank && outerBlank !== sizeOf(blank) && (
                    <>
                      {" "}
                      to price it. The job cuts it to the outer&apos;s, <b>{outerBlank}</b>
                    </>
                  )}
                </>
              )}
            </>
          )}
          <PieceSheets which={which} column={first} />
        </LiveLine>
      </div>

      <PieceBoard
        name={title}
        at={which}
        column={first}
        piece={p}
        onChange={f.set}
        blank={laminationPieceBlank(inputs, which, ctx)}
        die={die}
        printed={!inner && p.machine === "jumboprint"}
        ctx={ctx}
        readOnly={readOnly}
      />
    </QuoteSection>
  );
}

/**
 * Laminated quote form (engine: @rl-one/domain quoting/types/lamination.ts, a port of rl-erp's
 * laminate.js 'lamination', round 19): the finished box inside, or the blank both pieces are
 * cut to; an outer and an inner piece; and the laminator.
 */
export function LaminationForm(props: Props) {
  const { inputs, onChange, result, readOnly, ctx } = props;
  const f = fieldsOf(inputs, (patch) => onChange({ ...inputs, ...patch }));
  const first = result.columns[0];
  const glueSqft = first?.values.glueSqft;
  const byBlank = laminationByBlank(inputs);
  const toggleBlank = (on: boolean) => {
    // Start the blank from the one the outer's style and size lay out.
    const was = laminationOuterBlank(inputs, ctx);
    const next: LaminationInputs = on
      ? {
          ...inputs,
          sizeBy: "blank",
          blankW: numberOf(inputs.blankW) > 0 ? inputs.blankW : r3(was.w),
          blankL: numberOf(inputs.blankL) > 0 ? inputs.blankL : r3(was.l),
        }
      : { ...inputs, sizeBy: "inside" };
    // Handholes are priced differently each way: the tick stays as it was.
    const holed = extraTicks("lamination", inputs, ctx).some(
      (t) => t.key === HAND_HOLES_EXTRA && t.on,
    );
    onChange(withExtraTick("lamination", next, HAND_HOLES_EXTRA, holed));
  };
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Box"
        hint="corrugated to corrugated"
        help={
          byBlank ? (
            <p>
              Each piece is cut to a blank you type, for an octagon or any shape the box formulas
              don't lay out: the outer's, and the inner's own or the outer's. Each piece has its own
              board. The inside size only describes the box.
            </p>
          ) : (
            <p>
              The finished box inside. The outer is made to its own inside size and the inner is a
              sleeve glued flat to the back of the outer, the outer's size until you give it its
              own; each piece has its own board and sheet.
            </p>
          )
        }
      >
        <div className="space-y-2 compact:space-y-1">
          <CheckChip checked={byBlank} onChange={toggleBlank}>
            Quote by the blank size
          </CheckChip>
          <FieldGrid cols={3}>
            <InchInput label="Inside length" {...f.of("L")} />
            <InchInput label="Inside width" {...f.of("W")} />
            <InchInput label="Inside depth" {...f.of("D")} />
          </FieldGrid>
        </div>
      </QuoteSection>

      <PieceSection {...props} which="outer" />
      <PieceSection {...props} which="inner" />

      <LaminatorSection
        lam={inputs.lam}
        onChange={(lam) => f.set({ lam })}
        help={
          <p>
            Price = (both pieces + laminator set-up and running + glue) ÷ (1 − margin), plus the
            print add-on.{" "}
            {byBlank
              ? "Each piece is costed as a flat blank on its own board and machine."
              : "Each piece is costed as a slotted box; the joint is glued below."}
          </p>
        }
        column={first}
        each="piece"
      >
        {typeof glueSqft === "number" && (
          <>
            {" "}
            · glue area <b>{sqftText(glueSqft)}</b> sq ft{byBlank ? "" : " (the smaller blank)"}
          </>
        )}
      </LaminatorSection>
      <AfterLaminating
        inputs={inputs}
        onChange={onChange}
        piece={laminationSheetType.piece(inputs)}
        noSheet={
          byBlank
            ? "Its sheet size and trim are worked out when both pieces are one size, each cut from one sheet. Until then the number out only sets how many strokes the job takes."
            : "Tick Quote by the blank size to set the die's finished size, trim and sheet size. By the inside size, the number out only sets how many strokes the job takes."
        }
        ctx={ctx}
        readOnly={readOnly}
      />
    </QuoteForm>
  );
}

/** The margin every break takes unless it has its own (Laminated and Custom laminated). */
export function LaminationPricing({
  inputs,
  onChange,
}: QuoteFormProps<LaminationInputs | CustomLaminationInputs>) {
  return (
    <GpField
      label="Margin, all breaks"
      value={inputs.marginPct}
      onChange={(marginPct) => onChange({ ...inputs, marginPct, gpByCol: {} })}
    />
  );
}

export function LaminationRates({ value, onChange }: RatesEditorProps) {
  const R: LaminationRateTable = useMemo(
    () => mergeRates(LAMINATION_DEFAULT_RATES, value),
    [value],
  );
  const { shown, machineOf } = useMachineFedRates("lamination", R);
  const from = machineOf(R.machineCode);
  const f = ratesOf(shown, LAMINATION_DEFAULT_RATES, (patch) => onChange({ ...R, ...patch }));
  return (
    <QuoteSection
      title="Laminated"
      hint="New Laminated and Custom laminated quotes copy these; each quote can change them"
    >
      <FieldGrid cols={4}>
        <NumberInput label="Laminator crew (people)" {...f.rate("crew", { from })} />
        <NumberInput
          label="Rate each"
          prefix="$"
          suffix="/hr"
          {...f.rate("ratePerPerson", { from })}
        />
        <NumberInput
          label="Set-up"
          suffix="min"
          {...f.rate("setupMin", { from, gives: "setup" })}
        />
        <NumberInput label="Speed (pcs/hr)" {...f.rate("speed", { from, gives: "speed" })} />
        <NumberInput label="Glue" prefix="$" suffix="/MSF" {...f.rate("adhesivePerMSF")} />
        <NumberInput label="Spoilage" suffix="%" {...f.rate("spoilPct")} />
        <NumberInput label="Margin" suffix="%" {...f.rate("marginPct")} />
        <QField label="Default quantities">
          <QuantityListInput {...f.of("columns")} aria-label="Default quantities" />
        </QField>
        <MachineCodeField
          hint="Where a won quote's laminating step lands"
          {...f.of("machineCode")}
        />
      </FieldGrid>
      <QuoteHint>Board, blanks, the AOpack and the Jumbo come from the Boxes rates.</QuoteHint>
    </QuoteSection>
  );
}
