import {
  boxesRatesOf,
  type CalcColumn,
  DIE_CUTTERS,
  type DieProcessInputs,
  type DieSheetLayout,
  inchesText,
  LAMINATION_DIE_CUTTERS,
  type LaminationDieCut,
  type LaminationDieCutInputs,
  type LaminationGluingInputs,
  type LaminationLam,
  type LaminationPiece,
  laminationNumberOut,
  newDieSheet,
  newLaminationDieCut,
  type QuotingContext,
  strippedByHand,
  withNumberOut,
} from "@rl-one/domain/quoting";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  CheckChip,
  FieldGrid,
  NumberInput,
  QField,
  QuoteHint,
  QuoteSection,
  Segmented,
} from "../fields.tsx";
import { BoardAndPrice } from "./board-and-price.tsx";
import { InkFields } from "./boxes/print-fields.tsx";
import { DieProcessesFields } from "./die-processes-fields.tsx";
import { DieSheetFields } from "./die-sheet-fields.tsx";
import { fieldsOf } from "./fields-of.ts";
import { flagTick, withOptional } from "./flags.ts";
import { DieFields, GluingDifficulty, LevelPicker, LiveLine } from "./parts.tsx";
import { PieceStockSheetField } from "./piece-stock-sheet.tsx";

/** What the Laminated and Custom laminated forms share. */

type Size = { readonly w: number; readonly l: number };
/** What a laminated box's piece and a custom laminated quote's layer both have. */
type Piece = Pick<
  LaminationPiece,
  "board" | "msfOverride" | "stockSheet" | "print" | "twoSheets" | "boardSupplied"
>;

export const sqftText = (v: number) => v.toLocaleString("en-CA", { maximumFractionDigits: 3 });

/** The ticks of a piece or layer. */
export function PieceTicks<P extends Piece>({
  piece,
  onChange,
  of,
  one,
}: {
  readonly piece: P;
  readonly onChange: (piece: P) => void;
  /** What is too big for one sheet, and what two sheets make: for the tick's title. */
  readonly of: string;
  readonly one: string;
}) {
  return (
    <>
      <CheckChip
        title={`For a ${of} too big for one sheet: two sheets make one ${one}, and are laminated and glued together`}
        {...flagTick(piece, onChange, "twoSheets")}
      >
        Joined from two sheets
      </CheckChip>
      <CheckChip
        title="Its board is not in the price"
        {...flagTick(piece, onChange, "boardSupplied")}
      >
        Customer supplies the board
      </CheckChip>
    </>
  );
}

/** A piece's or layer's board and price, the stock sheet it is cut from, and its printing. */
export function PieceBoard({
  name,
  at,
  column,
  piece,
  onChange,
  blank,
  die,
  printed,
  ctx,
  readOnly,
}: {
  /** "Outer piece", "Layer 2". */
  readonly name: string;
  /** Its name in the calculation: "outer", "layer1". */
  readonly at: string;
  /** The first quantity's column. */
  readonly column: CalcColumn | undefined;
  readonly piece: Piece;
  readonly onChange: (patch: Partial<Piece>) => void;
  readonly blank: Size;
  /** The sheet it is bought as when a die cuts the pieces out of it. */
  readonly die: DieSheetLayout | null;
  readonly printed: boolean;
  readonly ctx: QuotingContext;
  readonly readOnly: boolean;
}) {
  const msf = column?.values[`${at}Msf`];
  return (
    <>
      <BoardAndPrice
        of={piece}
        onChange={onChange}
        label={`${name} board`}
        ctx={ctx}
        msf={typeof msf === "number" ? msf : undefined}
        sheet={column?.orderSheets.find((s) => s.key.startsWith(`${at}-`))}
        readOnly={readOnly}
      />
      <PieceStockSheetField
        what={name}
        board={piece.board}
        blank={die ? { w: die.sheetW, l: die.sheetL } : blank}
        noun={die ? "sheet" : "blank"}
        value={piece.stockSheet}
        onChange={(stockSheet) => onChange({ stockSheet })}
        readOnly={readOnly}
      />
      {printed && (
        <div className="space-y-2">
          <InkFields
            print={piece.print}
            onChange={(print) => onChange({ print })}
            ctx={ctx}
            max={4}
          />
          <QuoteHint>
            Printing set-up, ink and the print add-on come from the Boxes rates. Plates are billed
            once, not in the unit price.
          </QuoteHint>
        </div>
      )}
    </>
  );
}

/**
 * The laminator: crew, rates, set-up, speed, glue and spoilage, with a live line of what they
 * come to (`children` adds to it).
 */
export function LaminatorSection({
  lam,
  onChange,
  help,
  column,
  each,
  children,
}: {
  readonly lam: LaminationLam;
  readonly onChange: (lam: LaminationLam) => void;
  readonly help: ReactNode;
  /** The first quantity's column, for how many of `each` are made. */
  readonly column: CalcColumn | undefined;
  readonly each: "piece" | "layer";
  readonly children: ReactNode;
}) {
  const f = fieldsOf(lam, (patch) => onChange({ ...lam, ...patch }));
  const made = column?.values.made;
  return (
    <QuoteSection title="Laminating" hint="gluing happens here" help={help}>
      <FieldGrid cols={4}>
        <NumberInput label="Crew (people)" {...f.num("crew")} />
        <NumberInput label="Rate each" prefix="$" suffix="/hr" {...f.num("ratePerPerson")} />
        <NumberInput label="Set-up" suffix="min" {...f.num("setupMin")} />
        <NumberInput label="Speed (pcs/hr)" {...f.num("speed")} />
        <NumberInput label="Glue" prefix="$" suffix="/MSF" {...f.num("adhesivePerMSF")} />
        <NumberInput label="Spoilage" suffix="%" {...f.num("spoilPct")} />
      </FieldGrid>
      <LiveLine>
        Crew <b>${(lam.crew * lam.ratePerPerson).toFixed(2)}</b>/hr
        {children}
        {column && typeof made === "number" && (
          <>
            {" "}
            · {column.qty.toLocaleString("en-CA")} laminated = <b>{made.toLocaleString("en-CA")}</b>{" "}
            of each {each} made
          </>
        )}
      </LiveLine>
    </QuoteSection>
  );
}

const CUTTERS = (
  Object.keys(LAMINATION_DIE_CUTTERS) as ReadonlyArray<LaminationDieCut["machine"]>
).map((value) => ({ value, label: LAMINATION_DIE_CUTTERS[value] }));

/**
 * What can be done after the laminator: die cutting and gluing the joint (docs/quoting.md, "Die
 * cutting a laminated quote" and "Gluing a laminated quote").
 */
export function AfterLaminating<I extends LaminationDieCutInputs>({
  inputs,
  onChange,
  piece,
  noSheet,
  ctx,
  readOnly,
}: {
  readonly inputs: I;
  readonly onChange: (next: I) => void;
  /** One laminated piece, inches, when the die can be laid out on a sheet; else null. */
  readonly piece: Size | null;
  /** Why it can't be, for the hint under the number out. */
  readonly noSheet: string;
  readonly ctx: QuotingContext;
  readonly readOnly: boolean;
}) {
  const {
    dieCut: value,
    dieProcesses,
    gluing,
  } = inputs as I & DieProcessInputs & LaminationGluingInputs;
  const put = (key: "dieCut" | "dieProcesses" | "gluing", next: unknown) =>
    onChange(withOptional(inputs, key, next));
  const R = boxesRatesOf(ctx);
  const f = value && fieldsOf(value, (patch) => put("dieCut", { ...value, ...patch }));
  const sheet = piece ? value?.sheet : undefined;
  return (
    <>
      <QuoteSection
        title="Die cutting"
        hint="after it is laminated"
        help={
          <p>
            The laminated piece goes through a die cutter at the machine's double-wall speed from
            the Boxes rates, as many to a stroke as the die has out. The boards are bought, printed
            and laminated at the sheet size: the finished size (the die, every piece it cuts out)
            and the trim, which starts at {inchesText(R.dcTrim)}" (both sides together). A new die
            is billed as its own line; a die number with no cost is one they already have, at no
            charge.
          </p>
        }
      >
        <CheckChip
          checked={value !== undefined}
          onChange={(on) => put("dieCut", on ? newLaminationDieCut(R.dcTrim) : undefined)}
        >
          Die cut after laminating
        </CheckChip>
        {f && (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <QField label="Die cutter">
                <Segmented label="Die cutter" options={CUTTERS} {...f.of("machine")} />
              </QField>
              {strippedByHand(f.value.machine) && (
                <QField label="Hand stripping, 0 none to 4 hardest">
                  <LevelPicker
                    label="Stripping difficulty"
                    levels={["0", "1", "2", "3", "4"]}
                    {...f.of("stripDiff")}
                  />
                </QField>
              )}
              {!sheet && (
                <NumberInput
                  label="Number out on the die"
                  className="w-40"
                  min={1}
                  value={f.value.numberOut ?? 1}
                  onChange={(v) => {
                    const out = laminationNumberOut({ numberOut: v ?? 1 });
                    put("dieCut", withOptional(f.value, "numberOut", out > 1 ? out : undefined));
                  }}
                />
              )}
            </div>
            {sheet && piece && (
              <DieSheetFields
                value={sheet}
                onChange={(next) => f.set({ sheet: next })}
                piece={piece}
                pieceNote="the blank above"
                gutter={R.dcGutter}
                readOnly={readOnly}
              />
            )}
            {!piece && <QuoteHint>{noSheet}</QuoteHint>}
            {!sheet && piece && !readOnly && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">
                  Quoted with each piece laminated on its own board, with no sheet or trim.
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    f.set({
                      sheet: withNumberOut(
                        newDieSheet(R.dcTrim),
                        laminationNumberOut(f.value),
                        piece,
                      ),
                    })
                  }
                >
                  Set the sheet size and trim
                </Button>
              </div>
            )}
            <FieldGrid cols={3}>
              <DieFields die={f.value.die} onChange={(die) => f.set({ die })} />
            </FieldGrid>
            <DieProcessesFields
              value={dieProcesses}
              cutters={DIE_CUTTERS}
              onChange={(next) => put("dieProcesses", next)}
            />
          </>
        )}
      </QuoteSection>
      <QuoteSection
        title="Gluing the joint"
        hint="after it is laminated"
        help={
          <p>
            Set-up and running on the gluer from the Boxes rates, times the difficulty. A box joined
            from two sheets has two joints to glue.
          </p>
        }
      >
        <div className="flex flex-wrap items-end gap-3">
          <CheckChip
            checked={gluing !== undefined}
            onChange={(on) => put("gluing", on ? { difficulty: 1 } : undefined)}
          >
            Glue the joint
          </CheckChip>
          {gluing && (
            <QField label="Gluing difficulty">
              <GluingDifficulty
                value={gluing.difficulty}
                onChange={(difficulty) => put("gluing", { difficulty })}
              />
            </QField>
          )}
        </div>
      </QuoteSection>
    </>
  );
}
