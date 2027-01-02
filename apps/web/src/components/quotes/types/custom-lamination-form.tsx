import {
  CUSTOM_LAMINATION_MACHINES,
  CUSTOM_LAMINATION_MAX_LAYERS,
  CUSTOM_LAMINATION_MIN_LAYERS,
  type CustomLaminationInputs,
  type CustomLaminationMachine,
  customLaminationLayerLabel,
  customLaminationSheetType,
  laminationDieLayout,
  newCustomLaminationLayer,
} from "@rl-one/domain/quoting";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  ChipRow,
  FieldGrid,
  InchInput,
  LineItem,
  QField,
  QuoteForm,
  QuoteSection,
  Segmented,
} from "../fields.tsx";
import { fieldsOf, rowsOf } from "./fields-of.ts";
import type { QuoteFormProps } from "./form-types.ts";
import {
  AfterLaminating,
  LaminatorSection,
  PieceBoard,
  PieceTicks,
  sqftText,
} from "./lamination-parts.tsx";
import { LiveLine } from "./parts.tsx";

const MACHINES = (Object.keys(CUSTOM_LAMINATION_MACHINES) as Array<CustomLaminationMachine>).map(
  (value) => ({ value, label: CUSTOM_LAMINATION_MACHINES[value] }),
);

/**
 * Custom laminated quote form (engine: @rl-one/domain quoting/types/custom-lamination.ts): the
 * blank every layer is cut to, the layers (board, machine, and printing on the outside one),
 * and the laminator.
 */
export function CustomLaminationForm({
  inputs,
  onChange,
  result,
  readOnly,
  ctx,
}: QuoteFormProps<CustomLaminationInputs>) {
  const f = fieldsOf(inputs, (patch) => onChange({ ...inputs, ...patch }));
  const { layers } = inputs;
  const rows = rowsOf(layers, (next) =>
    // Only the outside layer is printed: a printed layer moved inside runs on the Jumbo.
    f.set({
      layers: next.map((l, i) =>
        i > 0 && l.machine === "jumboprint" ? { ...l, machine: "jumbo" } : l,
      ),
    }),
  );
  const first = result.columns[0];
  // Die cut out of a sheet: every layer is bought and laminated at that size.
  const die = laminationDieLayout(customLaminationSheetType, inputs, inputs.dieCut?.sheet, ctx);
  const blank = { w: inputs.blankW, l: inputs.blankL };
  const sqft = die ? (die.sheetW * die.sheetL) / 144 : (blank.w * blank.l) / 144;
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
          <InchInput label="Blank width" hint="Across the flutes" {...f.of("blankW")} />
          <InchInput label="Blank length" {...f.of("blankL")} />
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
          {layers.map((layer, i) => {
            const label = customLaminationLayerLabel(i);
            const outside = i === 0;
            return (
              <LineItem
                key={i}
                title={label}
                hint={outside ? "outside" : i === layers.length - 1 ? "inside" : undefined}
                {...rows.moves(i)}
                onRemove={
                  layers.length > CUSTOM_LAMINATION_MIN_LAYERS ? rows.onRemove(i) : undefined
                }
                disabled={readOnly}
              >
                <QField label="Machine">
                  <Segmented
                    label={`${label} machine`}
                    options={MACHINES.filter((m) => outside || m.value !== "jumboprint")}
                    {...rows.fields(i).of("machine")}
                  />
                </QField>
                <ChipRow>
                  <PieceTicks
                    piece={layer}
                    onChange={(next) => rows.replace(i, next)}
                    of="blank"
                    one="layer"
                  />
                </ChipRow>
                <PieceBoard
                  name={label}
                  at={`layer${i}`}
                  column={first}
                  piece={layer}
                  onChange={(patch) => rows.change(i, patch)}
                  blank={blank}
                  die={die}
                  printed={outside && layer.machine === "jumboprint"}
                  ctx={ctx}
                  readOnly={readOnly}
                />
              </LineItem>
            );
          })}
          <Button
            size="sm"
            variant="outline"
            disabled={readOnly || layers.length >= CUSTOM_LAMINATION_MAX_LAYERS}
            onClick={() => rows.add(newCustomLaminationLayer())}
          >
            <PlusIcon aria-hidden /> Add a layer
          </Button>
        </div>
      </QuoteSection>

      <LaminatorSection
        lam={inputs.lam}
        onChange={(lam) => f.set({ lam })}
        help={
          <p>
            Every join between two layers is a laminator pass with its own glue line. Price = (every
            layer + each pass's set-up and running + glue) ÷ (1 − margin), plus the print add-on.
          </p>
        }
        column={first}
        each="layer"
      >
        {" "}
        · <b>{joins}</b> {joins === 1 ? "pass" : "passes"}, glue on <b>{sqftText(sqft)}</b> sq ft
        each
      </LaminatorSection>
      <AfterLaminating
        inputs={inputs}
        onChange={onChange}
        piece={customLaminationSheetType.piece(inputs)}
        noSheet="Its sheet size and trim are worked out when it has a blank size and no layer is joined from two sheets. Until then the number out only sets how many strokes the job takes."
        ctx={ctx}
        readOnly={readOnly}
      />
    </QuoteForm>
  );
}
