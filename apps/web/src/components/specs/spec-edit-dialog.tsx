import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  changedDesign,
  type DieCutType,
  dieCutTypeLabel,
  dieFromPressSheet,
  firstSheetOver,
  isPieceUnit,
  listChanges,
  priceUnitOf,
  type SheetDims,
  type SpecDesignPatch,
  type SpecDetail,
  type StyleComponent,
  specChanges,
  startingTrimSides,
  type TrimSides,
  trimFor,
  trimSidesLabel,
  trimSidesOf,
  unitChoice,
  unitsOnce,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { QUOTE_ENGINES, type SpecBlankCalc, specBlankOf } from "@rl-one/domain/quoting";
import { useStore } from "@tanstack/react-form";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useListed } from "@/components/customers/code-choices";
import { boxesFor, choicesOf } from "@/components/customers/record-form";
import { submits } from "@/components/dialog-parts";
import { NONE } from "@/components/estimating/dialog-parts";
import { useAppForm } from "@/components/form";
import { useQuotingContextFor, useQuotingSetup } from "@/components/quotes/use-quoting";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  FormColumn,
  type FormHelp,
  FormSection,
  PAIRS,
  THIRDS,
  WIDE_FORM,
  WideFormBody,
  WideFormContent,
  WideFormFooter,
  WideFormHeader,
} from "@/components/wide-form";
import { useAccess } from "@/lib/access";
import { CUSTOMER_REF_HINT, CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import { useLoaded } from "@/lib/use-loaded";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import { contactsAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { styleAtom, stylesAtom, supplierMaterialsAtom } from "@/rpc/estimating";
import { productionKey } from "@/rpc/production";
import {
  classificationsAtom,
  palletTypesAtom,
  raiseSpecVersionMutation,
  specsKey,
  updateSpecVersionMutation,
} from "@/rpc/specs";
import { unitCodesAtom } from "@/rpc/stock";
import { toolingListAtom } from "@/rpc/tooling";
import {
  combinationPatch,
  SpecBoardCombination,
  type SpecCombinationValue,
} from "./spec-board-combination";
import { type BoardSource, boardPatch, type SpecBoard, SpecBoardPicker } from "./spec-board-picker";
import { closureLabel, handHolesLabel, jointLabel, printLabel, shroudLabel } from "./spec-detail";
import {
  formatSixteenths,
  halfSize,
  InchesField,
  parseSixteenths,
  sixteenthsText,
} from "./spec-format";
import { InPlaceNotice } from "./spec-in-place";
import { OrderSheetPanel, useSheetSizeSetup } from "./spec-order-sheet";
import { ProductionSheetPlanner } from "./spec-production-sheet";
import { isSpecEditable } from "./spec-readiness";
import {
  BlankDrawing,
  CalcState,
  manualSheetSizeNote,
  parseScoreRows,
  partsOf,
  ReverseScorePicker,
  reverseLinesWithin,
  ScoreListEditor,
  ScoresOffBlank,
  SheetSizeLock,
  scoreRows,
  scoreRowsError,
  scoresTotal,
} from "./spec-scores-editor";

const wholeNumber = (min: number, message: string) =>
  Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isInt({ message: "Use a whole number" }),
      Schema.isGreaterThanOrEqualTo(min, { message }),
    ),
  );

/** What a field holds says how the item keeps it (`shown`, `kept`). */
const AtLeastOne = wholeNumber(1, "At least 1");
const NotNegative = wholeNumber(0, "Can't be negative");
const Line = Schema.String.annotate({ description: "Kept without the spaces round it" });
const CodePick = Schema.String.annotate({ description: "A code, or none" });
const IdPick = Schema.String.annotate({ description: "A record's id, or none" });
/** Parts typed as inches, one row each (`ScoreListEditor`). */
const ScoresField = Schema.Array(Schema.String).check(
  Schema.makeFilter((rows: ReadonlyArray<string>) => scoreRowsError(rows)),
);

/**
 * What the form holds, each field by its name in `SpecDesignPatch` (sizes and scores without the
 * "16ths"). Its checks are made before a save; the server checks again.
 */
const SpecDesignForm = Schema.Struct({
  description: Line,
  customerRef: Line,
  altRef: Line,
  deliveryAddressId: IdPick,
  contactId: IdPick,
  classificationCode: CodePick,
  priceUnitCode: Schema.String,
  styleId: IdPick,
  length: InchesField,
  width: InchesField,
  depth: InchesField,
  joint: Schema.String,
  closure: Schema.String,
  glueFlap: InchesField,
  blankWidth: InchesField,
  blankLength: InchesField,
  numberOutDeckle: AtLeastOne,
  numberOutChop: AtLeastOne,
  trimDeckle: InchesField,
  trimChop: InchesField,
  dieWidth: InchesField,
  dieLength: InchesField,
  sheetDeckle: InchesField,
  sheetChop: InchesField,
  sheetCustom: Schema.Boolean,
  orderAcross: AtLeastOne,
  orderAlong: AtLeastOne,
  orderTrimWidth: InchesField,
  orderTrimLength: InchesField,
  blankManual: Schema.NullOr(Schema.Boolean),
  scoresManual: Schema.NullOr(Schema.Boolean),
  sheetManual: Schema.NullOr(Schema.Boolean),
  millScores: ScoresField,
  crossScores: ScoresField,
  crossReverseScores: Schema.Array(Schema.Number),
  blank2Width: InchesField,
  blank2Length: InchesField,
  numberOutDeckle2: AtLeastOne,
  numberOutChop2: AtLeastOne,
  component2MillScores: ScoresField,
  component2CrossScores: ScoresField,
  component3MillScores: ScoresField,
  component3CrossScores: ScoresField,
  boardSource: Schema.String,
  supplierMaterialId: Schema.NullOr(Schema.Number),
  stockBoardPartId: Schema.NullOr(Schema.Number),
  printed: Schema.Boolean,
  printMethod: CodePick,
  printRef: Line,
  colours: Schema.String.check(
    Schema.makeFilter((v: string) => (coloursOf(v).length > 6 ? "At most 6 colours" : undefined)),
  ),
  dieCutType: Schema.String,
  dieRef: Line,
  handHoles: Schema.String,
  palletTypeCode: CodePick,
  palletQty: NotNegative,
  palletQtyFixed: Schema.Boolean,
  bundled: Schema.Boolean,
  bundleQty: NotNegative,
  labelsPerPallet: NotNegative,
  straps: NotNegative,
  maxPalletHeight: InchesField,
  overhang: Schema.Boolean,
  shrinkWrap: Schema.Boolean,
  shroud: Schema.String,
  boughtIn: Schema.Boolean,
  boughtInType: Schema.String,
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  internalNotes: Schema.String,
  externalNotes: Schema.String,
});

type SpecDesignValue = typeof SpecDesignForm.Type;
type Stored = Readonly<Record<string, unknown>>;

const sixteenths = (text: string) => parseSixteenths(text) ?? 0;
const sizeOf = (width: string, length: string): SheetDims => ({
  width16ths: sixteenths(width),
  length16ths: sixteenths(length),
});

const coloursOf = (text: string) =>
  text
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

/** The form's fields: what each is called on the item, and the component it is for. */
const FIELDS = Object.entries(SpecDesignForm.fields).map(([name, field]) => ({
  name,
  field,
  stored: field === InchesField || field === ScoresField ? `${name}16ths` : name,
  component: Number(/[23]/.exec(name)?.[0] ?? 1),
}));
type Kind = (typeof FIELDS)[number]["field"];

/** What the item holds, as its field shows it. */
const shown = (field: Kind, value: unknown) => {
  if (field === InchesField) return sixteenthsText(value as number);
  if (field === ScoresField) return scoreRows(value as ReadonlyArray<number>);
  if (field === CodePick || field === IdPick) return value === null ? NONE : String(value);
  return value;
};

/** What the field holds, as the item keeps it; undefined clears it. */
const kept = (field: Kind, value: unknown) => {
  if (field === InchesField) return sixteenths((value ?? "") as string);
  if (field === ScoresField) return partsOf((value ?? []) as ReadonlyArray<string>);
  if (field === AtLeastOne) return value ?? 1;
  if (field === NotNegative) return value ?? 0;
  if (field === Line) return (value as string).trim();
  if (field === CodePick) return value === NONE ? null : value;
  if (field === IdPick) return value === NONE ? null : Number(value);
  return value;
};

const boardOf = (value: SpecDesignValue): SpecBoard => ({
  source: value.boardSource as BoardSource,
  supplierMaterialId: value.supplierMaterialId,
  stockBoardPartId: value.stockBoardPartId,
});

/**
 * What the form's values save. `count` is how many components the chosen style has: the second
 * and third components' fields count only when it has them, and are left as they are until the
 * style has loaded (null). A partition's short pieces are its component 2 whatever its style
 * (Trello card 121): they come from the quote and stay as they are.
 */
const designOf = (
  spec: SpecDetail,
  value: SpecDesignValue,
  combination: SpecCombinationValue,
  count: number | null,
) => {
  const fields = FIELDS.filter(
    ({ name, component }) =>
      name !== "boardSource" &&
      (component === 1 || (count !== null && spec.partitionPieces === null)),
  );
  return {
    ...Object.fromEntries(
      fields.map(({ name, field, stored, component }) => [
        stored,
        kept(
          field,
          component > Math.max(1, count ?? 1) ? undefined : value[name as keyof SpecDesignValue],
        ),
      ]),
    ),
    sheetCustom: sixteenths(value.sheetDeckle) > 0 && value.sheetCustom,
    // An item cut from stock board runs on the stock sheet: it has no order sheet of its own.
    ...(value.boardSource === "stock"
      ? { orderAcross: 1, orderAlong: 1, orderTrimWidth16ths: 0, orderTrimLength16ths: 0 }
      : {
          orderAcross: Math.max(1, value.orderAcross ?? 1),
          orderAlong: Math.max(1, value.orderAlong ?? 1),
        }),
    crossReverseScores: reverseLinesWithin(value.crossReverseScores, value.crossScores),
    ...boardPatch(boardOf(value)),
    ...combinationPatch(combination),
    colours: coloursOf(value.colours),
    dieCut: value.dieCutType !== NOT_DIE_CUT,
    dieCutType: value.dieCutType === NOT_DIE_CUT ? null : value.dieCutType,
    boughtInType: value.boughtIn ? value.boughtInType : null,
  } as SpecDesignPatch;
};

/** The design as the item has it, in the same shape, to see what the form changes. */
const designBefore = (
  spec: SpecDetail,
  opened: SpecDesignValue,
  value: SpecDesignValue,
  count: number | null,
): SpecDesignPatch => ({
  ...designOf(spec, opened, combinationOf(spec), count),
  // A new style may have fewer components: what the old one's held is cleared, and is a change.
  ...(value.styleId !== opened.styleId &&
    Object.fromEntries(
      FIELDS.filter((f) => f.component > 1).map(({ stored }) => [
        stored,
        (spec as unknown as Stored)[stored],
      ]),
    )),
});

/** An item's design as the form holds it. */
const valuesOf = (spec: SpecDetail) =>
  ({
    ...Object.fromEntries(
      FIELDS.map(({ name, field, stored }) => [
        name,
        shown(field, (spec as unknown as Stored)[stored]),
      ]),
    ),
    ...(spec.dieCut && {
      trimDeckle: trimText(spec.trimDeckle16ths),
      trimChop: trimText(spec.trimChop16ths),
    }),
    boardSource: savedBoard(spec).source,
    colours: spec.colours.join(", "),
    // A die-cut item saved before Trello card 101 counts as a full die cut.
    dieCutType: spec.dieCut ? (spec.dieCutType ?? "full") : NOT_DIE_CUT,
    boughtInType: spec.boughtInType ?? "receive_to_stock",
  }) as SpecDesignValue;

const savedBoard = (spec: SpecDetail): SpecBoard => ({
  source:
    spec.stockBoardPartId !== null ? "stock" : spec.supplierMaterialId !== null ? "mill" : "none",
  supplierMaterialId: spec.supplierMaterialId,
  stockBoardPartId: spec.stockBoardPartId,
});

const combinationOf = (spec: SpecDetail): SpecCombinationValue => ({
  own: spec.boardCombination !== null,
  combination: spec.boardCombination,
});

/** Scores divide the blank: they add up to it (docs/functional 2.7, "Scores"). */
const ADD_UP = [
  ["The mill scores add", "the blank width", "millScores", "blankWidth"],
  ["The cross scores add", "the blank length", "crossScores", "blankLength"],
  ["Component 2's mill scores add", "its blank width", "component2MillScores", "blank2Width"],
  ["Component 2's cross scores add", "its blank length", "component2CrossScores", "blank2Length"],
] as const;

/**
 * Why the form can't be saved. `checks` is whether any of some fields is one to check, `count` how
 * many components the style has (`designOf`).
 */
const problemWith = (
  spec: SpecDetail,
  value: SpecDesignValue,
  count: number | null,
  checks: (...fields: ReadonlyArray<keyof SpecDesignPatch>) => boolean,
): string | undefined => {
  if (value.boardSource === "mill" && value.supplierMaterialId === null) {
    return "Choose the board grade, or set Board from to No board yet.";
  }
  if (value.boardSource === "stock" && value.stockBoardPartId === null) {
    return "Choose the stock board, or set Board from to No board yet.";
  }
  const half = halfSize(value.length, value.width);
  if (checks("length16ths", "width16ths") && half !== undefined) return `${half}.`;
  const halfOf = (size: SheetDims) => (size.width16ths === 0) !== (size.length16ths === 0);
  if (
    checks("sheetDeckle16ths", "sheetChop16ths") &&
    halfOf(sizeOf(value.sheetDeckle, value.sheetChop))
  ) {
    return "Give the sheet size both a width and a length, or leave both blank.";
  }
  if (
    checks("dieWidth16ths", "dieLength16ths") &&
    halfOf(sizeOf(value.dieWidth, value.dieLength))
  ) {
    return "Give the finished size both a width and a length, or leave both blank.";
  }
  for (const [scoresAdd, way, scores, size] of ADD_UP.slice(0, (count ?? 0) >= 2 ? 4 : 2)) {
    const parts = partsOf(value[scores]);
    const blank = sixteenths(value[size]);
    // The second component's blank may be left out.
    if (size.startsWith("blank2") && blank === 0) continue;
    if (
      checks(`${scores}16ths`, `${size}16ths`) &&
      parts.length > 0 &&
      scoresTotal(parts) !== blank
    ) {
      return `${scoresAdd} up to ${sixteenthsText(scoresTotal(parts)) || 0}", not ${way} of ${sixteenthsText(blank) || 0}".`;
    }
  }
  return value.description.trim() === "" && spec.description.trim() !== ""
    ? "Describe the product."
    : undefined;
};

/** What `BlankSync` fills in by itself, so a change to it is not by itself unsaved typing. */
const WORKED_OUT: ReadonlySet<string> = new Set([
  "blankWidth",
  "blankLength",
  "blankManual",
  "millScores",
  "crossScores",
  "scoresManual",
  "sheetDeckle",
  "sheetChop",
  "sheetManual",
]);

/** The Die cut select's value for an item that is not die cut. */
const NOT_DIE_CUT = "none";

/** Trim as inches to type over, 0 shown as "0" (no trim on that side, chosen). */
const trimText = (value: number) => (value === 0 ? "0" : sixteenthsText(value));

/** Full and partial die cuts run on the die size plus trim; a box with features on its blank. */
const cutsFromDie = (type: string) => type === "full" || type === "partial";

/** Which sides of the press sheet carry trim (a die cut's): sets the width and length trim. */
function TrimSidesPicker({
  value,
  onChange,
}: {
  readonly value: TrimSides;
  readonly onChange: (sides: TrimSides) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <span className="text-sm font-medium" id="trim-sides-label">
        Trim on
      </span>
      <div role="radiogroup" aria-labelledby="trim-sides-label" className="flex flex-wrap gap-1.5">
        {(Object.keys(trimSidesLabel) as Array<TrimSides>).map((sides) => (
          <Button
            key={sides}
            size="sm"
            role="radio"
            aria-checked={value === sides}
            variant={value === sides ? "secondary" : "outline"}
            className="h-7"
            onClick={() => onChange(sides)}
          >
            {trimSidesLabel[sides]}
          </Button>
        ))}
      </div>
    </div>
  );
}

/**
 * "Edit" on an item: the design of a version, in one wide window: three columns, four on a big
 * screen, fewer on a tablet or phone. Any version of an item not archived, for staff who may
 * (`useCanEditDesign`); an ordered one asks why, and offers a new version instead. Price
 * breaks, route and charges have their own editors on their panels.
 */
export function SpecEditDialog({
  spec,
  open,
  onOpenChange,
}: {
  readonly spec: SpecDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <WideFormContent className="sm:max-w-[min(115rem,calc(100%-2rem))]">
        <WideFormHeader title={`Edit item ${itemNumber(spec.specNo, spec.versionNo)}`}>
          {spec.customerName} · the design, board and packing of this version
        </WideFormHeader>
        {open && <SpecDesignFields spec={spec} onDone={() => onOpenChange(false)} />}
      </WideFormContent>
    </Dialog>
  );
}

/** What each group's fields do, for the "?" by its title. */
const HELP = {
  product: [
    [CUSTOMER_REF_LABEL, CUSTOMER_REF_HINT],
    ["Selling price unit", "what the price breaks are per."],
    ["Deliver to", "where orders go unless the order says otherwise."],
  ],
  size: [["Style and flute", "the flute comes with the style."]],
  blank: [
    ["The drawing", "the blank to scale. Dashed lines are the scores: cross down, mill along."],
    ["Mill scores", "across the blank width, in order."],
    ["Cross scores", "along the blank length, glue flap first."],
  ],
  sheets: [
    ["Blank", "one flat piece."],
    [
      "Finished size",
      "the size of the die: every piece it cuts out, never the blank times the number up.",
    ],
    ["Sheet size", "the finished size plus trim: the sheet the machine runs (a press sheet)."],
    ["Order sheet", "what is bought, one or more of those sheets."],
    [
      "Production sheet",
      "the sheet size and its number up, as the job sheet, Board to order and board decisions use them.",
    ],
    [
      "Custom sheet size",
      "the sheet bought for the job is cut to fit, not a stock size. Leave its sizes blank to use the stock board's.",
    ],
  ],
  supply: [["Bought in", "bought from a supplier rather than made: no board or route of ours."]],
  packing: [
    ["Fixed pallet quantity", "the customer's quantity per pallet: the floor must not change it."],
  ],
} as const satisfies Record<string, FormHelp>;

/** "blankWidth" as the notice about a colleague's change writes it: "Blank width". */
const fieldName = (key: string) => {
  const words = key
    .replace(/Manual$/, "")
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** Fields whose value is what is typed, so it can be read out; the rest are picks and ids. */
const READS_AS_TYPED: ReadonlySet<string> = new Set([
  "description",
  "customerRef",
  "altRef",
  "length",
  "width",
  "depth",
  "glueFlap",
  "blankWidth",
  "blankLength",
  "numberOutDeckle",
  "numberOutChop",
  "dieWidth",
  "dieLength",
  "printRef",
  "colours",
  "dieRef",
  "palletQty",
  "bundleQty",
  "labelsPerPallet",
  "straps",
  "maxPalletHeight",
  "jobNotes",
  "specialRequirements",
  "internalNotes",
  "externalNotes",
]);

/** `options`, and the item's own when it is no longer one of them. */
const keeping = (
  options: ReadonlyArray<{ readonly value: string; readonly label: string }>,
  own: string | number | null,
  label = String(own),
) =>
  own === null || options.some((o) => o.value === String(own))
    ? options
    : [...options, { value: String(own), label }];

const codeChoices = (
  codes: ReadonlyArray<{ readonly code: string; readonly description: string }>,
) =>
  codes.map(({ code, description }) => ({
    value: code,
    label: description ? `${code} · ${description}` : code,
  }));

const { Text, Area, Select, Tick, Amount } = boxesFor<SpecDesignValue>();

/** What the named die fills in, and what puts it back. */
const DIE_FILLS = [
  "dieWidth",
  "dieLength",
  "numberOutDeckle",
  "numberOutChop",
  "sheetManual",
  "sheetDeckle",
  "sheetChop",
] as const;

const pick = <K extends keyof SpecDesignValue>(value: SpecDesignValue, names: ReadonlyArray<K>) =>
  Object.fromEntries(names.map((name) => [name, value[name]])) as Pick<SpecDesignValue, K>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function SpecDesignFields({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const navigate = useNavigate();
  const update = useSave(updateSpecVersionMutation, [specsKey, productionKey]);
  const raise = useSave(raiseSpecVersionMutation, [specsKey]);
  // Approved, live, superseded or ordered: only what was changed is saved, and nothing is
  // worked out again until what it is worked out from changes.
  const inPlace = !isSpecEditable(spec) || spec.inUse.ordered;
  const [reason, setReason] = useState("");
  const asNewVersion = useRef(false);
  const stylesResult = useAtomValue(stylesAtom({}));
  const styles = AsyncResult.getOrElse(stylesResult, () => []);
  // The quote's calculation (docs/quoting.md, "Costing a spec"): the blank and scores of the
  // style and sizes, once the rates and the styles have loaded.
  const setupResult = useQuotingSetup();
  const setup = AsyncResult.isSuccess(setupResult) ? setupResult.value : undefined;
  const ctx = useQuotingContextFor(setup);
  const calcOf = (v: BlankValues): SpecBlankCalc | null => {
    if (setup === undefined || !AsyncResult.isSuccess(stylesResult)) return null;
    const style = styles.find((st) => String(st.id) === v.styleId);
    if (!style) return { blank: null, scores: null };
    return specBlankOf(
      {
        blankLayout: style.blankLayout,
        dimsMode: style.dimsMode,
        fluteCode: style.fluteCode,
        lengthIn: sixteenths(v.length) / 16,
        widthIn: sixteenths(v.width) / 16,
        depthIn: sixteenths(v.depth) / 16,
        glueFlapIn: sixteenths(v.glueFlap) / 16,
      },
      QUOTE_ENGINES,
      ctx,
    );
  };
  const palletTypes = useListed(palletTypesAtom);
  const customerCode = spec.customerCode as CustomerCode;
  const addresses = useListed(deliveryAddressesAtom(customerCode));
  const contacts = useListed(contactsAtom(customerCode));
  const classifications = useListed(classificationsAtom);
  const units = useListed(unitCodesAtom);
  // The blank's width and length stay locked until Change sheet size (Trello card 52).
  const [sizeLocked, setSizeLocked] = useState(true);
  const [chosenCombination, setCombination] = useState<SpecCombinationValue | null>(null);
  const combination = chosenCombination ?? combinationOf(spec);
  /** Components of the chosen style, as `StyleComponentFields` last loaded them. */
  const componentCount = useRef<number | null>(null);

  const changesOf = (value: SpecDesignValue) => {
    const count = componentCount.current;
    const now = designOf(spec, value, combination, count);
    const before = designBefore(spec, form.options.defaultValues ?? value, value, count);
    return { now, before, changes: specChanges(before, now) };
  };

  const form = useAppForm({
    defaultValues: valuesOf(spec),
    validators: { onChange: Schema.toStandardSchemaV1(SpecDesignForm) },
    onSubmit: async ({ value }) => {
      const { now, before, changes } = changesOf(value);
      const design = inPlace ? changedDesign(before, now) : now;
      // An item brought over with, say, scores that don't add up can still have its packing
      // changed: in place, a figure is checked when it changes.
      const problem = problemWith(
        spec,
        value,
        componentCount.current,
        (...fields) => !inPlace || fields.some((field) => field in design),
      );
      raise.refuse(null);
      update.refuse(problem ?? null);
      if (problem !== undefined) return;
      if (inPlace && changes.all.length === 0) return onDone();
      const why = reason.trim();
      const asks = spec.inUse.ordered && changes.asks.length > 0;
      if (asks && why === "") {
        return update.refuse(`Give a reason for changing its ${listChanges(changes.asks)}.`);
      }
      const { specNo, versionNo } = spec;
      if (asNewVersion.current) {
        const raised = await raise.run({ specNo, versionReason: why, seen, design });
        if (!raised) return edit.refused();
        toast.success(`${itemNumber(raised.value.specNo, raised.value.versionNo)} raised`, {
          description: `Pending, with the new ${listChanges(changes.all)}. ${itemNumber(specNo, versionNo)} is unchanged.`,
        });
        onDone();
        void navigate({ to: "/specs/$specNo", params: { specNo }, search: {} });
        return;
      }
      const saved = await update.run({
        specNo,
        versionNo,
        seen,
        ...(asks ? { reason: why } : {}),
        ...design,
      });
      if (!saved) return edit.refused();
      // The packing of a job not started follows the item too, and its sheet prints it.
      const following = changes.sheet.length > 0 ? spec.inUse.jobsToStart : [];
      toast.success(
        `Item ${itemNumber(specNo, versionNo)} saved`,
        following.length === 0
          ? {}
          : {
              description: `Job${following.length === 1 ? "" : "s"} ${listChanges(following.map(String))}, not started, ${following.length === 1 ? "follows" : "follow"} it. Print the job sheet again if it was printed.`,
            },
      );
      onDone();
    },
  });
  /** Quietly: a size filled in must not work out again what it came with. */
  const put = (values: Partial<SpecDesignValue>) => {
    for (const [name, value] of Object.entries(values)) {
      form.setFieldValue(name as keyof SpecDesignValue, value as never, { dontRunListeners: true });
    }
  };

  // Someone else's design comes into the form field by field where nothing was typed, and the
  // server refuses to save over one that hasn't.
  const edit = useSharedEdit({
    record: spec,
    valuesOf: (item) => ({ ...valuesOf(item), combination: combinationOf(item) }),
    values: { ...useStore(form.store, (s) => s.values), combination },
    onValues: ({ combination: theirs, ...changed }) => {
      if (theirs !== undefined) setCombination(null);
      put(changed);
    },
    fields: (key) => ({
      name: key === "combination" ? "Board" : fieldName(key),
      ...(READS_AS_TYPED.has(key) ? { show: (value: unknown) => String(value ?? "") } : {}),
    }),
  });
  const seen = edit.opened.revisions.design;
  const changed = useStore(form.store, (s) =>
    Object.entries(s.values).some(
      ([name, value]) =>
        !WORKED_OUT.has(name) &&
        !same(value, form.options.defaultValues?.[name as keyof SpecDesignValue]),
    ),
  );
  useDirtyDialog(changed || chosenCombination !== null);

  // Sheet sizes (Trello card 101): the die register fills in a named die's size and number up;
  // the board's supplier is checked against Setup > Supplier sheet limits.
  const { canCall } = useAccess();
  const canRaise =
    canCall("raiseSpecVersion") &&
    spec.versionNo === spec.latestVersion &&
    (spec.status === "approved" || spec.status === "live");
  const dieTrim16ths = useSheetSizeSetup()?.dieTrim16ths ?? 16;
  const dies = useLoaded(queryIf(canCall("listTooling"), () => toolingListAtom({ kind: "die" })));
  const grades = useLoaded(
    queryIf(canCall("listSupplierMaterials"), () => supplierMaterialsAtom({})),
  );
  const held = () => form.state.values;
  const trimOf = (v: SpecDesignValue) => sizeOf(v.trimDeckle, v.trimChop);
  const setTrim = (sides: TrimSides, from: SheetDims) => {
    const { width16ths, length16ths } = trimFor(sides, from, dieTrim16ths);
    put({ trimDeckle: trimText(width16ths), trimChop: trimText(length16ths) });
  };
  /** A die-cut type sets the starting trim; the press sheet then follows the die or blank. */
  const applyDieCutType = (type: string) => {
    if (type === NOT_DIE_CUT) return;
    const sides = startingTrimSides(type as DieCutType);
    setTrim(sides, sides === "both" ? trimOf(held()) : { width16ths: 0, length16ths: 0 });
    put({ sheetManual: false });
  };
  const putDieSize = (die: SheetDims) =>
    put({
      dieWidth: sixteenthsText(die.width16ths),
      dieLength: sixteenthsText(die.length16ths),
    });
  /** A die-cut item's press sheet typed in: the die size is the press sheet less trim. */
  const pressSheetTyped = () => {
    const v = held();
    const die = cutsFromDie(v.dieCutType)
      ? dieFromPressSheet(sizeOf(v.sheetDeckle, v.sheetChop), trimOf(v))
      : null;
    if (die !== null) putDieSize(die);
    put({ sheetManual: die === null });
  };
  const dieFields = () => pick(held(), DIE_FILLS);
  /** What the form held before and after the last die named in it filled it in. */
  const dieFill = useRef<{
    readonly before: ReturnType<typeof dieFields>;
    readonly after: ReturnType<typeof dieFields>;
  } | null>(null);
  /** The die size when a number was typed before the die register had loaded. */
  const typedEarly = useRef<string | null>(null);
  const dieSize = () => `${held().dieWidth} x ${held().dieLength}`;
  /**
   * Fills in from the die number as it is typed. Typing X-12 passes X-1: what that die filled in
   * goes back once the number no longer names it, unless it was typed over since.
   */
  const fillFromDie = (number: string) => {
    typedEarly.current = dies === null ? dieSize() : null;
    if (dieFill.current !== null) {
      const { before, after } = dieFill.current;
      const now = dieFields();
      const untouched = (...names: ReadonlyArray<(typeof DIE_FILLS)[number]>) =>
        names.every((name) => now[name] === after[name]);
      if (untouched("dieWidth", "dieLength")) {
        put({ dieWidth: before.dieWidth, dieLength: before.dieLength });
      }
      if (untouched("numberOutDeckle", "numberOutChop")) {
        put({ numberOutDeckle: before.numberOutDeckle, numberOutChop: before.numberOutChop });
      }
      // A press sheet typed in was worked out again from the die.
      if (before.sheetManual !== after.sheetManual && untouched("sheetManual")) {
        const { sheetManual, sheetDeckle, sheetChop } = before;
        put({ sheetManual, sheetDeckle, sheetChop });
      }
    }
    const before = dieFields();
    takeDie(number);
    const after = dieFields();
    dieFill.current = same(before, after) ? null : { before, after };
  };
  // The register has loaded: fill in from a number typed before it, unless a size was typed since.
  useEffect(() => {
    if (dies === null || typedEarly.current === null) return;
    if (typedEarly.current === dieSize()) fillFromDie(held().dieRef);
    typedEarly.current = null;
  });
  /** A die number that names a die in the register takes its die size and number up. */
  const takeDie = (number: string) => {
    const key = number.trim().toUpperCase();
    if (key === "") return;
    const die = dies?.find((d) => d.number.toUpperCase() === key && d.condition !== "retired");
    if (!die) return;
    if (die.width16ths > 0 && die.length16ths > 0) {
      putDieSize(die);
      if (cutsFromDie(held().dieCutType)) put({ sheetManual: false });
    }
    if (die.numberUp > 0 && die.numberUp !== numberUpOf(held())) {
      put({ numberOutDeckle: die.numberUp, numberOutChop: 1 });
    }
  };

  const styleOptions = [
    { value: NONE, label: "No style" },
    ...styles
      .filter((s) => s.live || s.id === spec.styleId)
      .map((s) => ({
        value: String(s.id),
        label: `${s.styleNo} ${s.fluteCode}${s.description ? ` · ${s.description}` : ""}`,
      })),
  ];
  const addressOptions = [
    { value: NONE, label: "The customer's invoice address" },
    ...addresses.map((a) => ({ value: String(a.id), label: `${a.number} · ${a.name}` })),
  ];
  const contactOptions = [
    { value: NONE, label: "No contact" },
    ...contacts.map((c) => ({
      value: String(c.id),
      label: [c.forename, c.surname].filter(Boolean).join(" ") || c.email || `Contact ${c.id}`,
    })),
  ];
  const pieceUnits = unitsOnce(units, spec.priceUnitCode)
    .filter((u) => isPieceUnit(priceUnitOf(u)))
    .map((u) => ({ value: u.code as string, label: unitChoice(u) }));
  const quantity = spec.qtyBreaks[0]?.quantity ?? 1000;

  const typesOver = (flag: "blankManual" | "scoresManual") => ({
    onChange: () => put({ [flag]: true }),
  });
  /** A list of scores, with the blank they divide: the third component has none of its own. */
  const scoreList = (
    name: Extract<keyof SpecDesignValue, `${string}${"mill" | "cross" | "Mill" | "Cross"}Scores`>,
    label: string,
    blank: "blankWidth" | "blankLength" | "blank2Width" | "blank2Length" | null,
    id: string = name,
  ) => (
    <form.Field
      name={name}
      listeners={name.startsWith("component") ? {} : typesOver("scoresManual")}
    >
      {(f) => (
        <form.Subscribe selector={(st) => (blank === null ? "" : st.values[blank])}>
          {(size) => (
            <ScoreListEditor
              dense
              id={id}
              label={label}
              rows={f.state.value}
              onChange={f.handleChange}
              blank16ths={sixteenths(size)}
              blankLabel={
                blank?.endsWith("Width") ? "blank width" : blank ? "blank length" : "blank"
              }
              error={fieldError(f.state.meta.errors)}
            />
          )}
        </form.Subscribe>
      )}
    </form.Field>
  );

  const refusal = update.error ?? raise.error;
  return (
    <form noValidate onSubmit={submits(() => form.handleSubmit())} className={WIDE_FORM}>
      <form.AppForm>
        <WideFormBody className="min-[106rem]:grid-cols-4">
          <FormColumn>
            <FormSection title="Product" help={HELP.product}>
              <Text name="description" label="Description" />
              <div className={PAIRS}>
                <Text name="customerRef" label={CUSTOMER_REF_LABEL} placeholder="e.g. BOX32" />
                <Text name="altRef" label="Alt ref" />
              </div>
              <div className={PAIRS}>
                <Select
                  name="classificationCode"
                  label="Classification"
                  options={keeping(
                    [{ value: NONE, label: "None" }, ...codeChoices(classifications)],
                    spec.classificationCode,
                  )}
                />
                <Select
                  name="priceUnitCode"
                  label="Selling price unit"
                  options={keeping(pieceUnits, spec.priceUnitCode, unitChoice(spec.priceUnitCode))}
                />
              </div>
              <div className={PAIRS}>
                <Select
                  name="deliveryAddressId"
                  label="Deliver to"
                  options={keeping(
                    addressOptions,
                    spec.deliveryAddressId,
                    `Address ${spec.deliveryAddressId}`,
                  )}
                />
                <Select
                  name="contactId"
                  label="Contact"
                  options={keeping(contactOptions, spec.contactId, `Contact ${spec.contactId}`)}
                />
              </div>
            </FormSection>

            <FormSection title="Style and size" help={HELP.size}>
              <Select name="styleId" label="Style and flute" options={styleOptions} />
              <div className={THIRDS}>
                <Text name="length" label="Length (in)" placeholder="18.3125" />
                <Text name="width" label="Width (in)" placeholder="12.5" />
                <Text name="depth" label="Depth (in)" placeholder="10.5" />
              </div>
              <div className={THIRDS}>
                <Select name="joint" label="Joint" options={choicesOf(jointLabel)} />
                <Select name="closure" label="Closure" options={choicesOf(closureLabel)} />
                <Text name="glueFlap" label="Glue flap (in)" />
              </div>
            </FormSection>

            <FormSection title="Board">
              <form.Subscribe selector={(s) => s.values}>
                {(values) => (
                  <>
                    <SpecBoardPicker
                      value={boardOf(values)}
                      onChange={({ source, ...chosen }) => put({ boardSource: source, ...chosen })}
                    />
                    <SpecBoardCombination
                      board={boardOf(values)}
                      savedBoard={savedBoard(spec)}
                      savedGradeCombination={spec.gradeBoardCombination}
                      value={combination}
                      onChange={setCombination}
                    />
                  </>
                )}
              </form.Subscribe>
            </FormSection>
            <FormSection title="Supply" help={HELP.supply}>
              <Tick name="boughtIn" label="Bought in" />
              <form.Subscribe selector={(s) => s.values.boughtIn}>
                {(boughtIn) =>
                  boughtIn && (
                    <Select
                      name="boughtInType"
                      label="Delivered"
                      options={[
                        { value: "receive_to_stock", label: "To us, into stock" },
                        { value: "supplier_despatch", label: "By the supplier, to the customer" },
                      ]}
                    />
                  )
                }
              </form.Subscribe>
            </FormSection>
            <FormSection title="Print">
              <Tick name="printed" label="Printed" />
              <div className={PAIRS}>
                <Select
                  name="printMethod"
                  label="Print method"
                  options={[{ value: NONE, label: "Not set" }, ...choicesOf(printLabel)]}
                />
                <Text name="printRef" label="Plate / artwork ref" />
                <Text name="colours" label="Colours" placeholder="Up to 6: Black, PMS 186" />
                <Select name="handHoles" label="Hand holes" options={choicesOf(handHolesLabel)} />
              </div>
            </FormSection>
          </FormColumn>
          <FormColumn>
            <FormSection title="Blank" help={HELP.blank}>
              <form.Subscribe selector={(st) => st.values}>
                {(values) => {
                  const calc = calcOf(values);
                  const blank = calc?.blank ?? null;
                  const size = sizeOf(values.blankWidth, values.blankLength);
                  return (
                    <>
                      <BlankSync values={values} calc={calc} held={inPlace} put={put} />
                      <CalcState
                        what="Blank"
                        manual={values.blankManual === true}
                        available={blank !== null}
                        note="Keyed: the style does not work the blank out from the sizes."
                        manualNote={
                          blank === null
                            ? undefined
                            : manualSheetSizeNote(blank.width16ths, blank.length16ths)
                        }
                        resetLabel="Reset to calculated"
                        onRecalculate={() => {
                          put({ blankManual: false });
                          setSizeLocked(true);
                        }}
                      />
                      <BlankDrawing
                        dense
                        {...size}
                        mill={partsOf(values.millScores)}
                        cross={partsOf(values.crossScores)}
                      />
                      {values.blankManual && (
                        <ScoresOffBlank
                          mill={values.millScores}
                          cross={values.crossScores}
                          {...size}
                        />
                      )}
                    </>
                  );
                }}
              </form.Subscribe>
              <SheetSizeLock
                locked={sizeLocked}
                onUnlock={() => setSizeLocked(false)}
                onLock={() => setSizeLocked(true)}
              />
              <div className={PAIRS}>
                <Text
                  name="blankWidth"
                  label="Blank width (in)"
                  readOnly={sizeLocked}
                  listeners={typesOver("blankManual")}
                />
                <Text
                  name="blankLength"
                  label="Blank length (in)"
                  readOnly={sizeLocked}
                  listeners={typesOver("blankManual")}
                />
              </div>
              <form.Subscribe selector={(st) => st.values}>
                {(values) => (
                  <CalcState
                    what="Scores"
                    manual={values.scoresManual === true || values.blankManual === true}
                    available={calcOf(values)?.scores != null}
                    note="Keyed: the style does not work the scores out."
                    onRecalculate={() =>
                      put({
                        ...(values.blankManual && { blankManual: false }),
                        scoresManual: false,
                      })
                    }
                  />
                )}
              </form.Subscribe>
              <div className="grid gap-3 @[24rem]:grid-cols-2">
                {scoreList("millScores", "Mill scores", "blankWidth", "mill-scores")}
                {scoreList("crossScores", "Cross scores", "blankLength", "cross-scores")}
                <form.Field name="crossReverseScores">
                  {(f) => (
                    <form.Subscribe selector={(st) => st.values.crossScores}>
                      {(cross) => (
                        <div className="@[24rem]:col-span-2">
                          <ReverseScorePicker
                            id="reverse-scores"
                            rows={cross}
                            lines={f.state.value}
                            onChange={f.handleChange}
                          />
                        </div>
                      )}
                    </form.Subscribe>
                  )}
                </form.Field>
              </div>
            </FormSection>

            <form.Subscribe selector={(s) => s.values.styleId}>
              {(styleId) => (
                <StyleComponentFields
                  styleId={styleId === NONE ? null : Number(styleId)}
                  onCount={(n) => {
                    componentCount.current = n;
                  }}
                >
                  {(components) =>
                    components.slice(1, 3).map(({ componentNo: n, description }) => {
                      const second = n === 2;
                      const part = second ? "component2" : "component3";
                      return (
                        <FormSection
                          key={n}
                          title={`Component ${n}${description ? ` · ${description}` : ""}`}
                        >
                          {second && (
                            <div className={PAIRS}>
                              <Text name="blank2Width" label="Component 2 blank width (in)" />
                              <Text name="blank2Length" label="Component 2 blank length (in)" />
                              <Amount
                                name="numberOutDeckle2"
                                label="Component 2 number out across"
                                min={1}
                                step={1}
                              />
                              <Amount
                                name="numberOutChop2"
                                label="Component 2 number out along"
                                min={1}
                                step={1}
                              />
                            </div>
                          )}
                          {scoreList(
                            `${part}MillScores`,
                            `Component ${second ? 2 : 3} mill scores`,
                            second ? "blank2Width" : null,
                          )}
                          {scoreList(
                            `${part}CrossScores`,
                            `Component ${second ? 2 : 3} cross scores`,
                            second ? "blank2Length" : null,
                          )}
                        </FormSection>
                      );
                    })
                  }
                </StyleComponentFields>
              )}
            </form.Subscribe>
          </FormColumn>
          <FormColumn>
            <FormSection title="Sheet sizes" help={HELP.sheets}>
              <div className={PAIRS}>
                <Select
                  name="dieCutType"
                  label="Die cut"
                  listeners={{ onChange: ({ value }) => applyDieCutType(value) }}
                  options={[
                    { value: NOT_DIE_CUT, label: "Not die cut" },
                    ...choicesOf(dieCutTypeLabel),
                  ]}
                />
                <Text
                  name="dieRef"
                  label="Die number"
                  listeners={{ onChange: ({ value }) => fillFromDie(value) }}
                />
              </div>
              <form.Subscribe selector={(st) => cutsFromDie(st.values.dieCutType)}>
                {(fromDie) =>
                  fromDie && (
                    <div className={PAIRS}>
                      <Text
                        name="dieWidth"
                        label="Finished size width (in)"
                        listeners={{ onChange: () => put({ sheetManual: false }) }}
                      />
                      <Text
                        name="dieLength"
                        label="Finished size length (in)"
                        listeners={{ onChange: () => put({ sheetManual: false }) }}
                      />
                    </div>
                  )
                }
              </form.Subscribe>
              <div className={PAIRS}>
                <Amount name="numberOutDeckle" label="Number out across" min={1} step={1} />
                <Amount name="numberOutChop" label="Number out along" min={1} step={1} />
              </div>
              <form.Subscribe selector={(st) => st.values}>
                {(values) =>
                  cutsFromDie(values.dieCutType) && (
                    <TrimSidesPicker
                      value={trimSidesOf(trimOf(values))}
                      onChange={(sides) => setTrim(sides, trimOf(held()))}
                    />
                  )
                }
              </form.Subscribe>
              <div className={PAIRS}>
                <Text name="trimDeckle" label="Width trim (in)" />
                <Text name="trimChop" label="Length trim (in)" />
              </div>
              <form.Subscribe selector={(st) => st.values}>
                {(values) => (
                  <CalcState
                    what="Sheet size"
                    manual={values.sheetManual === true}
                    available={sheetCalcOf(values).kind !== "none"}
                    note="Worked out once the blank or the die has a size."
                    onRecalculate={() => put({ sheetManual: false })}
                  />
                )}
              </form.Subscribe>
              <div className={PAIRS}>
                <Text
                  name="sheetDeckle"
                  label="Sheet size width (in)"
                  listeners={{ onChange: pressSheetTyped }}
                />
                <Text
                  name="sheetChop"
                  label="Sheet size length (in)"
                  listeners={{ onChange: pressSheetTyped }}
                />
              </div>
              <form.Subscribe selector={(st) => st.values}>
                {(values) => {
                  const runsOn = runsOnSheet(values);
                  const sheet = {
                    blankWidth16ths: sixteenths(values.blankWidth),
                    blankLength16ths: sixteenths(values.blankLength),
                    sheetDeckle16ths: runsOn?.width16ths ?? 0,
                    sheetChop16ths: runsOn?.length16ths ?? 0,
                    numberOutDeckle: Math.max(1, values.numberOutDeckle ?? 1),
                    numberOutChop: Math.max(1, values.numberOutChop ?? 1),
                  };
                  return (
                    <>
                      <SheetFollows values={values} />
                      <ProductionSheetPlanner
                        quantity={quantity}
                        sheet={{ ...sheet, onStockBoard: values.boardSource === "stock" }}
                        over={firstSheetOver({
                          ...spec,
                          ...sheet,
                          dieWidth16ths: sixteenths(values.dieWidth),
                          dieLength16ths: sixteenths(values.dieLength),
                        })}
                        partition={spec.partitionPieces}
                        onApply={(layout) =>
                          put({
                            sheetManual: true,
                            sheetDeckle: sixteenthsText(layout.sheetDeckle16ths),
                            sheetChop: sixteenthsText(layout.sheetChop16ths),
                            numberOutDeckle: layout.numberOutDeckle,
                            numberOutChop: layout.numberOutChop,
                            trimDeckle: sixteenthsText(layout.trimDeckle16ths),
                            trimChop: sixteenthsText(layout.trimChop16ths),
                            ...(layout.stockSize !== null && { sheetCustom: !layout.stockSize }),
                          })
                        }
                      />
                    </>
                  );
                }}
              </form.Subscribe>
              <Tick name="sheetCustom" label="Custom sheet size" />
              <form.Subscribe selector={(st) => st.values}>
                {(values) =>
                  values.boardSource !== "stock" && (
                    <div className="grid gap-3">
                      <div className={PAIRS}>
                        <Amount
                          name="orderAcross"
                          label="Press sheets across"
                          min={1}
                          max={20}
                          step={1}
                        />
                        <Amount
                          name="orderAlong"
                          label="Press sheets along"
                          min={1}
                          max={20}
                          step={1}
                        />
                        <Text name="orderTrimWidth" label="Cut-down trim, width (in)" />
                        <Text name="orderTrimLength" label="Cut-down trim, length (in)" />
                      </div>
                      <OrderSheetPanel
                        press={runsOnSheet(values)}
                        layout={{
                          across: Math.max(1, values.orderAcross ?? 1),
                          along: Math.max(1, values.orderAlong ?? 1),
                          trimWidth16ths: sixteenths(values.orderTrimWidth),
                          trimLength16ths: sixteenths(values.orderTrimLength),
                        }}
                        onLayout={({ across, along }) =>
                          put({ orderAcross: across, orderAlong: along })
                        }
                        numberUp={Math.max(1, numberUpOf(values))}
                        quantity={quantity}
                        supplierCode={
                          (values.boardSource === "mill" &&
                            grades?.find((g) => g.id === values.supplierMaterialId)
                              ?.supplierCode) ||
                          null
                        }
                      />
                    </div>
                  )
                }
              </form.Subscribe>
            </FormSection>
          </FormColumn>
          <FormColumn className="xl:col-span-3 xl:grid-cols-3 min-[106rem]:col-span-1 min-[106rem]:grid-cols-1">
            <FormSection title="Packing" help={HELP.packing}>
              <div className={PAIRS}>
                <Select
                  name="palletTypeCode"
                  label="Pallet type"
                  options={keeping(
                    [{ value: NONE, label: "No pallet type" }, ...codeChoices(palletTypes)],
                    spec.palletTypeCode,
                  )}
                />
                <Amount name="palletQty" label="Quantity per pallet" min={0} step={1} />
              </div>
              <div className={THIRDS}>
                <Amount name="bundleQty" label="Quantity per bundle" min={0} step={1} />
                <Amount name="labelsPerPallet" label="Labels per pallet" min={0} step={1} />
                <Amount name="straps" label="Straps" min={0} step={1} />
              </div>
              <div className={PAIRS}>
                <Text name="maxPalletHeight" label="Max pallet height (in)" placeholder="48" />
                <Select name="shroud" label="Shroud" options={choicesOf(shroudLabel)} />
                <Tick name="palletQtyFixed" label="Fixed pallet quantity" />
                <Tick name="bundled" label="Bundled" />
                <Tick name="overhang" label="Overhang allowed" />
                <Tick name="shrinkWrap" label="Shrink wrap" />
              </div>
            </FormSection>

            <div className="min-w-0 xl:col-span-2 min-[106rem]:col-span-1">
              <FormSection title="Notes">
                <div className="grid gap-x-7 gap-y-2.5 compact:gap-y-2 @[40rem]:grid-cols-2">
                  <Area
                    name="jobNotes"
                    label="Job notes"
                    description="Printed on every job sheet: keep them short, for the floor."
                  />
                  <Area
                    name="specialRequirements"
                    label="Special requirements"
                    description="Printed on the job sheet."
                  />
                  <Area
                    name="internalNotes"
                    label="Internal notes"
                    description="For the office, never printed. A converted quote's details go here."
                  />
                  <Area
                    name="externalNotes"
                    label="Notes for the customer"
                    description="Shown on the quotation."
                  />
                </div>
              </FormSection>
            </div>
          </FormColumn>
        </WideFormBody>
        {spec.inUse.ordered && (
          <form.Subscribe selector={(st) => st.values}>
            {(values) => {
              const { changes } = changesOf(values);
              return (
                changes.asks.length > 0 && (
                  <InPlaceNotice
                    spec={spec}
                    changes={changes}
                    reason={reason}
                    onReason={setReason}
                    onNewVersion={
                      canRaise
                        ? () => {
                            asNewVersion.current = true;
                            void form.handleSubmit().finally(() => {
                              asNewVersion.current = false;
                            });
                          }
                        : null
                    }
                  />
                )
              );
            }}
          </form.Subscribe>
        )}
        <WideFormFooter
          error={
            (edit.notice || refusal) && (
              <div className="grid gap-2">
                {edit.notice}
                <Refusal message={refusal} plain />
              </div>
            )
          }
        >
          <Button variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.SubmitButton>Save</form.SubmitButton>
        </WideFormFooter>
      </form.AppForm>
    </form>
  );
}

/**
 * The chosen style's components (OrderlineBOX PCKm003a), for the fields of components 2 and
 * 3: the version's own blank and scores are component 1's.
 */
function StyleComponentFields({
  styleId,
  onCount,
  children,
}: {
  readonly styleId: number | null;
  /** Null until the style has loaded. */
  readonly onCount: (count: number | null) => void;
  readonly children: (components: ReadonlyArray<StyleComponent>) => ReactNode;
}) {
  const style = useAtomValue(queryIf(styleId !== null, () => styleAtom(styleId ?? 0)));
  const components =
    styleId === null ? [] : AsyncResult.isSuccess(style) ? style.value?.components : undefined;
  const count = components?.length ?? null;
  useEffect(() => onCount(count), [onCount, count]);
  return children(components ?? []);
}

/** The first message of a field's errors (strings or Standard Schema issues). */
const fieldError = (errors: ReadonlyArray<unknown>): string | undefined => {
  for (const e of errors) {
    if (typeof e === "string") return e;
    if (e && typeof e === "object" && "message" in e) return String(e.message);
  }
  return undefined;
};

/** What the blank, scores and sheet are, and are worked out from. */
const WORKED_FROM = [
  "styleId",
  "length",
  "width",
  "depth",
  "glueFlap",
  "blankWidth",
  "blankLength",
  "millScores",
  "crossScores",
  "numberOutDeckle",
  "numberOutChop",
  "trimDeckle",
  "trimChop",
  "dieCutType",
  "dieWidth",
  "dieLength",
  "sheetDeckle",
  "sheetChop",
  "boardSource",
  "blankManual",
  "scoresManual",
  "sheetManual",
] as const;
type BlankValues = Pick<SpecDesignValue, (typeof WORKED_FROM)[number]>;

const numberUpOf = (v: BlankValues) => (v.numberOutDeckle ?? 1) * (v.numberOutChop ?? 1);

/** The die's size, when the item is cut by one that has one. */
const dieOf = (v: BlankValues) => {
  const die = sizeOf(v.dieWidth, v.dieLength);
  return cutsFromDie(v.dieCutType) && die.width16ths > 0 && die.length16ths > 0 ? die : null;
};

/**
 * The press sheet worked out: a full or partial die cut with a die size runs on the die size
 * plus trim (Trello card 101); otherwise, as the job sheet does without one, the blank times
 * the number out plus trim (a box with die-cut features has no trim, so runs on its blank). An
 * item cut from stock board runs on the stock board's sheet (its sizes left blank).
 */
type SheetCalc = { readonly kind: "stock" | "none" } | ({ readonly kind: "blank" } & SheetDims);

const sheetCalcOf = (v: BlankValues): SheetCalc => {
  if (v.boardSource === "stock") return { kind: "stock" };
  const die = dieOf(v);
  const blank = sizeOf(v.blankWidth, v.blankLength);
  if (die === null && !(blank.width16ths > 0 && blank.length16ths > 0)) return { kind: "none" };
  const trim = sizeOf(v.trimDeckle, v.trimChop);
  const cut = die ?? {
    width16ths: blank.width16ths * Math.max(1, v.numberOutDeckle ?? 1),
    length16ths: blank.length16ths * Math.max(1, v.numberOutChop ?? 1),
  };
  return {
    kind: "blank",
    width16ths: cut.width16ths + trim.width16ths,
    length16ths: cut.length16ths + trim.length16ths,
  };
};

/** The sheet typed in, else the one worked out; null when it isn't known here. */
const runsOnSheet = (v: BlankValues): SheetDims | null => {
  const typed = sizeOf(v.sheetDeckle, v.sheetChop);
  if (typed.width16ths > 0 && typed.length16ths > 0) return typed;
  const calc = sheetCalcOf(v);
  return calc.kind === "blank" ? calc : null;
};

const sameScores = (rows: ReadonlyArray<string>, parts: ReadonlyArray<number>) =>
  same(parseScoreRows(rows), parts);

/**
 * Keeps the blank, scores and press sheet in step with the box: each that is not typed over
 * (its `…Manual` flag false) takes the calculation whenever the style, a size, the glue flap,
 * the number out or the trim changes. A flag still null (saved before RL One kept it) is set
 * from the stored value once the calculation can run: manual where it differs, so an existing
 * item's blank is never changed without someone asking. An item with no blank yet takes it.
 * A style that gives no blank or scores clears the worked-out ones of the style before it.
 *
 * `held`: an approved or ordered item, which may be opened only to change its packing. Nothing
 * is written until something it is worked out from is changed here, so a blank the calculation
 * would now give differently stays as it was made.
 */
function BlankSync({
  values: all,
  calc,
  held,
  put,
}: {
  readonly values: SpecDesignValue;
  readonly calc: SpecBlankCalc | null;
  readonly held: boolean;
  readonly put: (values: Partial<BlankValues>) => void;
}) {
  const values: BlankValues = pick(all, WORKED_FROM);
  const sheet = sheetCalcOf(values);
  // What the item had when the sheet opened: an item with no blank yet takes the calculation.
  const initial = useRef(values).current;
  const noBlank = sixteenths(initial.blankWidth) === 0 && sixteenths(initial.blankLength) === 0;
  const noScores = initial.millScores.length === 0 && initial.crossScores.length === 0;
  // The values as the item had them, with the flags still null set as this worked them out.
  const settled = useRef(values);
  const moved = useRef(false);
  // One thing at a time: what is set comes back as new values, and the next follows from them.
  useEffect(() => {
    const set = (next: Partial<BlankValues>) => {
      settled.current = { ...settled.current, ...next };
      put(next);
    };
    if (!same(values, settled.current)) moved.current = true;
    if (calc === null) return;
    const still = held && !moved.current;
    const { blank, scores } = calc;
    // What the last style or size gave, worked out and not typed, is no longer this box's.
    const stale =
      !still &&
      (values.styleId !== initial.styleId ||
        !(sixteenths(values.length) > 0 && sixteenths(values.width) > 0));
    if (
      stale &&
      blank === null &&
      values.blankManual === false &&
      (values.blankWidth !== "" || values.blankLength !== "")
    ) {
      return set({ blankWidth: "", blankLength: "" });
    }
    if (
      stale &&
      scores === null &&
      values.scoresManual === false &&
      values.millScores.length + values.crossScores.length > 0
    ) {
      return set({ millScores: [], crossScores: [] });
    }
    if (blank) {
      const matches = same(sizeOf(values.blankWidth, values.blankLength), {
        width16ths: blank.width16ths,
        length16ths: blank.length16ths,
      });
      if (values.blankManual === null) return set({ blankManual: !(matches || noBlank) });
      if (!still && !values.blankManual && !matches) {
        return set({
          blankWidth: sixteenthsText(blank.width16ths),
          blankLength: sixteenthsText(blank.length16ths),
        });
      }
    }
    if (scores) {
      const matches =
        sameScores(values.millScores, scores.mill) && sameScores(values.crossScores, scores.cross);
      if (values.scoresManual === null) {
        return set({ scoresManual: !(matches || (noBlank && noScores)) });
      }
      // Calculated scores add up to the calculated blank, so they wait while it is typed over.
      if (!still && !values.scoresManual && values.blankManual !== true && !matches) {
        return set({ millScores: scoreRows(scores.mill), crossScores: scoreRows(scores.cross) });
      }
    }
    if (sheet.kind === "none") return;
    const typed = sizeOf(values.sheetDeckle, values.sheetChop);
    const none = typed.width16ths === 0 && typed.length16ths === 0;
    const want = sheet.kind === "blank" ? sheet : { width16ths: 0, length16ths: 0 };
    const matches = typed.width16ths === want.width16ths && typed.length16ths === want.length16ths;
    if (values.sheetManual === null) return set({ sheetManual: !(none || matches) });
    // No sheet recorded: the job already runs on the worked-out one, so nothing is written,
    // except a die cut's press sheet, which the job sheet could not work out the same way: the
    // die size plus trim, or a box with die-cut features' blank (Trello card 101).
    const recorded = dieOf(values) !== null || values.dieCutType === "features";
    if (!still && !values.sheetManual && !matches && (!none || recorded)) {
      set({
        sheetDeckle: sixteenthsText(want.width16ths),
        sheetChop: sixteenthsText(want.length16ths),
      });
    }
  }, [JSON.stringify([values, calc, sheet])]);
  return null;
}

/** With no press sheet recorded: the sheet the job runs on. */
function SheetFollows({ values }: { readonly values: BlankValues }) {
  const sheet = sheetCalcOf(values);
  if (sixteenths(values.sheetDeckle) > 0 || sixteenths(values.sheetChop) > 0) return null;
  if (sheet.kind === "none") return null;
  return (
    <p className="text-muted-foreground text-xs" data-testid="sheet-follows">
      {sheet.kind === "blank"
        ? `No sheet recorded: the job runs on ${formatSixteenths(sheet.width16ths)} × ${formatSixteenths(sheet.length16ths)}, ${cutsFromDie(values.dieCutType) && sixteenths(values.dieWidth) > 0 ? "the finished size plus trim" : "the blank times the number out plus trim"}.`
        : "No sheet recorded: the job runs on the stock board's sheet."}
    </p>
  );
}
