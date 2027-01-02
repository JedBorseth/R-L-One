import { useAtomSet, useAtomValue } from "@effect/atom-react";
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
  type SpecBoughtInType,
  type SpecClosure,
  type SpecDesignPatch,
  type SpecDetail,
  type SpecHandHoles,
  type SpecJoint,
  type SpecPrintMethod,
  type SpecShroud,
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
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PencilIcon } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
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
import { describeExit } from "@/lib/errors";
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
import { type BoardSource, boardPatch, SpecBoardPicker } from "./spec-board-picker";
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
} from "./spec-scores-editor";

const WholeNumber = (min: number, message: string) =>
  Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isInt({ message: "Use a whole number" }),
      Schema.isGreaterThanOrEqualTo(min, { message }),
    ),
  );

/** Score parts typed as inches, one row each (`ScoreListEditor`). */
const parseScores = (rows: ReadonlyArray<string>) => parseScoreRows(rows);
const ScoresField = Schema.Array(Schema.String).check(
  Schema.makeFilter((rows: ReadonlyArray<string>) => scoreRowsError(rows)),
);

/** What the sheet checks before it calls `updateSpecVersion` (the server checks again). */
const SpecDesignForm = Schema.Struct({
  description: Schema.String,
  customerRef: Schema.String,
  altRef: Schema.String,
  deliveryAddressId: Schema.String,
  contactId: Schema.String,
  classificationCode: Schema.String,
  priceUnitCode: Schema.String,
  styleId: Schema.String,
  length: InchesField,
  width: InchesField,
  depth: InchesField,
  joint: Schema.String,
  closure: Schema.String,
  glueFlap: InchesField,
  blankWidth: InchesField,
  blankLength: InchesField,
  numberOutDeckle: WholeNumber(1, "At least 1"),
  numberOutChop: WholeNumber(1, "At least 1"),
  trimDeckle: InchesField,
  trimChop: InchesField,
  dieWidth: InchesField,
  dieLength: InchesField,
  sheetDeckle: InchesField,
  sheetChop: InchesField,
  sheetCustom: Schema.Boolean,
  orderAcross: WholeNumber(1, "At least 1"),
  orderAlong: WholeNumber(1, "At least 1"),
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
  numberOutDeckle2: WholeNumber(1, "At least 1"),
  numberOutChop2: WholeNumber(1, "At least 1"),
  component2MillScores: ScoresField,
  component2CrossScores: ScoresField,
  component3MillScores: ScoresField,
  component3CrossScores: ScoresField,
  boardSource: Schema.String,
  supplierMaterialId: Schema.NullOr(Schema.Number),
  stockBoardPartId: Schema.NullOr(Schema.Number),
  printed: Schema.Boolean,
  printMethod: Schema.String,
  printRef: Schema.String,
  colours: Schema.String.check(
    Schema.makeFilter((v: string) =>
      v.split(",").filter((c) => c.trim()).length > 6 ? "At most 6 colours" : undefined,
    ),
  ),
  dieCutType: Schema.String,
  dieRef: Schema.String,
  handHoles: Schema.String,
  palletTypeCode: Schema.String,
  palletQty: WholeNumber(0, "Can't be negative"),
  palletQtyFixed: Schema.Boolean,
  bundled: Schema.Boolean,
  bundleQty: WholeNumber(0, "Can't be negative"),
  labelsPerPallet: WholeNumber(0, "Can't be negative"),
  straps: WholeNumber(0, "Can't be negative"),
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

const sixteenths = (text: string) => parseSixteenths(text) ?? 0;

type SpecDesignValue = typeof SpecDesignForm.Type;

const boardOf = (value: SpecDesignValue) =>
  boardPatch({
    source: value.boardSource as BoardSource,
    supplierMaterialId: value.supplierMaterialId,
    stockBoardPartId: value.stockBoardPartId,
  });

/**
 * What the form's values save. `count` is how many components the chosen style has: the second
 * and third components' fields count only when it has them, and are left as they are until the
 * style has loaded (null).
 */
const designOf = (
  spec: SpecDetail,
  value: SpecDesignValue,
  combination: SpecCombinationValue,
  count: number | null,
): SpecDesignPatch => {
  const second = (count ?? 0) >= 2;
  const third = (count ?? 0) >= 3;
  // An item cut from stock board runs on the stock sheet: it has no order sheet of its own.
  const ownOrderSheet = value.boardSource !== "stock";
  return {
    description: value.description.trim(),
    customerRef: value.customerRef.trim(),
    altRef: value.altRef.trim(),
    deliveryAddressId: value.deliveryAddressId === NONE ? null : Number(value.deliveryAddressId),
    contactId: value.contactId === NONE ? null : Number(value.contactId),
    classificationCode: value.classificationCode === NONE ? null : value.classificationCode,
    priceUnitCode: value.priceUnitCode,
    styleId: value.styleId === NONE ? null : Number(value.styleId),
    length16ths: sixteenths(value.length),
    width16ths: sixteenths(value.width),
    depth16ths: sixteenths(value.depth),
    joint: value.joint as SpecJoint,
    closure: value.closure as SpecClosure,
    glueFlap16ths: sixteenths(value.glueFlap),
    blankWidth16ths: sixteenths(value.blankWidth),
    blankLength16ths: sixteenths(value.blankLength),
    numberOutDeckle: value.numberOutDeckle ?? 1,
    numberOutChop: value.numberOutChop ?? 1,
    trimDeckle16ths: sixteenths(value.trimDeckle),
    trimChop16ths: sixteenths(value.trimChop),
    sheetDeckle16ths: sixteenths(value.sheetDeckle),
    sheetChop16ths: sixteenths(value.sheetChop),
    sheetCustom: sixteenths(value.sheetDeckle) > 0 && value.sheetCustom,
    dieWidth16ths: sixteenths(value.dieWidth),
    dieLength16ths: sixteenths(value.dieLength),
    orderAcross: ownOrderSheet ? Math.max(1, value.orderAcross ?? 1) : 1,
    orderAlong: ownOrderSheet ? Math.max(1, value.orderAlong ?? 1) : 1,
    orderTrimWidth16ths: ownOrderSheet ? sixteenths(value.orderTrimWidth) : 0,
    orderTrimLength16ths: ownOrderSheet ? sixteenths(value.orderTrimLength) : 0,
    millScores16ths: parseScores(value.millScores) ?? [],
    crossScores16ths: parseScores(value.crossScores) ?? [],
    crossReverseScores: reverseLinesWithin(value.crossReverseScores, value.crossScores),
    blankManual: value.blankManual,
    scoresManual: value.scoresManual,
    sheetManual: value.sheetManual,
    // A partition's short pieces are its component 2 whatever its style (Trello card
    // 121): they come from the quote and stay as they are.
    ...(count === null || spec.partitionPieces !== null
      ? {}
      : {
          blank2Width16ths: second ? sixteenths(value.blank2Width) : 0,
          blank2Length16ths: second ? sixteenths(value.blank2Length) : 0,
          numberOutDeckle2: second ? (value.numberOutDeckle2 ?? 1) : 1,
          numberOutChop2: second ? (value.numberOutChop2 ?? 1) : 1,
          component2MillScores16ths: second ? (parseScores(value.component2MillScores) ?? []) : [],
          component2CrossScores16ths: second
            ? (parseScores(value.component2CrossScores) ?? [])
            : [],
          component3MillScores16ths: third ? (parseScores(value.component3MillScores) ?? []) : [],
          component3CrossScores16ths: third ? (parseScores(value.component3CrossScores) ?? []) : [],
        }),
    ...boardOf(value),
    ...combinationPatch(combination),
    printed: value.printed,
    printMethod: value.printMethod === NONE ? null : (value.printMethod as SpecPrintMethod),
    printRef: value.printRef.trim(),
    colours: value.colours
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean),
    dieCut: value.dieCutType !== NOT_DIE_CUT,
    dieCutType: value.dieCutType === NOT_DIE_CUT ? null : (value.dieCutType as DieCutType),
    dieRef: value.dieRef.trim(),
    handHoles: value.handHoles as SpecHandHoles,
    palletTypeCode: value.palletTypeCode === NONE ? null : value.palletTypeCode,
    palletQty: value.palletQty ?? 0,
    palletQtyFixed: value.palletQtyFixed,
    bundled: value.bundled,
    bundleQty: value.bundleQty ?? 0,
    labelsPerPallet: value.labelsPerPallet ?? 0,
    straps: value.straps ?? 0,
    maxPalletHeight16ths: sixteenths(value.maxPalletHeight),
    overhang: value.overhang,
    shrinkWrap: value.shrinkWrap,
    shroud: value.shroud as SpecShroud,
    boughtIn: value.boughtIn,
    boughtInType: value.boughtIn ? (value.boughtInType as SpecBoughtInType) : null,
    jobNotes: value.jobNotes,
    specialRequirements: value.specialRequirements,
    internalNotes: value.internalNotes,
    externalNotes: value.externalNotes,
  };
};

/** The design as the item has it, in the same shape, to see what the form changes. */
const designBefore = (
  spec: SpecDetail,
  opened: SpecDesignValue,
  value: SpecDesignValue,
  count: number | null,
): SpecDesignPatch => ({
  ...designOf(
    spec,
    opened,
    { own: spec.boardCombination !== null, combination: spec.boardCombination },
    count,
  ),
  // A new style may have fewer components: what the old one's held is cleared, and is a change.
  ...(value.styleId === opened.styleId
    ? {}
    : {
        blank2Width16ths: spec.blank2Width16ths,
        blank2Length16ths: spec.blank2Length16ths,
        numberOutDeckle2: spec.numberOutDeckle2,
        numberOutChop2: spec.numberOutChop2,
        component2MillScores16ths: spec.component2MillScores16ths,
        component2CrossScores16ths: spec.component2CrossScores16ths,
        component3MillScores16ths: spec.component3MillScores16ths,
        component3CrossScores16ths: spec.component3CrossScores16ths,
      }),
});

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
const NO_TRIM = { width16ths: 0, length16ths: 0 } as const;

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
            type="button"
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
  label,
}: {
  readonly spec: SpecDetail;
  /** The button's name for screen readers, where a page has more than one. */
  readonly label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} aria-label={label}>
        <PencilIcon />
        Edit
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <WideFormContent className="sm:max-w-[min(115rem,calc(100%-2rem))]">
          <WideFormHeader title={`Edit item ${itemNumber(spec.specNo, spec.versionNo)}`}>
            {spec.customerName} · the design, board and packing of this version
          </WideFormHeader>
          {open && <SpecDesignFields spec={spec} onDone={() => setOpen(false)} />}
        </WideFormContent>
      </Dialog>
    </>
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

/** An item's design as the form holds it. */
const valuesOf = (spec: SpecDetail) => ({
  description: spec.description,
  customerRef: spec.customerRef,
  altRef: spec.altRef,
  deliveryAddressId: spec.deliveryAddressId === null ? NONE : String(spec.deliveryAddressId),
  contactId: spec.contactId === null ? NONE : String(spec.contactId),
  classificationCode: spec.classificationCode ?? NONE,
  priceUnitCode: spec.priceUnitCode as string,
  styleId: spec.styleId === null ? NONE : String(spec.styleId),
  length: sixteenthsText(spec.length16ths),
  width: sixteenthsText(spec.width16ths),
  depth: sixteenthsText(spec.depth16ths),
  joint: spec.joint as string,
  closure: spec.closure as string,
  glueFlap: sixteenthsText(spec.glueFlap16ths),
  blankWidth: sixteenthsText(spec.blankWidth16ths),
  blankLength: sixteenthsText(spec.blankLength16ths),
  numberOutDeckle: spec.numberOutDeckle as number | undefined,
  numberOutChop: spec.numberOutChop as number | undefined,
  trimDeckle: spec.dieCut ? trimText(spec.trimDeckle16ths) : sixteenthsText(spec.trimDeckle16ths),
  trimChop: spec.dieCut ? trimText(spec.trimChop16ths) : sixteenthsText(spec.trimChop16ths),
  dieWidth: sixteenthsText(spec.dieWidth16ths),
  dieLength: sixteenthsText(spec.dieLength16ths),
  sheetDeckle: sixteenthsText(spec.sheetDeckle16ths),
  sheetChop: sixteenthsText(spec.sheetChop16ths),
  sheetCustom: spec.sheetCustom,
  orderAcross: spec.orderAcross as number | undefined,
  orderAlong: spec.orderAlong as number | undefined,
  orderTrimWidth: sixteenthsText(spec.orderTrimWidth16ths),
  orderTrimLength: sixteenthsText(spec.orderTrimLength16ths),
  blankManual: spec.blankManual,
  scoresManual: spec.scoresManual,
  sheetManual: spec.sheetManual,
  millScores: scoreRows(spec.millScores16ths),
  crossScores: scoreRows(spec.crossScores16ths),
  crossReverseScores: spec.crossReverseScores as ReadonlyArray<number>,
  blank2Width: sixteenthsText(spec.blank2Width16ths),
  blank2Length: sixteenthsText(spec.blank2Length16ths),
  numberOutDeckle2: spec.numberOutDeckle2 as number | undefined,
  numberOutChop2: spec.numberOutChop2 as number | undefined,
  component2MillScores: scoreRows(spec.component2MillScores16ths),
  component2CrossScores: scoreRows(spec.component2CrossScores16ths),
  component3MillScores: scoreRows(spec.component3MillScores16ths),
  component3CrossScores: scoreRows(spec.component3CrossScores16ths),
  boardSource: (spec.stockBoardPartId !== null
    ? "stock"
    : spec.supplierMaterialId !== null
      ? "mill"
      : "none") as string,
  supplierMaterialId: spec.supplierMaterialId,
  stockBoardPartId: spec.stockBoardPartId,
  printed: spec.printed,
  printMethod: spec.printMethod ?? NONE,
  printRef: spec.printRef,
  colours: spec.colours.join(", "),
  // A die-cut item saved before Trello card 101 counts as a full die cut.
  dieCutType: (spec.dieCut ? (spec.dieCutType ?? "full") : NOT_DIE_CUT) as string,
  dieRef: spec.dieRef,
  handHoles: spec.handHoles as string,
  palletTypeCode: spec.palletTypeCode ?? NONE,
  palletQty: spec.palletQty as number | undefined,
  palletQtyFixed: spec.palletQtyFixed,
  bundled: spec.bundled,
  bundleQty: spec.bundleQty as number | undefined,
  labelsPerPallet: spec.labelsPerPallet as number | undefined,
  straps: spec.straps as number | undefined,
  maxPalletHeight: sixteenthsText(spec.maxPalletHeight16ths),
  overhang: spec.overhang,
  shrinkWrap: spec.shrinkWrap,
  shroud: spec.shroud as string,
  boughtIn: spec.boughtIn,
  boughtInType: (spec.boughtInType ?? "receive_to_stock") as string,
  jobNotes: spec.jobNotes,
  specialRequirements: spec.specialRequirements,
  internalNotes: spec.internalNotes,
  externalNotes: spec.externalNotes,
});

const combinationOf = (spec: SpecDetail): SpecCombinationValue => ({
  own: spec.boardCombination !== null,
  combination: spec.boardCombination,
});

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

function SpecDesignFields({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const navigate = useNavigate();
  const update = useAtomSet(updateSpecVersionMutation, { mode: "promiseExit" });
  const raise = useAtomSet(raiseSpecVersionMutation, { mode: "promiseExit" });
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
  const ctx = useQuotingContextFor(
    AsyncResult.isSuccess(setupResult) ? setupResult.value : undefined,
  );
  const calcReady = AsyncResult.isSuccess(setupResult) && AsyncResult.isSuccess(stylesResult);
  const calcOf = (v: BlankInputs): SpecBlankCalc | null => {
    if (!calcReady) return null;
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
  const palletTypes = AsyncResult.getOrElse(useAtomValue(palletTypesAtom), () => []);
  const customerCode = spec.customerCode as CustomerCode;
  const addresses = AsyncResult.getOrElse(
    useAtomValue(deliveryAddressesAtom(customerCode)),
    () => [],
  );
  const contacts = AsyncResult.getOrElse(useAtomValue(contactsAtom(customerCode)), () => []);
  const classifications = AsyncResult.getOrElse(useAtomValue(classificationsAtom), () => []);
  const units = AsyncResult.getOrElse(useAtomValue(unitCodesAtom), () => []);
  const [formError, setFormError] = useState<string | null>(null);
  // The blank's width and length stay locked until Change sheet size (Trello card 52).
  const [sizeLocked, setSizeLocked] = useState(true);
  const [chosenCombination, setCombination] = useState<SpecCombinationValue | null>(null);
  const combination = chosenCombination ?? combinationOf(spec);
  /** Components of the chosen style, as `StyleComponentFields` last loaded them. */
  const componentCount = useRef<number | null>(null);

  const form = useAppForm({
    defaultValues: valuesOf(spec),
    validators: { onChange: Schema.toStandardSchemaV1(SpecDesignForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const board = boardOf(value);
      if (value.boardSource === "mill" && board.supplierMaterialId === null) {
        setFormError("Choose the board grade, or set Board from to No board yet.");
        return;
      }
      if (value.boardSource === "stock" && board.stockBoardPartId === null) {
        setFormError("Choose the stock board, or set Board from to No board yet.");
        return;
      }
      // The second and third components' fields count only when the style has them.
      // Until the style has loaded, they are left as they are.
      const count = componentCount.current;
      const now = designOf(spec, value, combination, count);
      const before = designBefore(spec, form.options.defaultValues ?? value, value, count);
      const design = inPlace ? changedDesign(before, now) : now;
      const changes = specChanges(before, now);
      // An item brought over with, say, scores that don't add up can still have its packing
      // changed: in place, a figure is checked when it changes.
      const checks = (...fields: ReadonlyArray<keyof SpecDesignPatch>) =>
        !inPlace || fields.some((field) => field in design);
      const half = halfSize(value.length, value.width);
      if (checks("length16ths", "width16ths") && half !== undefined) {
        setFormError(`${half}.`);
        return;
      }
      const sheetDeckle = sixteenths(value.sheetDeckle);
      const sheetChop = sixteenths(value.sheetChop);
      if (
        checks("sheetDeckle16ths", "sheetChop16ths") &&
        (sheetDeckle === 0) !== (sheetChop === 0)
      ) {
        setFormError("Give the sheet size both a width and a length, or leave both blank.");
        return;
      }
      const dieWidth = sixteenths(value.dieWidth);
      const dieLength = sixteenths(value.dieLength);
      if (checks("dieWidth16ths", "dieLength16ths") && (dieWidth === 0) !== (dieLength === 0)) {
        setFormError("Give the finished size both a width and a length, or leave both blank.");
        return;
      }
      const millScores = parseScores(value.millScores) ?? [];
      const crossScores = parseScores(value.crossScores) ?? [];
      const blankWidth = sixteenths(value.blankWidth);
      const blankLength = sixteenths(value.blankLength);
      const sum = (parts: ReadonlyArray<number>) => parts.reduce((a, b) => a + b, 0);
      // Scores divide the blank: they add up to it (docs/functional 2.7, "Scores").
      if (
        checks("millScores16ths", "blankWidth16ths") &&
        millScores.length > 0 &&
        sum(millScores) !== blankWidth
      ) {
        setFormError(
          `The mill scores add up to ${sixteenthsText(sum(millScores)) || 0}", not the blank width of ${sixteenthsText(blankWidth) || 0}".`,
        );
        return;
      }
      if (
        checks("crossScores16ths", "blankLength16ths") &&
        crossScores.length > 0 &&
        sum(crossScores) !== blankLength
      ) {
        setFormError(
          `The cross scores add up to ${sixteenthsText(sum(crossScores)) || 0}", not the blank length of ${sixteenthsText(blankLength) || 0}".`,
        );
        return;
      }
      const second = (count ?? 0) >= 2;
      const blank2Width = second ? sixteenths(value.blank2Width) : 0;
      const blank2Length = second ? sixteenths(value.blank2Length) : 0;
      const scores2 = {
        mill: second ? (parseScores(value.component2MillScores) ?? []) : [],
        cross: second ? (parseScores(value.component2CrossScores) ?? []) : [],
      };
      if (
        checks("component2MillScores16ths", "blank2Width16ths") &&
        blank2Width > 0 &&
        scores2.mill.length > 0 &&
        sum(scores2.mill) !== blank2Width
      ) {
        setFormError(
          `Component 2's mill scores add up to ${sixteenthsText(sum(scores2.mill)) || 0}", not its blank width of ${sixteenthsText(blank2Width)}".`,
        );
        return;
      }
      if (
        checks("component2CrossScores16ths", "blank2Length16ths") &&
        blank2Length > 0 &&
        scores2.cross.length > 0 &&
        sum(scores2.cross) !== blank2Length
      ) {
        setFormError(
          `Component 2's cross scores add up to ${sixteenthsText(sum(scores2.cross)) || 0}", not its blank length of ${sixteenthsText(blank2Length)}".`,
        );
        return;
      }
      if (value.description.trim() === "" && spec.description.trim() !== "") {
        setFormError("Describe the product.");
        return;
      }
      if (inPlace && changes.all.length === 0) {
        onDone();
        return;
      }
      const why = reason.trim();
      const asks = spec.inUse.ordered && changes.asks.length > 0;
      if (asks && why === "") {
        setFormError(`Give a reason for changing its ${listChanges(changes.asks)}.`);
        return;
      }
      // The packing of a job not started follows the item too, and its sheet prints it.
      const following = changes.sheet.length > 0 ? spec.inUse.jobsToStart : [];
      if (asNewVersion.current) {
        const raised = await raise({
          payload: { specNo: spec.specNo, versionReason: why, seen, design },
          reactivityKeys: [specsKey],
        });
        if (Exit.isFailure(raised)) {
          edit.refused();
          setFormError(describeExit(raised));
          return;
        }
        toast.success(`${itemNumber(raised.value.specNo, raised.value.versionNo)} raised`, {
          description: `Pending, with the new ${listChanges(changes.all)}. ${itemNumber(spec.specNo, spec.versionNo)} is unchanged.`,
        });
        onDone();
        void navigate({ to: "/specs/$specNo", params: { specNo: spec.specNo }, search: {} });
        return;
      }
      const exit = await update({
        payload: {
          specNo: spec.specNo,
          versionNo: spec.versionNo,
          seen,
          ...(asks ? { reason: why } : {}),
          ...design,
        },
        reactivityKeys: [specsKey, productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          `Item ${itemNumber(spec.specNo, spec.versionNo)} saved`,
          following.length === 0
            ? {}
            : {
                description: `Job${following.length === 1 ? "" : "s"} ${listChanges(following.map(String))}, not started, ${following.length === 1 ? "follows" : "follow"} it. Print the job sheet again if it was printed.`,
              },
        );
        onDone();
        return;
      }
      edit.refused();
      setFormError(describeExit(exit));
    },
  });

  // Someone else's design comes into the form field by field where nothing was typed, and the
  // server refuses to save over one that hasn't.
  const edit = useSharedEdit({
    record: spec,
    valuesOf: (item) => ({ ...valuesOf(item), combination: combinationOf(item) }),
    values: { ...useStore(form.store, (s) => s.values), combination },
    onValues: ({ combination: theirs, ...changed }) => {
      if (theirs !== undefined) setCombination(null);
      for (const [name, value] of Object.entries(changed)) {
        // Quietly: a new size must not work out again the blank they saved with it.
        form.setFieldValue(name as keyof typeof changed, value as never, {
          dontRunListeners: true,
        });
      }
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
        JSON.stringify(value) !==
          JSON.stringify(form.options.defaultValues?.[name as keyof typeof s.values]),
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
  const sheetSetup = useSheetSizeSetup();
  const dieTrim16ths = sheetSetup?.dieTrim16ths ?? 16;
  const dies = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("listTooling"), () => toolingListAtom({ kind: "die" }))),
    () => null,
  );
  const grades = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("listSupplierMaterials"), () => supplierMaterialsAtom({}))),
    () => null,
  );
  const supplierOf = (supplierMaterialId: number | null) =>
    supplierMaterialId === null
      ? undefined
      : grades?.find((g) => g.id === supplierMaterialId)?.supplierCode;
  const quiet = { dontRunListeners: true } as const;
  // A die cut's trim set to none on a side shows 0, so it reads as set, not left blank.
  const setTrim = (trim: { readonly width16ths: number; readonly length16ths: number }) => {
    form.setFieldValue("trimDeckle", trimText(trim.width16ths), quiet);
    form.setFieldValue("trimChop", trimText(trim.length16ths), quiet);
  };
  const currentTrim = () => ({
    width16ths: sixteenths(form.getFieldValue("trimDeckle")),
    length16ths: sixteenths(form.getFieldValue("trimChop")),
  });
  /** A die-cut type sets the starting trim; the press sheet then follows the die or blank. */
  const applyDieCutType = (type: string) => {
    if (type === NOT_DIE_CUT) return;
    const sides = startingTrimSides(type as DieCutType);
    setTrim(trimFor(sides, sides === "both" ? currentTrim() : NO_TRIM, dieTrim16ths));
    form.setFieldValue("sheetManual", false, quiet);
  };
  const applyTrimSides = (sides: TrimSides) => {
    setTrim(trimFor(sides, currentTrim(), dieTrim16ths));
  };
  /** A die-cut item's press sheet typed in: the die size is the press sheet less trim. */
  const pressSheetTyped = () => {
    if (!cutsFromDie(form.getFieldValue("dieCutType"))) {
      form.setFieldValue("sheetManual", true);
      return;
    }
    const die = dieFromPressSheet(
      {
        width16ths: sixteenths(form.getFieldValue("sheetDeckle")),
        length16ths: sixteenths(form.getFieldValue("sheetChop")),
      },
      currentTrim(),
    );
    if (die === null) {
      form.setFieldValue("sheetManual", true);
      return;
    }
    form.setFieldValue("dieWidth", sixteenthsText(die.width16ths), quiet);
    form.setFieldValue("dieLength", sixteenthsText(die.length16ths), quiet);
    form.setFieldValue("sheetManual", false, quiet);
  };
  const dieFields = () => ({
    dieWidth: form.getFieldValue("dieWidth"),
    dieLength: form.getFieldValue("dieLength"),
    numberOutDeckle: form.getFieldValue("numberOutDeckle"),
    numberOutChop: form.getFieldValue("numberOutChop"),
    sheetManual: form.getFieldValue("sheetManual"),
    sheetDeckle: form.getFieldValue("sheetDeckle"),
    sheetChop: form.getFieldValue("sheetChop"),
  });
  /** What the form held before and after the last die named in it filled it in. */
  const dieFill = useRef<{
    readonly before: ReturnType<typeof dieFields>;
    readonly after: ReturnType<typeof dieFields>;
  } | null>(null);
  /** The die size when a number was typed before the die register had loaded. */
  const typedEarly = useRef<string | null>(null);
  const dieSize = () => `${form.getFieldValue("dieWidth")} x ${form.getFieldValue("dieLength")}`;
  /**
   * Fills in from the die number as it is typed. Typing X-12 passes X-1: what that die filled in
   * goes back once the number no longer names it, unless it was typed over since.
   */
  const fillFromDie = (number: string) => {
    typedEarly.current = dies === null ? dieSize() : null;
    if (dieFill.current !== null) {
      const { before, after } = dieFill.current;
      const now = dieFields();
      if (now.dieWidth === after.dieWidth && now.dieLength === after.dieLength) {
        form.setFieldValue("dieWidth", before.dieWidth, quiet);
        form.setFieldValue("dieLength", before.dieLength, quiet);
      }
      if (
        now.numberOutDeckle === after.numberOutDeckle &&
        now.numberOutChop === after.numberOutChop
      ) {
        form.setFieldValue("numberOutDeckle", before.numberOutDeckle, quiet);
        form.setFieldValue("numberOutChop", before.numberOutChop, quiet);
      }
      // A press sheet typed in was worked out again from the die.
      if (before.sheetManual !== after.sheetManual && now.sheetManual === after.sheetManual) {
        form.setFieldValue("sheetManual", before.sheetManual, quiet);
        form.setFieldValue("sheetDeckle", before.sheetDeckle, quiet);
        form.setFieldValue("sheetChop", before.sheetChop, quiet);
      }
    }
    const before = dieFields();
    takeDie(number);
    const after = dieFields();
    dieFill.current = JSON.stringify(before) === JSON.stringify(after) ? null : { before, after };
  };
  // The register has loaded: fill in from a number typed before it, unless a size was typed since.
  useEffect(() => {
    if (dies === null || typedEarly.current === null) return;
    if (typedEarly.current === dieSize()) fillFromDie(form.getFieldValue("dieRef"));
    typedEarly.current = null;
  });
  /** A die number that names a die in the register takes its die size and number up. */
  const takeDie = (number: string) => {
    const key = number.trim().toUpperCase();
    if (key === "" || dies === null) return;
    const die = dies.find((d) => d.number.toUpperCase() === key && d.condition !== "retired");
    if (!die) return;
    if (die.width16ths > 0 && die.length16ths > 0) {
      form.setFieldValue("dieWidth", sixteenthsText(die.width16ths), quiet);
      form.setFieldValue("dieLength", sixteenthsText(die.length16ths), quiet);
      if (cutsFromDie(form.getFieldValue("dieCutType"))) {
        form.setFieldValue("sheetManual", false, quiet);
      }
    }
    const up =
      (form.getFieldValue("numberOutDeckle") ?? 1) * (form.getFieldValue("numberOutChop") ?? 1);
    if (die.numberUp > 0 && die.numberUp !== up) {
      form.setFieldValue("numberOutDeckle", die.numberUp, quiet);
      form.setFieldValue("numberOutChop", 1, quiet);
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
    ...(spec.deliveryAddressId !== null && !addresses.some((a) => a.id === spec.deliveryAddressId)
      ? [{ value: String(spec.deliveryAddressId), label: `Address ${spec.deliveryAddressId}` }]
      : []),
  ];
  const contactOptions = [
    { value: NONE, label: "No contact" },
    ...contacts.map((c) => ({
      value: String(c.id),
      label: [c.forename, c.surname].filter(Boolean).join(" ") || c.email || `Contact ${c.id}`,
    })),
    ...(spec.contactId !== null && !contacts.some((c) => c.id === spec.contactId)
      ? [{ value: String(spec.contactId), label: `Contact ${spec.contactId}` }]
      : []),
  ];
  const codeOptions = (
    codes: ReadonlyArray<{ readonly code: string; readonly description: string }>,
    current: string | null,
  ) => [
    ...codes.map((c) => ({
      value: c.code,
      label: c.description ? `${c.code} · ${c.description}` : c.code,
    })),
    ...(current !== null && !codes.some((c) => c.code === current)
      ? [{ value: current, label: current }]
      : []),
  ];
  const pieceUnits = unitsOnce(units, spec.priceUnitCode).filter((u) =>
    isPieceUnit(priceUnitOf(u)),
  );
  const priceUnitOptions = [
    ...pieceUnits.map((u) => ({ value: u.code, label: unitChoice(u) })),
    ...(pieceUnits.some((u) => u.code === spec.priceUnitCode)
      ? []
      : [{ value: spec.priceUnitCode as string, label: unitChoice(spec.priceUnitCode) }]),
  ];
  const palletOptions = [
    { value: NONE, label: "No pallet type" },
    ...palletTypes.map((p) => ({
      value: p.code,
      label: p.description ? `${p.code} · ${p.description}` : p.code,
    })),
    ...(spec.palletTypeCode && !palletTypes.some((p) => p.code === spec.palletTypeCode)
      ? [{ value: spec.palletTypeCode, label: spec.palletTypeCode }]
      : []),
  ];

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        form.handleSubmit();
      }}
      className={WIDE_FORM}
    >
      <WideFormBody className="min-[106rem]:grid-cols-4">
        <FormColumn>
          <FormSection title="Product" help={HELP.product}>
            <form.AppField name="description">
              {(f) => <f.TextField label="Description" />}
            </form.AppField>
            <div className={PAIRS}>
              <form.AppField name="customerRef">
                {(f) => <f.TextField label={CUSTOMER_REF_LABEL} placeholder="e.g. BOX32" />}
              </form.AppField>
              <form.AppField name="altRef">{(f) => <f.TextField label="Alt ref" />}</form.AppField>
            </div>
            <div className={PAIRS}>
              <form.AppField name="classificationCode">
                {(f) => (
                  <f.SelectField
                    label="Classification"
                    options={[
                      { value: NONE, label: "None" },
                      ...codeOptions(classifications, spec.classificationCode),
                    ]}
                  />
                )}
              </form.AppField>
              <form.AppField name="priceUnitCode">
                {(f) => <f.SelectField label="Selling price unit" options={priceUnitOptions} />}
              </form.AppField>
            </div>
            <div className={PAIRS}>
              <form.AppField name="deliveryAddressId">
                {(f) => <f.SelectField label="Deliver to" options={addressOptions} />}
              </form.AppField>
              <form.AppField name="contactId">
                {(f) => <f.SelectField label="Contact" options={contactOptions} />}
              </form.AppField>
            </div>
          </FormSection>

          <FormSection title="Style and size" help={HELP.size}>
            <form.AppField name="styleId">
              {(f) => <f.SelectField label="Style and flute" options={styleOptions} />}
            </form.AppField>
            <div className={THIRDS}>
              <form.AppField name="length">
                {(f) => <f.TextField label="Length (in)" placeholder="18.3125" />}
              </form.AppField>
              <form.AppField name="width">
                {(f) => <f.TextField label="Width (in)" placeholder="12.5" />}
              </form.AppField>
              <form.AppField name="depth">
                {(f) => <f.TextField label="Depth (in)" placeholder="10.5" />}
              </form.AppField>
            </div>
            <div className={THIRDS}>
              <form.AppField name="joint">
                {(f) => (
                  <f.SelectField
                    label="Joint"
                    options={Object.entries(jointLabel).map(([value, label]) => ({ value, label }))}
                  />
                )}
              </form.AppField>
              <form.AppField name="closure">
                {(f) => (
                  <f.SelectField
                    label="Closure"
                    options={Object.entries(closureLabel).map(([value, label]) => ({
                      value,
                      label,
                    }))}
                  />
                )}
              </form.AppField>
              <form.AppField name="glueFlap">
                {(f) => <f.TextField label="Glue flap (in)" />}
              </form.AppField>
            </div>
          </FormSection>

          <FormSection title="Board">
            <form.Subscribe
              selector={(s) =>
                [
                  s.values.boardSource,
                  s.values.supplierMaterialId,
                  s.values.stockBoardPartId,
                ] as const
              }
            >
              {([source, supplierMaterialId, stockBoardPartId]) => (
                <>
                  <SpecBoardPicker
                    value={{ source: source as BoardSource, supplierMaterialId, stockBoardPartId }}
                    onChange={(next) => {
                      form.setFieldValue("boardSource", next.source);
                      form.setFieldValue("supplierMaterialId", next.supplierMaterialId);
                      form.setFieldValue("stockBoardPartId", next.stockBoardPartId);
                    }}
                  />
                  <SpecBoardCombination
                    board={{ source: source as BoardSource, supplierMaterialId, stockBoardPartId }}
                    savedBoard={{
                      source:
                        spec.stockBoardPartId !== null
                          ? "stock"
                          : spec.supplierMaterialId !== null
                            ? "mill"
                            : "none",
                      supplierMaterialId: spec.supplierMaterialId,
                      stockBoardPartId: spec.stockBoardPartId,
                    }}
                    savedGradeCombination={spec.gradeBoardCombination}
                    value={combination}
                    onChange={setCombination}
                  />
                </>
              )}
            </form.Subscribe>
          </FormSection>
          <FormSection title="Supply" help={HELP.supply}>
            <form.AppField name="boughtIn">
              {(f) => <f.CheckboxField label="Bought in" />}
            </form.AppField>
            <form.Subscribe selector={(s) => s.values.boughtIn}>
              {(boughtIn) =>
                boughtIn && (
                  <form.AppField name="boughtInType">
                    {(f) => (
                      <f.SelectField
                        label="Delivered"
                        options={[
                          { value: "receive_to_stock", label: "To us, into stock" },
                          {
                            value: "supplier_despatch",
                            label: "By the supplier, to the customer",
                          },
                        ]}
                      />
                    )}
                  </form.AppField>
                )
              }
            </form.Subscribe>
          </FormSection>
          <FormSection title="Print">
            <form.AppField name="printed">
              {(f) => <f.CheckboxField label="Printed" />}
            </form.AppField>
            <div className={PAIRS}>
              <form.AppField name="printMethod">
                {(f) => (
                  <f.SelectField
                    label="Print method"
                    options={[
                      { value: NONE, label: "Not set" },
                      ...Object.entries(printLabel).map(([value, label]) => ({ value, label })),
                    ]}
                  />
                )}
              </form.AppField>
              <form.AppField name="printRef">
                {(f) => <f.TextField label="Plate / artwork ref" />}
              </form.AppField>
              <form.AppField name="colours">
                {(f) => <f.TextField label="Colours" placeholder="Up to 6: Black, PMS 186" />}
              </form.AppField>
              <form.AppField name="handHoles">
                {(f) => (
                  <f.SelectField
                    label="Hand holes"
                    options={Object.entries(handHolesLabel).map(([value, label]) => ({
                      value,
                      label,
                    }))}
                  />
                )}
              </form.AppField>
            </div>
          </FormSection>
        </FormColumn>
        <FormColumn>
          <FormSection title="Blank" help={HELP.blank}>
            <form.Subscribe selector={(st) => st.values}>
              {(values) => (
                <BlankSync
                  values={values}
                  calc={calcOf(values)}
                  held={inPlace}
                  set={(name, value) =>
                    form.setFieldValue(name, value as never, { dontRunListeners: true })
                  }
                />
              )}
            </form.Subscribe>
            <form.Subscribe
              selector={(st) =>
                [
                  st.values.blankManual === true,
                  calcOf(st.values)?.blank?.width16ths ?? null,
                  calcOf(st.values)?.blank?.length16ths ?? null,
                  st.values.blankWidth,
                  st.values.blankLength,
                  st.values.millScores,
                  st.values.crossScores,
                ] as const
              }
            >
              {([manual, calcWidth, calcLength, width, length, mill, cross]) => (
                <>
                  <CalcState
                    what="Blank"
                    manual={manual}
                    available={calcWidth !== null && calcLength !== null}
                    note="Keyed: the style does not work the blank out from the sizes."
                    manualNote={
                      calcWidth !== null && calcLength !== null
                        ? manualSheetSizeNote(calcWidth, calcLength)
                        : undefined
                    }
                    resetLabel="Reset to calculated"
                    onRecalculate={() => {
                      form.setFieldValue("blankManual", false, { dontRunListeners: true });
                      setSizeLocked(true);
                    }}
                  />
                  <BlankDrawing
                    dense
                    width16ths={sixteenths(width)}
                    length16ths={sixteenths(length)}
                    mill={partsOf(mill)}
                    cross={partsOf(cross)}
                  />
                  {manual && (
                    <ScoresOffBlank
                      mill={mill}
                      cross={cross}
                      width16ths={sixteenths(width)}
                      length16ths={sixteenths(length)}
                    />
                  )}
                </>
              )}
            </form.Subscribe>
            <SheetSizeLock
              locked={sizeLocked}
              onUnlock={() => setSizeLocked(false)}
              onLock={() => setSizeLocked(true)}
            />
            <div className={PAIRS}>
              <form.AppField
                name="blankWidth"
                listeners={{ onChange: () => form.setFieldValue("blankManual", true) }}
              >
                {(f) => <f.TextField label="Blank width (in)" readOnly={sizeLocked} />}
              </form.AppField>
              <form.AppField
                name="blankLength"
                listeners={{ onChange: () => form.setFieldValue("blankManual", true) }}
              >
                {(f) => <f.TextField label="Blank length (in)" readOnly={sizeLocked} />}
              </form.AppField>
            </div>
            <form.Subscribe
              selector={(st) =>
                [
                  st.values.scoresManual === true || st.values.blankManual === true,
                  st.values.blankManual === true,
                  calcOf(st.values)?.scores != null,
                ] as const
              }
            >
              {([manual, blankManual, available]) => (
                <CalcState
                  what="Scores"
                  manual={manual}
                  available={available}
                  note="Keyed: the style does not work the scores out."
                  onRecalculate={() => {
                    if (blankManual) {
                      form.setFieldValue("blankManual", false, { dontRunListeners: true });
                    }
                    form.setFieldValue("scoresManual", false, { dontRunListeners: true });
                  }}
                />
              )}
            </form.Subscribe>
            <div className="grid gap-3 @[24rem]:grid-cols-2">
              <form.Field
                name="millScores"
                listeners={{ onChange: () => form.setFieldValue("scoresManual", true) }}
              >
                {(f) => (
                  <form.Subscribe selector={(st) => st.values.blankWidth}>
                    {(width) => (
                      <ScoreListEditor
                        dense
                        id="mill-scores"
                        label="Mill scores"
                        rows={f.state.value}
                        onChange={f.handleChange}
                        blank16ths={sixteenths(width)}
                        blankLabel="blank width"
                        error={fieldError(f.state.meta.errors)}
                      />
                    )}
                  </form.Subscribe>
                )}
              </form.Field>
              <form.Field
                name="crossScores"
                listeners={{ onChange: () => form.setFieldValue("scoresManual", true) }}
              >
                {(f) => (
                  <form.Subscribe selector={(st) => st.values.blankLength}>
                    {(length) => (
                      <ScoreListEditor
                        dense
                        id="cross-scores"
                        label="Cross scores"
                        rows={f.state.value}
                        onChange={f.handleChange}
                        blank16ths={sixteenths(length)}
                        blankLabel="blank length"
                        error={fieldError(f.state.meta.errors)}
                      />
                    )}
                  </form.Subscribe>
                )}
              </form.Field>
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
                  components.slice(1, 3).map((component) => {
                    const n = component.componentNo;
                    const title = `Component ${n}${component.description ? ` · ${component.description}` : ""}`;
                    return n === 2 ? (
                      <FormSection key={n} title={title}>
                        <div className={PAIRS}>
                          <form.AppField name="blank2Width">
                            {(f) => <f.TextField label="Component 2 blank width (in)" />}
                          </form.AppField>
                          <form.AppField name="blank2Length">
                            {(f) => <f.TextField label="Component 2 blank length (in)" />}
                          </form.AppField>
                          <form.AppField name="numberOutDeckle2">
                            {(f) => (
                              <f.NumberField
                                label="Component 2 number out across"
                                min={1}
                                step={1}
                              />
                            )}
                          </form.AppField>
                          <form.AppField name="numberOutChop2">
                            {(f) => (
                              <f.NumberField
                                label="Component 2 number out along"
                                min={1}
                                step={1}
                              />
                            )}
                          </form.AppField>
                        </div>
                        <form.Field name="component2MillScores">
                          {(f) => (
                            <form.Subscribe selector={(st) => st.values.blank2Width}>
                              {(blank) => (
                                <ScoreListEditor
                                  dense
                                  id="component2MillScores"
                                  label="Component 2 mill scores"
                                  rows={f.state.value}
                                  onChange={f.handleChange}
                                  blank16ths={sixteenths(blank)}
                                  blankLabel="blank width"
                                  error={fieldError(f.state.meta.errors)}
                                />
                              )}
                            </form.Subscribe>
                          )}
                        </form.Field>
                        <form.Field name="component2CrossScores">
                          {(f) => (
                            <form.Subscribe selector={(st) => st.values.blank2Length}>
                              {(blank) => (
                                <ScoreListEditor
                                  dense
                                  id="component2CrossScores"
                                  label="Component 2 cross scores"
                                  rows={f.state.value}
                                  onChange={f.handleChange}
                                  blank16ths={sixteenths(blank)}
                                  blankLabel="blank length"
                                  error={fieldError(f.state.meta.errors)}
                                />
                              )}
                            </form.Subscribe>
                          )}
                        </form.Field>
                      </FormSection>
                    ) : (
                      <FormSection key={n} title={title}>
                        <form.Field name="component3MillScores">
                          {(f) => (
                            <ScoreListEditor
                              dense
                              id="component3MillScores"
                              label="Component 3 mill scores"
                              rows={f.state.value}
                              onChange={f.handleChange}
                              blank16ths={0}
                              blankLabel="blank"
                              error={fieldError(f.state.meta.errors)}
                            />
                          )}
                        </form.Field>
                        <form.Field name="component3CrossScores">
                          {(f) => (
                            <ScoreListEditor
                              dense
                              id="component3CrossScores"
                              label="Component 3 cross scores"
                              rows={f.state.value}
                              onChange={f.handleChange}
                              blank16ths={0}
                              blankLabel="blank"
                              error={fieldError(f.state.meta.errors)}
                            />
                          )}
                        </form.Field>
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
              <form.AppField
                name="dieCutType"
                listeners={{ onChange: ({ value }) => applyDieCutType(value) }}
              >
                {(f) => (
                  <f.SelectField
                    label="Die cut"
                    options={[
                      { value: NOT_DIE_CUT, label: "Not die cut" },
                      ...Object.entries(dieCutTypeLabel).map(([value, label]) => ({
                        value,
                        label,
                      })),
                    ]}
                  />
                )}
              </form.AppField>
              <form.AppField
                name="dieRef"
                listeners={{ onChange: ({ value }) => fillFromDie(value) }}
              >
                {(f) => <f.TextField label="Die number" />}
              </form.AppField>
            </div>
            <form.Subscribe selector={(st) => st.values.dieCutType}>
              {(type) =>
                cutsFromDie(type) && (
                  <div className={PAIRS}>
                    <form.AppField
                      name="dieWidth"
                      listeners={{ onChange: () => form.setFieldValue("sheetManual", false) }}
                    >
                      {(f) => <f.TextField label="Finished size width (in)" />}
                    </form.AppField>
                    <form.AppField
                      name="dieLength"
                      listeners={{ onChange: () => form.setFieldValue("sheetManual", false) }}
                    >
                      {(f) => <f.TextField label="Finished size length (in)" />}
                    </form.AppField>
                  </div>
                )
              }
            </form.Subscribe>
            <div className={PAIRS}>
              <form.AppField name="numberOutDeckle">
                {(f) => <f.NumberField label="Number out across" min={1} step={1} />}
              </form.AppField>
              <form.AppField name="numberOutChop">
                {(f) => <f.NumberField label="Number out along" min={1} step={1} />}
              </form.AppField>
            </div>
            <form.Subscribe
              selector={(st) =>
                [st.values.dieCutType, st.values.trimDeckle, st.values.trimChop] as const
              }
            >
              {([type, width, length]) =>
                cutsFromDie(type) && (
                  <TrimSidesPicker
                    value={trimSidesOf({
                      width16ths: sixteenths(width),
                      length16ths: sixteenths(length),
                    })}
                    onChange={applyTrimSides}
                  />
                )
              }
            </form.Subscribe>
            <div className={PAIRS}>
              <form.AppField name="trimDeckle">
                {(f) => <f.TextField label="Width trim (in)" />}
              </form.AppField>
              <form.AppField name="trimChop">
                {(f) => <f.TextField label="Length trim (in)" />}
              </form.AppField>
            </div>
            <form.Subscribe selector={(st) => st.values}>
              {(values) => {
                const calc = sheetCalcOf(values);
                return (
                  <CalcState
                    what="Sheet size"
                    manual={values.sheetManual === true}
                    available={calc.kind !== "none"}
                    note="Worked out once the blank or the die has a size."
                    onRecalculate={() =>
                      form.setFieldValue("sheetManual", false, { dontRunListeners: true })
                    }
                  />
                );
              }}
            </form.Subscribe>
            <div className={PAIRS}>
              <form.AppField name="sheetDeckle" listeners={{ onChange: () => pressSheetTyped() }}>
                {(f) => <f.TextField label="Sheet size width (in)" />}
              </form.AppField>
              <form.AppField name="sheetChop" listeners={{ onChange: () => pressSheetTyped() }}>
                {(f) => <f.TextField label="Sheet size length (in)" />}
              </form.AppField>
            </div>
            <form.Subscribe selector={(st) => st.values}>
              {(values) => <SheetFollows values={values} />}
            </form.Subscribe>
            <form.Subscribe selector={(st) => st.values}>
              {(values) => {
                const typed = {
                  deckle: sixteenths(values.sheetDeckle),
                  chop: sixteenths(values.sheetChop),
                };
                const calc = sheetCalcOf(values);
                const recorded = typed.deckle > 0 && typed.chop > 0;
                const sheet = {
                  blankWidth16ths: sixteenths(values.blankWidth),
                  blankLength16ths: sixteenths(values.blankLength),
                  sheetDeckle16ths: recorded
                    ? typed.deckle
                    : calc.kind === "blank"
                      ? calc.deckle16ths
                      : 0,
                  sheetChop16ths: recorded
                    ? typed.chop
                    : calc.kind === "blank"
                      ? calc.chop16ths
                      : 0,
                  numberOutDeckle: Math.max(1, values.numberOutDeckle ?? 1),
                  numberOutChop: Math.max(1, values.numberOutChop ?? 1),
                };
                const over = firstSheetOver({
                  ...spec,
                  ...sheet,
                  dieWidth16ths: sixteenths(values.dieWidth),
                  dieLength16ths: sixteenths(values.dieLength),
                });
                return (
                  <ProductionSheetPlanner
                    quantity={spec.qtyBreaks[0]?.quantity ?? 1000}
                    sheet={{ ...sheet, onStockBoard: calc.kind === "stock" }}
                    over={over}
                    partition={spec.partitionPieces !== null}
                    onApply={(layout) => {
                      const quiet = { dontRunListeners: true } as const;
                      form.setFieldValue("sheetManual", true, quiet);
                      form.setFieldValue(
                        "sheetDeckle",
                        sixteenthsText(layout.sheetDeckle16ths),
                        quiet,
                      );
                      form.setFieldValue("sheetChop", sixteenthsText(layout.sheetChop16ths), quiet);
                      form.setFieldValue("numberOutDeckle", layout.numberOutDeckle, quiet);
                      form.setFieldValue("numberOutChop", layout.numberOutChop, quiet);
                      form.setFieldValue(
                        "trimDeckle",
                        sixteenthsText(layout.trimDeckle16ths),
                        quiet,
                      );
                      form.setFieldValue("trimChop", sixteenthsText(layout.trimChop16ths), quiet);
                      if (layout.stockSize !== null) {
                        form.setFieldValue("sheetCustom", !layout.stockSize, quiet);
                      }
                    }}
                  />
                );
              }}
            </form.Subscribe>
            <form.AppField name="sheetCustom">
              {(f) => <f.CheckboxField label="Custom sheet size" />}
            </form.AppField>
            <form.Subscribe selector={(st) => st.values}>
              {(values) => {
                if (values.boardSource === "stock") return null;
                const typed = {
                  width16ths: sixteenths(values.sheetDeckle),
                  length16ths: sixteenths(values.sheetChop),
                };
                const calc = sheetCalcOf(values);
                const press =
                  typed.width16ths > 0 && typed.length16ths > 0
                    ? typed
                    : calc.kind === "blank"
                      ? { width16ths: calc.deckle16ths, length16ths: calc.chop16ths }
                      : null;
                return (
                  <div className="grid gap-3">
                    <div className={PAIRS}>
                      <form.AppField name="orderAcross">
                        {(f) => (
                          <f.NumberField label="Press sheets across" min={1} max={20} step={1} />
                        )}
                      </form.AppField>
                      <form.AppField name="orderAlong">
                        {(f) => (
                          <f.NumberField label="Press sheets along" min={1} max={20} step={1} />
                        )}
                      </form.AppField>
                      <form.AppField name="orderTrimWidth">
                        {(f) => <f.TextField label="Cut-down trim, width (in)" />}
                      </form.AppField>
                      <form.AppField name="orderTrimLength">
                        {(f) => <f.TextField label="Cut-down trim, length (in)" />}
                      </form.AppField>
                    </div>
                    <OrderSheetPanel
                      press={press}
                      layout={{
                        across: Math.max(1, values.orderAcross ?? 1),
                        along: Math.max(1, values.orderAlong ?? 1),
                        trimWidth16ths: sixteenths(values.orderTrimWidth),
                        trimLength16ths: sixteenths(values.orderTrimLength),
                      }}
                      onLayout={({ across, along }) => {
                        form.setFieldValue("orderAcross", across);
                        form.setFieldValue("orderAlong", along);
                      }}
                      numberUp={Math.max(
                        1,
                        (values.numberOutDeckle ?? 1) * (values.numberOutChop ?? 1),
                      )}
                      quantity={spec.qtyBreaks[0]?.quantity ?? 1000}
                      supplierCode={
                        values.boardSource === "mill"
                          ? (supplierOf(values.supplierMaterialId) ?? null)
                          : null
                      }
                    />
                  </div>
                );
              }}
            </form.Subscribe>
          </FormSection>
        </FormColumn>
        <FormColumn className="xl:col-span-3 xl:grid-cols-3 min-[106rem]:col-span-1 min-[106rem]:grid-cols-1">
          <FormSection title="Packing" help={HELP.packing}>
            <div className={PAIRS}>
              <form.AppField name="palletTypeCode">
                {(f) => <f.SelectField label="Pallet type" options={palletOptions} />}
              </form.AppField>
              <form.AppField name="palletQty">
                {(f) => <f.NumberField label="Quantity per pallet" min={0} step={1} />}
              </form.AppField>
            </div>
            <div className={THIRDS}>
              <form.AppField name="bundleQty">
                {(f) => <f.NumberField label="Quantity per bundle" min={0} step={1} />}
              </form.AppField>
              <form.AppField name="labelsPerPallet">
                {(f) => <f.NumberField label="Labels per pallet" min={0} step={1} />}
              </form.AppField>
              <form.AppField name="straps">
                {(f) => <f.NumberField label="Straps" min={0} step={1} />}
              </form.AppField>
            </div>
            <div className={PAIRS}>
              <form.AppField name="maxPalletHeight">
                {(f) => <f.TextField label="Max pallet height (in)" placeholder="48" />}
              </form.AppField>
              <form.AppField name="shroud">
                {(f) => (
                  <f.SelectField
                    label="Shroud"
                    options={Object.entries(shroudLabel).map(([value, label]) => ({
                      value,
                      label,
                    }))}
                  />
                )}
              </form.AppField>
              <form.AppField name="palletQtyFixed">
                {(f) => <f.CheckboxField label="Fixed pallet quantity" />}
              </form.AppField>
              <form.AppField name="bundled">
                {(f) => <f.CheckboxField label="Bundled" />}
              </form.AppField>
              <form.AppField name="overhang">
                {(f) => <f.CheckboxField label="Overhang allowed" />}
              </form.AppField>
              <form.AppField name="shrinkWrap">
                {(f) => <f.CheckboxField label="Shrink wrap" />}
              </form.AppField>
            </div>
          </FormSection>

          <div className="min-w-0 xl:col-span-2 min-[106rem]:col-span-1">
            <FormSection title="Notes">
              <div className="grid gap-x-7 gap-y-2.5 compact:gap-y-2 @[40rem]:grid-cols-2">
                <form.AppField name="jobNotes">
                  {(f) => (
                    <f.TextareaField
                      label="Job notes"
                      description="Printed on every job sheet: keep them short, for the floor."
                    />
                  )}
                </form.AppField>
                <form.AppField name="specialRequirements">
                  {(f) => (
                    <f.TextareaField
                      label="Special requirements"
                      description="Printed on the job sheet."
                    />
                  )}
                </form.AppField>
                <form.AppField name="internalNotes">
                  {(f) => (
                    <f.TextareaField
                      label="Internal notes"
                      description="For the office, never printed. A converted quote's details go here."
                    />
                  )}
                </form.AppField>
                <form.AppField name="externalNotes">
                  {(f) => (
                    <f.TextareaField
                      label="Notes for the customer"
                      description="Shown on the quotation."
                    />
                  )}
                </form.AppField>
              </div>
            </FormSection>
          </div>
        </FormColumn>
      </WideFormBody>
      {spec.inUse.ordered && (
        <form.Subscribe selector={(st) => st.values}>
          {(values) => {
            const count = componentCount.current;
            const changes = specChanges(
              designBefore(spec, form.options.defaultValues ?? values, values, count),
              designOf(spec, values, combination, count),
            );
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
          (edit.notice || formError) && (
            <div className="grid gap-2">
              {edit.notice}
              <Refusal message={formError} plain />
            </div>
          )
        }
      >
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </WideFormFooter>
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
  readonly onCount: (count: number | null) => void;
  readonly children: (components: ReadonlyArray<StyleComponent>) => ReactNode;
}) {
  if (styleId === null) return <NoComponents onCount={onCount} />;
  return <LoadedComponents styleId={styleId} onCount={onCount} render={children} />;
}

function NoComponents({ onCount }: { readonly onCount: (count: number) => void }) {
  useEffect(() => onCount(0), [onCount]);
  return null;
}

function LoadedComponents({
  styleId,
  onCount,
  render,
}: {
  readonly styleId: number;
  readonly onCount: (count: number | null) => void;
  readonly render: (components: ReadonlyArray<StyleComponent>) => ReactNode;
}) {
  const result = useAtomValue(styleAtom(styleId));
  const loaded = AsyncResult.isSuccess(result);
  const components = loaded ? result.value.components : [];
  useEffect(() => onCount(loaded ? components.length : null), [onCount, loaded, components.length]);
  return <>{render(components)}</>;
}

/** The first message of a field's errors (strings or Standard Schema issues). */
const fieldError = (errors: ReadonlyArray<unknown>): string | undefined => {
  for (const e of errors) {
    if (typeof e === "string") return e;
    if (e && typeof e === "object" && "message" in e) return String(e.message);
  }
  return undefined;
};

/** What the blank is worked out from. */
interface BlankInputs {
  readonly styleId: string;
  readonly length: string;
  readonly width: string;
  readonly depth: string;
  readonly glueFlap: string;
}

/** The form values the blank, scores and sheet are kept in step with. */
interface BlankValues extends BlankInputs {
  readonly blankWidth: string;
  readonly blankLength: string;
  readonly millScores: ReadonlyArray<string>;
  readonly crossScores: ReadonlyArray<string>;
  readonly numberOutDeckle: number | undefined;
  readonly numberOutChop: number | undefined;
  readonly trimDeckle: string;
  readonly trimChop: string;
  readonly dieCutType: string;
  readonly dieWidth: string;
  readonly dieLength: string;
  readonly sheetDeckle: string;
  readonly sheetChop: string;
  readonly boardSource: string;
  readonly blankManual: boolean | null;
  readonly scoresManual: boolean | null;
  readonly sheetManual: boolean | null;
}

/** Only what the blank, scores and sheet come from, out of the whole form's values. */
const blankValuesOf = (v: BlankValues): BlankValues => ({
  styleId: v.styleId,
  length: v.length,
  width: v.width,
  depth: v.depth,
  glueFlap: v.glueFlap,
  blankWidth: v.blankWidth,
  blankLength: v.blankLength,
  millScores: v.millScores,
  crossScores: v.crossScores,
  numberOutDeckle: v.numberOutDeckle,
  numberOutChop: v.numberOutChop,
  trimDeckle: v.trimDeckle,
  trimChop: v.trimChop,
  dieCutType: v.dieCutType,
  dieWidth: v.dieWidth,
  dieLength: v.dieLength,
  sheetDeckle: v.sheetDeckle,
  sheetChop: v.sheetChop,
  boardSource: v.boardSource,
  blankManual: v.blankManual,
  scoresManual: v.scoresManual,
  sheetManual: v.sheetManual,
});

type Settable =
  | "blankWidth"
  | "blankLength"
  | "millScores"
  | "crossScores"
  | "sheetDeckle"
  | "sheetChop"
  | "blankManual"
  | "scoresManual"
  | "sheetManual";

/**
 * The press sheet worked out: a full or partial die cut with a die size runs on the die size
 * plus trim (Trello card 101); otherwise, as the job sheet does without one, the blank times
 * the number out plus trim (a box with die-cut features has no trim, so runs on its blank). An
 * item cut from stock board runs on the stock board's sheet (its sizes left blank).
 */
type SheetCalc =
  | { readonly kind: "stock" }
  | { readonly kind: "blank"; readonly deckle16ths: number; readonly chop16ths: number }
  | { readonly kind: "none" };

const sheetCalcOf = (v: BlankValues): SheetCalc => {
  if (v.boardSource === "stock") return { kind: "stock" };
  const dieW = sixteenths(v.dieWidth);
  const dieL = sixteenths(v.dieLength);
  if (cutsFromDie(v.dieCutType) && dieW > 0 && dieL > 0) {
    return {
      kind: "blank",
      deckle16ths: dieW + sixteenths(v.trimDeckle),
      chop16ths: dieL + sixteenths(v.trimChop),
    };
  }
  const w = sixteenths(v.blankWidth);
  const l = sixteenths(v.blankLength);
  if (!(w > 0 && l > 0)) return { kind: "none" };
  return {
    kind: "blank",
    deckle16ths: w * Math.max(1, v.numberOutDeckle ?? 1) + sixteenths(v.trimDeckle),
    chop16ths: l * Math.max(1, v.numberOutChop ?? 1) + sixteenths(v.trimChop),
  };
};

const sameScores = (rows: ReadonlyArray<string>, parts: ReadonlyArray<number>) => {
  const typed = parseScores(rows);
  return (
    typed !== undefined && typed.length === parts.length && typed.every((p, i) => p === parts[i])
  );
};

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
  set: write,
}: {
  readonly values: BlankValues;
  readonly calc: SpecBlankCalc | null;
  readonly held: boolean;
  readonly set: (name: Settable, value: unknown) => void;
}) {
  const values = blankValuesOf(all);
  const sheet = sheetCalcOf(values);
  const key = JSON.stringify([values, calc, sheet]);
  // What the item had when the sheet opened: an item with no blank yet takes the calculation.
  const initial = useRef(values);
  const noBlank =
    sixteenths(initial.current.blankWidth) === 0 && sixteenths(initial.current.blankLength) === 0;
  const noScores =
    initial.current.millScores.length === 0 && initial.current.crossScores.length === 0;
  // The values as the item had them, with the flags still null set as this worked them out.
  const settled = useRef(values);
  const moved = useRef(false);
  const set = (name: Settable, value: unknown) => {
    settled.current = { ...settled.current, [name]: value };
    write(name, value);
  };
  useEffect(() => {
    if (JSON.stringify(values) !== JSON.stringify(settled.current)) moved.current = true;
    if (calc === null) return;
    const still = held && !moved.current;
    const blank = calc.blank;
    // What the last style or size gave, worked out and not typed, is no longer this box's.
    const restyled = values.styleId !== initial.current.styleId;
    const unsized = !(sixteenths(values.length) > 0 && sixteenths(values.width) > 0);
    if (
      !still &&
      blank === null &&
      values.blankManual === false &&
      (restyled || unsized) &&
      (values.blankWidth !== "" || values.blankLength !== "")
    ) {
      set("blankWidth", "");
      set("blankLength", "");
      return;
    }
    if (
      !still &&
      calc.scores === null &&
      values.scoresManual === false &&
      (restyled || unsized) &&
      values.millScores.length + values.crossScores.length > 0
    ) {
      set("millScores", []);
      set("crossScores", []);
      return;
    }
    if (blank) {
      const same =
        sixteenths(values.blankWidth) === blank.width16ths &&
        sixteenths(values.blankLength) === blank.length16ths;
      if (values.blankManual === null) {
        set("blankManual", !(same || noBlank));
        return;
      }
      if (!still && values.blankManual === false && !same) {
        set("blankWidth", sixteenthsText(blank.width16ths));
        set("blankLength", sixteenthsText(blank.length16ths));
        return;
      }
    }
    const scores = calc.scores;
    if (scores) {
      const same =
        sameScores(values.millScores, scores.mill) && sameScores(values.crossScores, scores.cross);
      if (values.scoresManual === null) {
        set("scoresManual", !(same || (noBlank && noScores)));
        return;
      }
      // Calculated scores add up to the calculated blank, so they wait while it is typed over.
      if (!still && values.scoresManual === false && values.blankManual !== true && !same) {
        set("millScores", scores.mill.map(sixteenthsText));
        set("crossScores", scores.cross.map(sixteenthsText));
        return;
      }
    }
    const deckle = sixteenths(values.sheetDeckle);
    const chop = sixteenths(values.sheetChop);
    // No sheet recorded: the job already runs on the worked-out one, so nothing is written,
    // except a die cut's press sheet, which the job sheet could not work out the same way: the
    // die size plus trim, or a box with die-cut features' blank (Trello card 101).
    const none = deckle === 0 && chop === 0;
    if (sheet.kind === "none") return;
    const recorded =
      (cutsFromDie(values.dieCutType) &&
        sixteenths(values.dieWidth) > 0 &&
        sixteenths(values.dieLength) > 0) ||
      values.dieCutType === "features";
    const want = sheet.kind === "blank" ? sheet : { deckle16ths: 0, chop16ths: 0 };
    const matches = deckle === want.deckle16ths && chop === want.chop16ths;
    const same = (none && !recorded) || matches;
    if (values.sheetManual === null) {
      set("sheetManual", !(none || matches));
      return;
    }
    if (!still && values.sheetManual === false && !same) {
      set("sheetDeckle", sixteenthsText(want.deckle16ths));
      set("sheetChop", sixteenthsText(want.chop16ths));
    }
  }, [key]);
  return null;
}

/** With no press sheet recorded: the sheet the job runs on. */
function SheetFollows({ values }: { readonly values: BlankValues }) {
  const sheet = useMemo(() => sheetCalcOf(values), [values]);
  if (sixteenths(values.sheetDeckle) > 0 || sixteenths(values.sheetChop) > 0) return null;
  if (sheet.kind === "none") return null;
  return (
    <p className="text-muted-foreground text-xs" data-testid="sheet-follows">
      {sheet.kind === "stock"
        ? "No sheet recorded: the job runs on the stock board's sheet."
        : `No sheet recorded: the job runs on ${formatSixteenths(sheet.deckle16ths)} × ${formatSixteenths(sheet.chop16ths)}, ${cutsFromDie(values.dieCutType) && sixteenths(values.dieWidth) > 0 ? "the finished size plus trim" : "the blank times the number out plus trim"}.`}
    </p>
  );
}
