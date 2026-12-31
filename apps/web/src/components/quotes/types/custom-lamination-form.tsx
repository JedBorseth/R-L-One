import {
  CUSTOM_LAMINATION_MACHINES,
  CUSTOM_LAMINATION_MAX_LAYERS,
  CUSTOM_LAMINATION_MIN_LAYERS,
  type CustomLaminationInputs,
  type CustomLaminationLayer,
  type CustomLaminationMachine,
  customLaminationLayerLabel,
  customLaminationSheetType,
  type DieProcessInputs,
  type LaminationGluingInputs,
  laminationDieLayout,
  newCustomLaminationLayer,
  type OrderSheet,
} from "@rl-one/domain/quoting";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BoardPicker } from "../board-picker.tsx";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  InchInput,
  LineItem,
  NumberInput,
  QField,
  QuoteForm,
  QuoteHint,
  QuoteSection,
  Segmented,
} from "../fields.tsx";
import { BoardAndPrice } from "./board-and-price.tsx";
import { InkFields } from "./boxes/print-fields.tsx";
import { LiveLine } from "./boxes/shared.tsx";
import { withFlag, withOptional } from "./flags.ts";
import type { QuoteFormProps } from "./form-types.ts";
import { LaminationDieCutSection } from "./lamination-die-cut-section.tsx";
import { LaminatorSection } from "./lamination-form.tsx";
import { LaminationGluingSection } from "./lamination-gluing-section.tsx";
import { PieceStockSheetField } from "./piece-stock-sheet.tsx";

/**
 * Custom laminated quote form (engine: @rl-one/domain quoting/types/custom-lamination.ts): the
 * blank every layer is cut to, the layers (board, machine, and printing on the outside one),
 * and the laminator. The editor draws the quantities and prices, with `LaminationPricing`
 * under them.
 */

type Props = QuoteFormProps<CustomLaminationInputs>;

const sqftText = (v: number) => v.toLocaleString("en-CA", { maximumFractionDigits: 3 });
/** The most colours offered on the outside layer. */
const MAX_COLOURS = 4;

const MACHINES = (first: boolean) =>
  (Object.keys(CUSTOM_LAMINATION_MACHINES) as Array<CustomLaminationMachine>)
    .filter((m) => first || m !== "jumboprint")
    .map((value) => ({ value, label: CUSTOM_LAMINATION_MACHINES[value] }));

function LayerRow({
  i,
  count,
  layer,
  blank,
  noun,
  onChange,
  onRemove,
  onMove,
  ctx,
  msf,
  sheet,
  readOnly,
}: {
  readonly i: number;
  readonly count: number;
  readonly layer: CustomLaminationLayer;
  /** What the layer is bought as: the blank, or the sheet a die cuts the pieces out of. */
  readonly blank: { readonly w: number; readonly l: number };
  readonly noun: "blank" | "sheet";
  readonly onChange: (layer: CustomLaminationLayer) => void;
  readonly onRemove: () => void;
  readonly onMove: (to: number) => void;
  readonly ctx: Props["ctx"];
  readonly msf: unknown;
  /** The layer's sheet at the first quantity. */
  readonly sheet: OrderSheet | undefined;
  readonly readOnly: boolean;
}) {
  const label = customLaminationLayerLabel(i);
  const set = (patch: Partial<CustomLaminationLayer>) => onChange({ ...layer, ...patch });
  return (
    <LineItem
      title={label}
      hint={i === 0 ? "outside" : i === count - 1 ? "inside" : undefined}
      onUp={i > 0 ? () => onMove(i - 1) : undefined}
      onDown={i < count - 1 ? () => onMove(i + 1) : undefined}
      onRemove={count > CUSTOM_LAMINATION_MIN_LAYERS ? onRemove : undefined}
      disabled={readOnly}
    >
      <QField label="Machine">
        <Segmented
          label={`${label} machine`}
          value={layer.machine}
          options={MACHINES(i === 0)}
          onChange={(machine) => set({ machine })}
        />
      </QField>
      <ChipRow>
        <CheckChip
          checked={layer.twoSheets === true}
          title="For a blank too big for one sheet: two sheets make one layer, and are laminated and glued together"
          onChange={(on) => onChange(withFlag(layer, "twoSheets", on))}
        >
          Joined from two sheets
        </CheckChip>
        <CheckChip
          checked={layer.boardSupplied === true}
          title="Its board is not in the price"
          onChange={(on) => onChange(withFlag(layer, "boardSupplied", on))}
        >
          Customer supplies the board
        </CheckChip>
      </ChipRow>
      <BoardAndPrice
        price={
          !layer.board.custom && (
            <NumberInput
              label="Your $/MSF"
              prefix="$"
              allowBlank
              min={0}
              value={layer.msfOverride}
              placeholder="book"
              onChange={(v) => set({ msfOverride: v && v > 0 ? v : null })}
            />
          )
        }
      >
        <BoardPicker
          label={`${label} board`}
          value={layer.board}
          onChange={(board) => set({ board })}
          ctx={ctx}
          msf={typeof msf === "number" ? msf : undefined}
          sheet={sheet}
          supplied={layer.boardSupplied === true}
          compact
          readOnly={readOnly}
        />
      </BoardAndPrice>
      <PieceStockSheetField
        what={label}
        board={layer.board}
        blank={blank}
        noun={noun}
        value={layer.stockSheet}
        onChange={(stockSheet) => set({ stockSheet })}
        readOnly={readOnly}
      />
      {i === 0 && layer.machine === "jumboprint" && (
        <div className="space-y-2">
          <InkFields
            print={layer.print}
            onChange={(print) => set({ print })}
            ctx={ctx}
            max={MAX_COLOURS}
          />
          <QuoteHint>
            Printing set-up, ink and the print add-on come from the Boxes rates. Plates are billed
            once, not in the unit price.
          </QuoteHint>
        </div>
      )}
    </LineItem>
  );
}

export function CustomLaminationForm({ inputs, onChange, result, readOnly, ctx }: Props) {
  const set = (patch: Partial<CustomLaminationInputs>) => onChange({ ...inputs, ...patch });
  const { dieProcesses, gluing } = inputs as CustomLaminationInputs &
    DieProcessInputs &
    LaminationGluingInputs;
  const layers = inputs.layers;
  const setLayers = (next: ReadonlyArray<CustomLaminationLayer>) =>
    // Only the outside layer is printed: a printed layer moved inside runs on the Jumbo.
    set({
      layers: next.map((l, i) =>
        i > 0 && l.machine === "jumboprint" ? { ...l, machine: "jumbo" } : l,
      ),
    });
  const move = (from: number, to: number) => {
    const next = [...layers];
    const [l] = next.splice(from, 1);
    if (l) next.splice(to, 0, l);
    setLayers(next);
  };
  const first = result.columns[0] ?? null;
  const made = first?.values.made;
  // Die cut out of a sheet: every layer is bought and laminated at that size.
  const die = laminationDieLayout(customLaminationSheetType, inputs, inputs.dieCut?.sheet, ctx);
  const sqft = die ? (die.sheetW * die.sheetL) / 144 : (inputs.blankW * inputs.blankL) / 144;
  const joins = Math.max(0, layers.length - 1);
  return (
    <QuoteForm readOnly={readOnly}>
      <QuoteSection
        title="Blank"
        hint={die ? "one finished piece; the die cuts it out" : "every layer is cut to it"}
        help={
          <p>
            One finished laminated piece. Every layer is bought or cut to this blank, so they line
            up when laminated. Die cut after laminating, the layers are bought at the sheet size
            under Die cutting instead.
          </p>
        }
      >
        <FieldGrid cols={3}>
          <InchInput
            label="Blank width"
            value={inputs.blankW}
            onChange={(blankW) => set({ blankW })}
            hint="Across the flutes"
          />
          <InchInput
            label="Blank length"
            value={inputs.blankL}
            onChange={(blankL) => set({ blankL })}
          />
        </FieldGrid>
        <LiveLine>
          <b>{sqftText(sqft)}</b> sq ft a layer · <b>{layers.length}</b> layers
        </LiveLine>
      </QuoteSection>

      <QuoteSection
        title="Layers"
        hint="layer 1 is the outside"
        help={
          <p>
            Each layer has its own board. A layer bought to size needs no machine; pick one when it
            is cut or printed first. Only the outside layer can be printed. Your $/MSF prices the
            board yourself; blank takes the price book's.
          </p>
        }
      >
        <div className="space-y-2">
          {layers.map((layer, i) => (
            <LayerRow
              key={i}
              i={i}
              count={layers.length}
              layer={layer}
              blank={
                die ? { w: die.sheetW, l: die.sheetL } : { w: inputs.blankW, l: inputs.blankL }
              }
              noun={die ? "sheet" : "blank"}
              onChange={(next) => setLayers(layers.map((l, j) => (j === i ? next : l)))}
              onRemove={() => setLayers(layers.filter((_, j) => j !== i))}
              onMove={(to) => move(i, to)}
              ctx={ctx}
              msf={first?.values[`layer${i}Msf`]}
              sheet={first?.orderSheets.find((s) => s.key.startsWith(`layer${i}-`))}
              readOnly={readOnly}
            />
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={readOnly || layers.length >= CUSTOM_LAMINATION_MAX_LAYERS}
            onClick={() => setLayers([...layers, newCustomLaminationLayer()])}
          >
            <PlusIcon aria-hidden /> Add a layer
          </Button>
        </div>
      </QuoteSection>

      <LaminatorSection
        lam={inputs.lam}
        onChange={(lam) => set({ lam })}
        help={
          <p>
            Every join between two layers is a laminator pass with its own glue line. Price = (every
            layer + each pass's set-up and running + glue) ÷ (1 − margin), plus the print add-on.
          </p>
        }
      >
        {" "}
        · <b>{joins}</b> {joins === 1 ? "pass" : "passes"}, glue on <b>{sqftText(sqft)}</b> sq ft
        each
        {first && typeof made === "number" && (
          <>
            {" "}
            · {first.qty.toLocaleString("en-CA")} laminated = <b>{made.toLocaleString("en-CA")}</b>{" "}
            of each layer made
          </>
        )}
      </LaminatorSection>
      <LaminationDieCutSection
        value={inputs.dieCut}
        onChange={(dieCut) => {
          const { dieCut: _, ...rest } = inputs;
          onChange(dieCut ? { ...rest, dieCut } : rest);
        }}
        piece={customLaminationSheetType.piece(inputs)}
        noSheet="Its sheet size and trim are worked out when it has a blank size and no layer is joined from two sheets. Until then the number out only sets how many strokes the job takes."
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
