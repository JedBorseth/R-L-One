import {
  type CalcColumn,
  inchesText,
  LAMINATION_DEFAULT_RATES,
  LAMINATION_FLAPS,
  LAMINATION_MACHINES,
  type LaminationInputs,
  type LaminationLam,
  type LaminationMachine,
  type LaminationPiece,
  type LaminationPieceKey,
  type LaminationRateTable,
  laminationPieceDims,
  mergeRates,
} from "@rl-one/domain/quoting";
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
  SelectInput,
  TextInput,
} from "../fields.tsx";
import { BoardAndPrice } from "./board-and-price.tsx";
import { LiveLine, summary } from "./boxes/shared.tsx";
import type { QuoteFormProps, RatesEditorProps } from "./form-types.ts";
import { GpField } from "./pricing.tsx";

/**
 * Laminated quote form (engine: @rl-one/domain quoting/types/lamination.ts, a port of rl-erp's
 * laminate.js 'lamination', round 19): the finished box inside, an outer and an inner piece
 * (style, size, board, machine, print, glue tab), and the laminator. The editor draws the
 * quantities and prices, with `LaminationPricing` under them.
 */

type Props = QuoteFormProps<LaminationInputs>;

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const money = (v: number) => `$${v.toFixed(2)}`;
const sqftText = (v: number) => v.toLocaleString("en-CA", { maximumFractionDigits: 3 });
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const COLOURS = [1, 2, 3, 4].map((c) => ({
  value: String(c),
  label: `${c} colour${c > 1 ? "s" : ""}`,
}));

/** The first column, for live hints. */
const firstColumn = (columns: ReadonlyArray<CalcColumn>): CalcColumn | null => columns[0] ?? null;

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
  const dims = laminationPieceDims(inputs)[which];
  const blank = summary(result, `${title} blank`);
  const first = firstColumn(result.columns);
  const msf = first?.values[`${which}Msf`];
  const machines: ReadonlyArray<{ value: LaminationMachine; label: string }> = [
    { value: "aopack", label: LAMINATION_MACHINES.aopack },
    { value: "jumbo", label: LAMINATION_MACHINES.jumbo },
    ...(which === "outer"
      ? [{ value: "jumboprint" as const, label: LAMINATION_MACHINES.jumboprint }]
      : []),
  ];
  const toggleAuto = (auto: boolean) => {
    if (auto) return setPiece({ auto: true });
    // Start the typed size from the size it was using.
    const was = laminationPieceDims({ ...inputs, [which]: { ...p, auto: true } })[which];
    setPiece({
      auto: false,
      L: n(p.L) > 0 ? p.L : r3(was.L),
      W: n(p.W) > 0 ? p.W : r3(was.W),
      D: n(p.D) > 0 ? p.D : r3(was.D),
    });
  };
  return (
    <QuoteSection
      title={title}
      hint={which === "outer" ? "made to the box inside" : "a sleeve, the same size as the outer"}
      help={
        <p>
          {which === "outer" ? "The standard glue tab is 1.625 in. " : ""}Your $/MSF prices the
          board yourself; blank takes the price book's.
        </p>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        {which === "outer" && (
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
      </div>

      <div className="space-y-2 compact:space-y-1">
        {which === "outer" && (
          <div className="flex flex-wrap items-end gap-3">
            <InchInput
              label="Glue tab"
              className="w-24"
              value={p.glueTab}
              onChange={(glueTab) => setPiece({ glueTab })}
            />
            <CheckChip checked={p.auto} onChange={toggleAuto}>
              Same as the box inside
            </CheckChip>
          </div>
        )}
        {which === "outer" && !p.auto && (
          <FieldGrid cols={3}>
            <InchInput label="Inside length" value={n(p.L)} onChange={(L) => setPiece({ L })} />
            <InchInput label="Inside width" value={n(p.W)} onChange={(W) => setPiece({ W })} />
            <InchInput
              label="Inside depth"
              value={n(p.D)}
              onChange={(D) => setPiece({ D })}
              hint={p.flaps === "SLEEVE" ? "A sleeve can leave it blank" : undefined}
            />
          </FieldGrid>
        )}
        <LiveLine>
          Inside <b>{[dims.L, dims.W, dims.D].map(inchesText).join(" × ")}</b>
          {which === "inner" ? " (the outer's size, glue tab and scores)" : ""}
          {blank && (
            <>
              <br />
              Blank <b>{blank}</b>
            </>
          )}
        </LiveLine>
      </div>

      <BoardAndPrice
        price={
          <NumberInput
            label="Your $/MSF"
            prefix="$"
            allowBlank
            min={0}
            value={p.msfOverride}
            placeholder="book"
            onChange={(v) => setPiece({ msfOverride: v && v > 0 ? v : null })}
          />
        }
      >
        <BoardPicker
          label={`${title} board`}
          value={p.board}
          onChange={(board) => setPiece({ board })}
          ctx={ctx}
          msf={typeof msf === "number" ? msf : undefined}
          compact
          readOnly={readOnly}
        />
      </BoardAndPrice>

      {which === "outer" && p.machine === "jumboprint" && (
        <div className="space-y-2">
          <FieldGrid cols={3}>
            <SelectInput
              label="Colours"
              value={String(Math.min(4, Math.max(1, p.print.colours)))}
              options={COLOURS}
              onChange={(v) => setPiece({ print: { ...p.print, colours: Number(v) } })}
            />
            <NumberInput
              label="Ink coverage"
              suffix="%"
              min={0}
              value={p.print.coverage}
              onChange={(v) => setPiece({ print: { ...p.print, coverage: Math.min(100, v ?? 0) } })}
            />
            <NumberInput
              label="Plates (one-time)"
              prefix="$"
              min={0}
              value={p.print.plateCost}
              onChange={(v) => setPiece({ print: { ...p.print, plateCost: v ?? 0 } })}
            />
          </FieldGrid>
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
  const { inputs, onChange, result, readOnly } = props;
  const set = (patch: Partial<LaminationInputs>) => onChange({ ...inputs, ...patch });
  const setLam = (patch: Partial<LaminationLam>) => set({ lam: { ...inputs.lam, ...patch } });
  const L = inputs.lam;
  const first = firstColumn(result.columns);
  const glueSqft = first?.values.glueSqft;
  const made = first?.values.made;
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Box"
        hint="corrugated to corrugated"
        help={
          <p>
            The finished box inside. The outer is made to it and the inner is a sleeve the same
            size, glued flat to the back of the outer and scored where its panels are; each piece
            has its own board.
          </p>
        }
      >
        <FieldGrid cols={3}>
          <InchInput label="Inside length" value={inputs.L} onChange={(v) => set({ L: v })} />
          <InchInput label="Inside width" value={inputs.W} onChange={(v) => set({ W: v })} />
          <InchInput label="Inside depth" value={inputs.D} onChange={(v) => set({ D: v })} />
        </FieldGrid>
      </QuoteSection>

      <PieceSection {...props} which="outer" title="Outer piece" />
      <PieceSection {...props} which="inner" title="Inner piece" />

      <QuoteSection
        title="Laminating"
        hint="gluing happens here"
        help={
          <p>
            Price = (both pieces + laminator set-up and running + glue) ÷ (1 − margin), plus the
            print add-on. Each piece is costed as a slotted box, without gluing.
          </p>
        }
      >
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
          {typeof glueSqft === "number" && (
            <>
              {" "}
              · glue area <b>{sqftText(glueSqft)}</b> sq ft (the smaller blank)
            </>
          )}
          {first && typeof made === "number" && (
            <>
              {" "}
              · {first.qty.toLocaleString("en-CA")} laminated ={" "}
              <b>{made.toLocaleString("en-CA")}</b> of each piece made
            </>
          )}
        </LiveLine>
      </QuoteSection>
    </QuoteForm>
  );
}

/** The margin every break takes unless it has its own. */
export function LaminationPricing({ inputs, onChange }: Props) {
  return (
    <GpField
      label="Margin, all breaks"
      value={inputs.marginPct}
      onChange={(marginPct) => onChange({ ...inputs, marginPct, gpByCol: {} })}
    />
  );
}

const PLACEHOLDER = "placeholder — enter your rate";

export function LaminationRates({ value, onChange }: RatesEditorProps) {
  const R: LaminationRateTable = mergeRates(LAMINATION_DEFAULT_RATES, value);
  const set = (patch: Partial<LaminationRateTable>) => onChange({ ...R, ...patch });
  const field = (
    key: keyof LaminationLam | "marginPct",
    label: string,
    unit: { prefix?: string; suffix?: string },
  ) => (
    <NumberInput
      key={key}
      label={label}
      min={0}
      {...unit}
      value={R[key]}
      onChange={(v) => set({ [key]: v ?? 0 })}
      hint={R[key] === LAMINATION_DEFAULT_RATES[key] ? PLACEHOLDER : undefined}
    />
  );
  return (
    <QuoteSection title="Laminated" hint="New quotes copy these; each quote can change them">
      <FieldGrid cols={4}>
        {field("crew", "Laminator crew (people)", {})}
        {field("ratePerPerson", "Rate each", { prefix: "$", suffix: "/hr" })}
        {field("setupMin", "Set-up", { suffix: "min" })}
        {field("speed", "Speed (pcs/hr)", {})}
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
        <TextInput
          label="RL One machine"
          value={R.machineCode ?? ""}
          placeholder="none"
          hint="Where a won quote's laminating step lands"
          onChange={(code) => set({ machineCode: code.trim() ? code.trim().toUpperCase() : null })}
        />
      </FieldGrid>
      <QuoteHint>Board, blanks, the AOpack and the Jumbo come from the Boxes rates.</QuoteHint>
    </QuoteSection>
  );
}
