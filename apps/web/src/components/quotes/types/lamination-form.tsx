import {
  type CalcColumn,
  type CustomLaminationInputs,
  type DieProcessInputs,
  extraTicks,
  HAND_HOLES_EXTRA,
  inchesText,
  LAMINATION_DEFAULT_RATES,
  LAMINATION_FLAPS,
  LAMINATION_MACHINES,
  type LaminationGluingInputs,
  type LaminationInputs,
  type LaminationLam,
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
import { type ReactNode, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { BoardPicker } from "../board-picker.tsx";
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
import { BoardAndPrice } from "./board-and-price.tsx";
import { InkFields } from "./boxes/print-fields.tsx";
import { LiveLine, summary } from "./boxes/shared.tsx";
import { withFlag, withOptional } from "./flags.ts";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { LaminationDieCutSection } from "./lamination-die-cut-section.tsx";
import { LaminationGluingSection } from "./lamination-gluing-section.tsx";
import { fedBy, fedHint, MachineCodeField, useMachineFedRates } from "./machine-code-field.tsx";
import { PieceStockSheetField } from "./piece-stock-sheet.tsx";
import { GpField } from "./pricing.tsx";
import { StartingRate } from "./starting-rate.tsx";

/**
 * Laminated quote form (engine: @rl-one/domain quoting/types/lamination.ts, a port of rl-erp's
 * laminate.js 'lamination', round 19): the finished box inside, or the blank both pieces are
 * cut to; an outer and an inner piece (style, the outer's own inside size, board, machine,
 * print, glue tab), and the laminator. The editor draws the quantities and prices, with
 * `LaminationPricing` under them.
 */

type Props = QuoteFormProps<LaminationInputs>;

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const money = (v: number) => `$${v.toFixed(2)}`;
const sqftText = (v: number) => v.toLocaleString("en-CA", { maximumFractionDigits: 3 });
/** The size at the start of a blank's summary: "8 × 46 in · 2.556 sq ft". */
const sizeOf = (blank: string | null) => blank?.split(" · ")[0] ?? null;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
/** The most colours offered on a laminated box's outer. */
const MAX_COLOURS = 4;

/** The first column, for live hints. */
const firstColumn = (columns: ReadonlyArray<CalcColumn>): CalcColumn | null => columns[0] ?? null;

/** "Sheet 8 × 46 in, 1 up · 1,050 sheets for 1,000": a piece's sheet at the first quantity. */
function PieceSheets({
  which,
  column,
}: {
  readonly which: LaminationPieceKey;
  readonly column: CalcColumn | null;
}) {
  const sheets = (column?.orderSheets ?? []).filter((s) => s.key.startsWith(`${which}-`));
  if (!column || sheets.length === 0) return null;
  return (
    <>
      {sheets.map((s) => (
        <span key={s.key} className="block" data-testid={`${which}-sheet`}>
          Sheet{" "}
          <b>
            {inchesText(s.sheetW)} × {inchesText(s.sheetL)} in
          </b>
          , {Number.isInteger(s.up) ? s.up : r3(s.up)} up ·{" "}
          <b>{s.sheets.toLocaleString("en-CA")}</b> sheets for {column.qty.toLocaleString("en-CA")}
        </span>
      ))}
    </>
  );
}

function PieceSection({
  which,
  title,
  inputs,
  onChange,
  ctx,
  result,
  readOnly,
}: Props & { readonly which: LaminationPieceKey; readonly title: string }) {
  const p = inputs[which];
  const setPiece = (patch: Partial<LaminationPiece>) =>
    onChange({ ...inputs, [which]: { ...p, ...patch } });
  const set = (patch: Partial<LaminationInputs>) => onChange({ ...inputs, ...patch });
  const dims = laminationPieceDims(inputs)[which];
  const blanks = laminationPieceBlanks(inputs);
  const byBlank = laminationByBlank(inputs);
  const typed = laminationOuterTyped(inputs);
  const inner = which === "inner";
  // The inner has its own size as the quote is sized; until then it shows the outer's.
  const innerOwn = byBlank
    ? inputs.inner.ownSize && n(inputs.inner.blankW) > 0 && n(inputs.inner.blankL) > 0
    : laminationInnerTyped(inputs);
  const glueTab = inner && !innerOwn ? inputs.outer.glueTab : p.glueTab;
  /** The inner's own inside size and glue tab, starting from what it shows. */
  const setInnerSize = (patch: Partial<Pick<LaminationPiece, "L" | "W" | "D" | "glueTab">>) =>
    setPiece({ ownSize: true, L: dims.L, W: dims.W, D: dims.D, glueTab, ...patch });
  /** The inner's own blank, starting from what it shows. */
  const setInnerBlank = (patch: Partial<Pick<LaminationPiece, "blankW" | "blankL">>) =>
    setPiece({ ownSize: true, blankW: blanks.inner.w, blankL: blanks.inner.l, ...patch });
  const sameAsOuter = () =>
    setPiece({ ownSize: false, L: null, W: null, D: null, blankW: null, blankL: null });
  // Die cut out of a sheet: the board is that size, not the piece's.
  const die = laminationDieLayout(laminationSheetType, inputs, inputs.dieCut?.sheet, ctx);
  const blank = summary(result, `${title} ${die ? "sheet" : "blank"}`);
  // A sleeve the outer's size is priced on its own blank, but the job cuts it to the outer's.
  const outerBlank =
    inner && !innerOwn && !die ? sizeOf(summary(result, "Outer piece blank")) : null;
  const first = firstColumn(result.columns);
  const msf = first?.values[`${which}Msf`];
  const machines: ReadonlyArray<{ value: LaminationMachine; label: string }> = [
    { value: "aopack", label: LAMINATION_MACHINES.aopack },
    { value: "jumbo", label: LAMINATION_MACHINES.jumbo },
    ...(which === "outer"
      ? [{ value: "jumboprint" as const, label: LAMINATION_MACHINES.jumboprint }]
      : []),
  ];
  return (
    <QuoteSection
      title={title}
      hint={
        die
          ? "bought at the sheet size, die cut below"
          : byBlank
            ? inner
              ? innerOwn
                ? "cut to its own blank"
                : "cut to the outer's blank"
              : "cut to the blank"
            : inner
              ? innerOwn
                ? "a sleeve of its own size"
                : "a sleeve, the same size as the outer"
              : "made to its own inside size"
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
        {which === "outer" && !byBlank && (
          <QField label="Style">
            <Segmented
              label={`${title} style`}
              value={p.flaps}
              options={LAMINATION_FLAPS}
              onChange={(flaps) => setPiece({ flaps })}
            />
          </QField>
        )}
        <QField label="Machine">
          <Segmented
            label={`${title} machine`}
            value={p.machine}
            options={machines}
            onChange={(machine) => setPiece({ machine })}
          />
        </QField>
        <CheckChip
          checked={p.twoSheets === true}
          title="For a box too big for one sheet: two sheets make one piece, and are laminated and glued together"
          onChange={(on) => onChange({ ...inputs, [which]: withFlag(p, "twoSheets", on) })}
        >
          Joined from two sheets
        </CheckChip>
        <CheckChip
          checked={p.boardSupplied === true}
          title="Its board is not in the price"
          onChange={(on) => onChange({ ...inputs, [which]: withFlag(p, "boardSupplied", on) })}
        >
          Customer supplies the board
        </CheckChip>
        {inner && innerOwn && !readOnly && (
          <Button type="button" size="sm" variant="outline" onClick={sameAsOuter}>
            Same as the outer
          </Button>
        )}
      </div>

      <div className="space-y-2 compact:space-y-1">
        {byBlank ? (
          <FieldGrid cols={4}>
            <InchInput
              label="Blank width"
              value={blanks[which].w}
              onChange={(v) => (inner ? setInnerBlank({ blankW: v }) : set({ blankW: v }))}
              hint="Across the flutes"
            />
            <InchInput
              label="Blank length"
              value={blanks[which].l}
              onChange={(v) => (inner ? setInnerBlank({ blankL: v }) : set({ blankL: v }))}
            />
          </FieldGrid>
        ) : (
          <FieldGrid cols={4}>
            <InchInput
              label="Inside length"
              value={n(inner ? dims.L : p.L)}
              onChange={(L) => (inner ? setInnerSize({ L }) : setPiece({ L }))}
            />
            <InchInput
              label="Inside width"
              value={n(inner ? dims.W : p.W)}
              onChange={(W) => (inner ? setInnerSize({ W }) : setPiece({ W }))}
            />
            <InchInput
              label="Inside depth"
              value={n(inner ? dims.D : p.D)}
              onChange={(D) => (inner ? setInnerSize({ D }) : setPiece({ D }))}
              hint={
                inner
                  ? "The sleeve's height"
                  : p.flaps === "SLEEVE"
                    ? "A sleeve can leave it blank"
                    : undefined
              }
            />
            <InchInput
              label="Glue tab"
              value={glueTab}
              onChange={(v) => (inner ? setInnerSize({ glueTab: v }) : setPiece({ glueTab: v }))}
            />
          </FieldGrid>
        )}
        <LiveLine>
          {byBlank ? (
            <>
              {die
                ? "Bought at the sheet size"
                : `Cut to ${inner ? (innerOwn ? "its own blank" : "the outer's blank") : "the blank"}`}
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
                : typed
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

      <BoardAndPrice
        price={
          !p.board.custom && (
            <NumberInput
              label="Your $/MSF"
              prefix="$"
              allowBlank
              min={0}
              value={p.msfOverride}
              placeholder="book"
              onChange={(v) => setPiece({ msfOverride: v && v > 0 ? v : null })}
            />
          )
        }
      >
        <BoardPicker
          label={`${title} board`}
          value={p.board}
          onChange={(board) => setPiece({ board })}
          ctx={ctx}
          msf={typeof msf === "number" ? msf : undefined}
          sheet={first?.orderSheets.find((s) => s.key.startsWith(`${which}-`))}
          supplied={p.boardSupplied === true}
          compact
          readOnly={readOnly}
        />
      </BoardAndPrice>
      <PieceStockSheetField
        what={title}
        board={p.board}
        blank={die ? { w: die.sheetW, l: die.sheetL } : laminationPieceBlank(inputs, which, ctx)}
        noun={die ? "sheet" : "blank"}
        value={p.stockSheet}
        onChange={(stockSheet) => setPiece({ stockSheet })}
        readOnly={readOnly}
      />

      {which === "outer" && p.machine === "jumboprint" && (
        <div className="space-y-2">
          <InkFields
            print={p.print}
            onChange={(print) => setPiece({ print })}
            ctx={ctx}
            max={MAX_COLOURS}
          />
          <QuoteHint>
            Printing set-up, ink and the print add-on come from the Boxes rates. Plates are billed
            once, not in the unit price.
          </QuoteHint>
        </div>
      )}
    </QuoteSection>
  );
}

export function LaminationForm(props: Props) {
  const { inputs, onChange, result, readOnly, ctx } = props;
  const set = (patch: Partial<LaminationInputs>) => onChange({ ...inputs, ...patch });
  const { dieProcesses, gluing } = inputs as LaminationInputs &
    DieProcessInputs &
    LaminationGluingInputs;
  const first = firstColumn(result.columns);
  const glueSqft = first?.values.glueSqft;
  const made = first?.values.made;
  const byBlank = laminationByBlank(inputs);
  const toggleBlank = (on: boolean) => {
    // Start the blank from the one the outer's style and size lay out.
    const was = laminationOuterBlank(inputs, ctx);
    const next: LaminationInputs = on
      ? {
          ...inputs,
          sizeBy: "blank",
          blankW: n(inputs.blankW) > 0 ? inputs.blankW : r3(was.w),
          blankL: n(inputs.blankL) > 0 ? inputs.blankL : r3(was.l),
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
            <InchInput label="Inside length" value={inputs.L} onChange={(v) => set({ L: v })} />
            <InchInput label="Inside width" value={inputs.W} onChange={(v) => set({ W: v })} />
            <InchInput label="Inside depth" value={inputs.D} onChange={(v) => set({ D: v })} />
          </FieldGrid>
        </div>
      </QuoteSection>

      <PieceSection {...props} which="outer" title="Outer piece" />
      <PieceSection {...props} which="inner" title="Inner piece" />

      <LaminatorSection
        lam={inputs.lam}
        onChange={(lam) => set({ lam })}
        help={
          <p>
            Price = (both pieces + laminator set-up and running + glue) ÷ (1 − margin), plus the
            print add-on.{" "}
            {byBlank
              ? "Each piece is costed as a flat blank on its own board and machine."
              : "Each piece is costed as a slotted box; the joint is glued below."}
          </p>
        }
      >
        {typeof glueSqft === "number" && (
          <>
            {" "}
            · glue area <b>{sqftText(glueSqft)}</b> sq ft{byBlank ? "" : " (the smaller blank)"}
          </>
        )}
        {first && typeof made === "number" && (
          <>
            {" "}
            · {first.qty.toLocaleString("en-CA")} laminated = <b>{made.toLocaleString("en-CA")}</b>{" "}
            of each piece made
          </>
        )}
      </LaminatorSection>
      <LaminationDieCutSection
        value={inputs.dieCut}
        onChange={(dieCut) => {
          const { dieCut: _, ...rest } = inputs;
          onChange(dieCut ? { ...rest, dieCut } : rest);
        }}
        piece={laminationSheetType.piece(inputs)}
        noSheet={
          byBlank
            ? "Its sheet size and trim are worked out when both pieces are one size, each cut from one sheet. Until then the number out only sets how many strokes the job takes."
            : "Tick Quote by the blank size to set the die's finished size, trim and sheet size. By the inside size, the number out only sets how many strokes the job takes."
        }
        ctx={ctx}
        readOnly={readOnly}
        processes={dieProcesses}
        onProcessesChange={(next) => onChange(withOptional(inputs, "dieProcesses", next))}
      />
      <LaminationGluingSection
        value={gluing}
        onChange={(next) => onChange(withOptional(inputs, "gluing", next))}
      />
    </QuoteForm>
  );
}

/**
 * The laminator: crew, rates, set-up, speed, glue and spoilage, with a live line of what they
 * come to (`children` adds to it). Laminated and Custom laminated share it.
 */
export function LaminatorSection({
  lam: L,
  onChange,
  help,
  children,
}: {
  readonly lam: LaminationLam;
  readonly onChange: (lam: LaminationLam) => void;
  readonly help: ReactNode;
  readonly children?: ReactNode;
}) {
  const setLam = (patch: Partial<LaminationLam>) => onChange({ ...L, ...patch });
  return (
    <QuoteSection title="Laminating" hint="gluing happens here" help={help}>
      <FieldGrid cols={4}>
        <NumberInput
          label="Crew (people)"
          min={0}
          value={L.crew}
          onChange={(v) => setLam({ crew: v ?? 0 })}
        />
        <NumberInput
          label="Rate each"
          prefix="$"
          suffix="/hr"
          min={0}
          value={L.ratePerPerson}
          onChange={(v) => setLam({ ratePerPerson: v ?? 0 })}
        />
        <NumberInput
          label="Set-up"
          suffix="min"
          min={0}
          value={L.setupMin}
          onChange={(v) => setLam({ setupMin: v ?? 0 })}
        />
        <NumberInput
          label="Speed (pcs/hr)"
          min={0}
          value={L.speed}
          onChange={(v) => setLam({ speed: v ?? 0 })}
        />
        <NumberInput
          label="Glue"
          prefix="$"
          suffix="/MSF"
          min={0}
          value={L.adhesivePerMSF}
          onChange={(v) => setLam({ adhesivePerMSF: v ?? 0 })}
        />
        <NumberInput
          label="Spoilage"
          suffix="%"
          min={0}
          value={L.spoilPct}
          onChange={(v) => setLam({ spoilPct: v ?? 0 })}
        />
      </FieldGrid>
      <LiveLine>
        Crew <b>{money(n(L.crew) * n(L.ratePerPerson))}</b>/hr
        {children}
      </LiveLine>
    </QuoteSection>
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
  const laminator = machineOf(R.machineCode);
  const set = (patch: Partial<LaminationRateTable>) => onChange({ ...R, ...patch });
  const field = (
    key: keyof LaminationLam | "marginPct",
    label: string,
    unit: { prefix?: string; suffix?: string },
    /** What the laminator's machine gives instead, once Setup has it. */
    from?: "rate" | "setup" | "speed",
  ) => {
    const fed = from !== undefined && fedBy(laminator, from);
    return (
      <NumberInput
        key={key}
        label={label}
        min={0}
        {...unit}
        value={shown[key]}
        disabled={fed}
        onChange={(v) => set({ [key]: v ?? 0 })}
        hint={
          fed ? (
            fedHint(laminator)
          ) : R[key] === LAMINATION_DEFAULT_RATES[key] ? (
            <StartingRate />
          ) : undefined
        }
      />
    );
  };
  return (
    <QuoteSection
      title="Laminated"
      hint="New Laminated and Custom laminated quotes copy these; each quote can change them"
    >
      <FieldGrid cols={4}>
        {field("crew", "Laminator crew (people)", {}, "rate")}
        {field("ratePerPerson", "Rate each", { prefix: "$", suffix: "/hr" }, "rate")}
        {field("setupMin", "Set-up", { suffix: "min" }, "setup")}
        {field("speed", "Speed (pcs/hr)", {}, "speed")}
        {field("adhesivePerMSF", "Glue", { prefix: "$", suffix: "/MSF" })}
        {field("spoilPct", "Spoilage", { suffix: "%" })}
        {field("marginPct", "Margin", { suffix: "%" })}
        <QField label="Default quantities">
          <QuantityListInput
            value={R.columns}
            onChange={(columns) => set({ columns })}
            aria-label="Default quantities"
          />
        </QField>
        <MachineCodeField
          value={R.machineCode}
          hint="Where a won quote's laminating step lands"
          onChange={(machineCode) => set({ machineCode })}
        />
      </FieldGrid>
      <QuoteHint>Board, blanks, the AOpack and the Jumbo come from the Boxes rates.</QuoteHint>
    </QuoteSection>
  );
}
