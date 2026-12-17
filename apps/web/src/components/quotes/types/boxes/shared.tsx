import {
  BOX_STYLES,
  type BoxesInputs,
  type BoxesRates,
  boxesRates,
  boxGeometry,
  boxMachineCost,
  boxStockPieces,
  breakGp,
  type CalcResult,
  defaultBoxesRates,
  inchesText,
  intText,
  type QuotingContext,
  round16,
  stockSheetOnBox,
} from "@rl-one/domain/quoting";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { BoardPicker } from "../../board-picker.tsx";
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
} from "../../fields.tsx";
import { gpChoices, withBreakGp } from "../../price-table.tsx";
import { StockSheetsCard } from "../../stock-sheets-card.tsx";
import type { QuoteFormProps } from "../form-types.ts";
import { PalletCard } from "./pallet-card.tsx";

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

const money4 = (v: number) => `$${v.toFixed(v < 10 ? 4 : 2)}`;

/** A muted live line under a group of fields. */
export function LiveLine({ children }: { readonly children: ReactNode }) {
  return (
    <p className="bg-muted/60 rounded-md px-2.5 py-1.5 text-xs leading-relaxed tabular-nums">
      {children}
    </p>
  );
}

/** Inside / outside switch; switching keeps the same box and shows it the other way. */
export function IdOdSwitch({
  inputs,
  set,
  ctx,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
}) {
  return (
    <QField label="Sizes are">
      <Segmented
        label="Sizes are inside or outside"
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
    </QField>
  );
}

/** "Inside … · outside …" and the flute allowances in use. */
export function AllowanceHint({
  inputs,
  result,
  ctx,
}: {
  readonly inputs: BoxesInputs;
  readonly result: CalcResult;
  readonly ctx: QuotingContext;
}) {
  const R = ratesFor(ctx);
  const g = boxGeometry(inputs, R, ctx.settings, "");
  if (!g.dims) return null;
  const a = R.allow[g.dims.flute];
  const blank = summary(result, "Blank (W × L)");
  return (
    <LiveLine>
      Inside <b>{summary(result, "Inside (ID)")}</b> · outside{" "}
      <b>{summary(result, "Outside (OD)")}</b>
      {blank && (
        <>
          {" "}
          · blank <b>{blank}</b>
        </>
      )}
      <br />
      <span className="text-muted-foreground">
        {g.dims.flute} flute allowances: length +{inchesText(a?.l ?? 0)}, width +
        {inchesText(a?.w ?? 0)}, depth +{inchesText(a?.d ?? 0)} per panel
        {g.blank.kind === "tray" ? "; sides get half the depth allowance" : ""}
        {g.blank.kind === "slotted" && g.blank.panels
          ? `; flaps ${inchesText(g.blank.panels.flap)}`
          : ""}
      </span>
    </LiveLine>
  );
}

/** The blank and sq ft per piece, for styles without allowances. */
export function BlankHint({ result }: { readonly result: CalcResult }) {
  const blank = summary(result, "Blank (W × L)");
  const sqft = summary(result, /^Sq ft \//);
  if (!blank) return null;
  return (
    <LiveLine>
      Blank <b>{blank}</b>
      {sqft && <> · {sqft} sq ft each</>}
    </LiveLine>
  );
}

export function ScoreNote({
  inputs,
  set,
  label,
  placeholder,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly label: string;
  readonly placeholder: string;
}) {
  return (
    <TextInput
      label={label}
      value={inputs.scoreNote}
      placeholder={placeholder}
      onChange={(scoreNote) => set({ scoreNote })}
      hint="Goes on the sheet order and the job, no charge."
    />
  );
}

/** Board picker, the manual $/MSF, and the $/MSF in use. */
export function BoardSection({
  inputs,
  set,
  ctx,
  result,
  readOnly,
}: BoxFormProps & { readonly set: SetInputs }) {
  const per = summary(result, "$/MSF");
  const firstMsf =
    result.columns.find((c) => c.key !== "small")?.msf ?? result.columns[0]?.msf ?? undefined;
  return (
    <QuoteSection title="Board" hint="grade + upgrades from the price books">
      <BoardPicker
        value={inputs.board}
        onChange={(board) => set({ board })}
        ctx={ctx}
        msf={firstMsf ?? undefined}
        compact
        readOnly={readOnly}
      />
      {per && (
        <LiveLine>
          {inputs.board.custom || inputs.msfOverride ? "Your price" : "Price book"}: <b>{per}</b>
        </LiveLine>
      )}
      {/* A board that isn't listed carries its own price. */}
      {!inputs.board.custom && (
        <FieldGrid cols={2}>
          <NumberInput
            label="Your $/MSF"
            prefix="$"
            allowBlank
            min={0}
            value={inputs.msfOverride}
            onChange={(msfOverride) =>
              set({ msfOverride: msfOverride && msfOverride > 0 ? msfOverride : null })
            }
            hint="Blank = the price book. Use it when the books can't price this board."
          />
        </FieldGrid>
      )}
    </QuoteSection>
  );
}

const PRINT_COLOURS = [1, 2, 3, 4, 5, 6].map((n) => ({
  value: String(n),
  label: `${n} colour${n > 1 ? "s" : ""}`,
}));

/** Colours, ink coverage and plates (Jumbo printing, or die cut printed on the cutter). */
export function PrintFields({
  inputs,
  set,
  ctx,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
}) {
  const R = ratesFor(ctx);
  return (
    <div className="space-y-2">
      <FieldGrid cols={3}>
        <SelectInput
          label="Colours"
          value={String(inputs.print.colours)}
          options={PRINT_COLOURS}
          onChange={(v) => set({ print: { ...inputs.print, colours: Number(v) } })}
        />
        <NumberInput
          label="Ink coverage"
          suffix="%"
          min={0}
          value={inputs.print.coverage}
          onChange={(v) => set({ print: { ...inputs.print, coverage: Math.min(100, v ?? 0) } })}
        />
        <NumberInput
          label="Plates (one-time)"
          prefix="$"
          min={0}
          value={inputs.print.plateCost}
          onChange={(v) => set({ print: { ...inputs.print, plateCost: v ?? 0 } })}
        />
      </FieldGrid>
      <QuoteHint>
        Set-up {R.printSetupMinPerColour} min per colour; ink ${R.inkPerMSF}/MSF per colour at 100%
        coverage. Plates are billed separately, not in the unit price. Printing also adds{" "}
        {R.printMaterialPct}% of material to the selling price.
      </QuoteHint>
    </div>
  );
}

/** Machine ticks with their $/pc, gluing difficulty, printing and extras. */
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
  const onJumbo = !!(inputs.machines.jumbo || inputs.machines.jumboprint);
  const tick = (key: string, on: boolean) => set({ machines: { ...inputs.machines, [key]: on } });
  return (
    <QuoteSection title="Machines" hint="tick what the job runs on">
      <ChipRow>
        {offered.map((m) => {
          const c = boxMachineCost(m, ctx.settings);
          return (
            <CheckChip
              key={m.key}
              checked={!!inputs.machines[m.key]}
              onChange={(on) => tick(m.key, on)}
            >
              {m.label}
              <span className="text-muted-foreground text-xs font-normal tabular-nums">
                {c.hourly > 0 && m.pcsPerHr > 0
                  ? `${money4(c.perPc)}/${m.basis === "sheet" ? "sheet" : "pc"}`
                  : "no rate"}
              </span>
            </CheckChip>
          );
        })}
      </ChipRow>
      {inputs.machines.gluing && (
        <QField label="Gluing difficulty (× gluing $/pc)">
          <Segmented
            label="Gluing difficulty"
            value={String(inputs.difficulty)}
            options={["1", "2", "3", "4"].map((v) => ({ value: v, label: v }))}
            onChange={(v) => set({ difficulty: Number(v) })}
          />
        </QField>
      )}
      {st.print && !st.dieCut && inputs.machines.jumboprint && (
        <PrintFields inputs={inputs} set={set} ctx={ctx} />
      )}
      {children}
      {st.extras && Object.keys(R.extras).length > 0 && (
        <div className="space-y-1">
          <ChipRow>
            {Object.entries(R.extras).map(([k, x]) => (
              <CheckChip
                key={k}
                checked={!!inputs.extras[k]}
                disabled={x.jumboOnly && !onJumbo}
                title={
                  x.jumboOnly && !onJumbo
                    ? "Cut on the Jumbo: tick Jumbo plain or Jumbo printing"
                    : undefined
                }
                onChange={(on) => set({ extras: { ...inputs.extras, [k]: on } })}
              >
                {x.label}
                <span className="text-muted-foreground text-xs font-normal">
                  {money4(x.perPc)}/pc + {x.setupMin} min{x.jumboOnly ? " · Jumbo only" : ""}
                </span>
              </CheckChip>
            ))}
          </ChipRow>
        </div>
      )}
    </QuoteSection>
  );
}

/** The sheet bought from the supplier: the blank (1 up) or a size and number up typed in. */
export function OrderSheetSection({
  inputs,
  set,
  ctx,
  result,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
  readonly result: CalcResult;
}) {
  const st = BOX_STYLES[inputs.style];
  const line = inputs.orderSheets[0] ?? { auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: null };
  const byLayout = st.padSheet && inputs.padSheet.mode !== "manual";
  const setLine = (patch: Partial<typeof line>) =>
    set({ orderSheets: [{ ...line, ...patch }, ...inputs.orderSheets.slice(1)] });
  const now = summary(result, "Sheet to order");
  return (
    <QuoteSection title="Sheets to order" hint="what you buy from the board supplier">
      {!st.padSheet && (
        <Segmented
          label="Sheet size"
          value={line.auto ? "blank" : "custom"}
          options={[
            { value: "blank", label: "The blank, 1 up" },
            { value: "custom", label: "Another size / number up" },
          ]}
          onChange={(v) => {
            if (v === "blank") return setLine({ auto: true, up: 1 });
            const b = boxGeometry(inputs, ratesFor(ctx), ctx.settings, "").blank;
            setLine({
              auto: false,
              sheetW: line.sheetW > 0 ? line.sheetW : round16(b.w),
              sheetL: line.sheetL > 0 ? line.sheetL : round16(b.l),
            });
          }}
        />
      )}
      <FieldGrid cols={4}>
        {!line.auto && !byLayout && (
          <>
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
          </>
        )}
        <NumberInput
          label="Overs"
          suffix="%"
          allowBlank
          min={0}
          value={line.oversPct}
          onChange={(oversPct) => setLine({ oversPct })}
          hint={`Blank = ${ctx.settings.oversPct}% (quoting default)`}
        />
      </FieldGrid>
      {now && (
        <LiveLine>
          Sheets for the first full-size column: <b>{now}</b>
        </LiveLine>
      )}
      <QuoteHint>
        Material per piece = ordered sheet sq ft ÷ number up × waste. Overs only change how many
        sheets you order.
        {byLayout ? " The size and number up follow the sheet layout above." : ""}
      </QuoteHint>
    </QuoteSection>
  );
}

/**
 * Full stock sheets on hand for the board (rl-erp round 21), under Sheets to order. Use: pads
 * and die cut cut from that sheet (stock layout); other boxes order it at its number up.
 */
export function BoxStockSheets({ inputs, onChange, ctx, readOnly }: BoxFormProps) {
  const R = ratesFor(ctx);
  const { pieces, rotate } = boxStockPieces(inputs, R);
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

/** The stock sheet actually cut from on a small run (rl-erp's "actual sheet"). */
export function SmallRunFields({
  inputs,
  set,
  result,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly result: CalcResult;
}) {
  const sqft = summary(result, /^Sq ft \//);
  return (
    <div className="space-y-2">
      <FieldGrid cols={3}>
        <NumberInput
          label="Actual sheet W"
          suffix="in"
          allowBlank
          min={0}
          value={inputs.actualW}
          onChange={(actualW) => set({ actualW })}
        />
        <NumberInput
          label="Actual sheet L"
          suffix="in"
          allowBlank
          min={0}
          value={inputs.actualL}
          onChange={(actualL) => set({ actualL })}
        />
        <NumberInput
          label="Amount / sheet"
          allowBlank
          min={0}
          value={inputs.perSheet}
          onChange={(perSheet) => set({ perSheet })}
        />
      </FieldGrid>
      <QuoteHint>
        Small runs (under the small-run sq ft) are costed on this stock sheet. Leave blank to use
        the blank.
        {sqft?.includes("small run") ? ` Now: ${sqft.split("· ")[1]} sq ft each.` : ""}
      </QuoteHint>
    </div>
  );
}

/** Gross profit, freight, and how the job goes on pallets and trucks. */
export function MarginSection({
  inputs,
  set,
  ctx,
  result,
}: {
  readonly inputs: BoxesInputs;
  readonly set: SetInputs;
  readonly ctx: QuotingContext;
  readonly result: CalcResult;
}) {
  const gpOpts = (v: number) => gpChoices(v).map((x) => ({ value: String(x), label: `${x}%` }));
  const cur = String(inputs.gpPct);
  const freightPc = result.columns[0]?.values.freightPc;
  const R = ratesFor(ctx);
  // New quotes start from the rate table's gross profit, a made-up one until it is set or imported.
  const placeholderGp = R.gpPct === defaultBoxesRates().gpPct && inputs.gpPct === R.gpPct;
  const st = BOX_STYLES[inputs.style];
  const pallet = result.pallet;
  const worked = pallet?.load.perPallet ?? 0;
  const typed = inputs.freight.perPallet > 0;
  const setFreight = (patch: Partial<BoxesInputs["freight"]>) =>
    set({ freight: { ...inputs.freight, ...patch } });
  return (
    <QuoteSection title="Margin & freight">
      <FieldGrid cols={4}>
        <SelectInput
          label="Gross profit, all breaks"
          value={cur}
          options={gpOpts(inputs.gpPct)}
          onChange={(v) => set({ gpPct: Number(v), gpByCol: {} })}
          hint={
            placeholderGp ? (
              <span className="text-warning-ink">
                placeholder: set the starting gross profit on Quoting rates
              </span>
            ) : undefined
          }
        />
        {result.columns.map((c) => {
          const gp = breakGp(inputs.gpByCol, c.key, inputs.gpPct);
          return (
            <SelectInput
              key={c.key}
              label={`Gross profit, ${c.label}`}
              value={String(gp)}
              options={gpOpts(gp)}
              onChange={(v) =>
                set({ gpByCol: withBreakGp(inputs.gpByCol, result.columns, c.key, Number(v)) })
              }
              hint={inputs.gpByCol?.[c.key] !== undefined ? "This break only" : undefined}
            />
          );
        })}
      </FieldGrid>
      <FieldGrid cols={4}>
        <NumberInput
          label="Truck freight"
          prefix="$"
          min={0}
          value={inputs.freight.truck}
          onChange={(v) => set({ freight: { ...inputs.freight, truck: v ?? 0 } })}
        />
        <NumberInput
          label="Qty per pallet"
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
                onClick={() => setFreight({ perPallet: 0 })}
              >
                Use the worked-out {worked > 0 ? intText(worked) : "quantity"}
              </Button>
            ) : (
              "Blank = worked out"
            )
          }
        />
        <NumberInput
          label="Order qty (freight ÷)"
          allowBlank
          min={0}
          value={inputs.freight.orderQty}
          onChange={(orderQty) =>
            set({
              freight: { ...inputs.freight, orderQty: orderQty && orderQty > 0 ? orderQty : null },
            })
          }
          hint="Blank = each column's quantity"
        />
      </FieldGrid>
      <FieldGrid cols={4}>
        <NumberInput
          label="Pallet W"
          suffix="in"
          allowBlank
          min={0}
          value={inputs.freight.palletW}
          placeholder={String(R.palletWidthIn)}
          onChange={(v) => setFreight({ palletW: v && v > 0 ? v : null })}
          hint="This job only"
        />
        <NumberInput
          label="Pallet L"
          suffix="in"
          allowBlank
          min={0}
          value={inputs.freight.palletL}
          placeholder={String(R.palletLengthIn)}
          onChange={(v) => setFreight({ palletL: v && v > 0 ? v : null })}
        />
        <NumberInput
          label="Max stack"
          suffix="in"
          allowBlank
          min={0}
          value={inputs.freight.loadHeight}
          placeholder={String(R.palletLoadHeightIn)}
          onChange={(v) => setFreight({ loadHeight: v && v > 0 ? v : null })}
          hint="Blank = the rates"
        />
      </FieldGrid>
      {pallet && (
        <PalletCard pallet={pallet} columns={result.columns} unit={st.many} one={st.one} />
      )}
      {inputs.freight.truck > 0 && typeof freightPc === "number" && (
        <LiveLine>
          Freight {money4(freightPc)} each on the first column ({formatMoney(inputs.freight.truck)}{" "}
          a truck).
        </LiveLine>
      )}
      <QuoteHint>US$ prices = CAD ÷ {ctx.settings.usdSell} (Quoting settings).</QuoteHint>
    </QuoteSection>
  );
}
