import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  CustomerCode,
  SpecBoughtInType,
  SpecClosure,
  SpecDetail,
  SpecHandHoles,
  SpecJoint,
  SpecPrintMethod,
  SpecShroud,
  StyleComponent,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { QUOTE_ENGINES, type SpecBlankCalc, specBlankOf } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PencilIcon } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { NONE } from "@/components/estimating/dialog-parts";
import { useAppForm } from "@/components/form";
import { useQuotingContextFor, useQuotingSetup } from "@/components/quotes/use-quoting";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { CUSTOMER_REF_HINT, CUSTOMER_REF_LABEL } from "@/lib/customer-ref";
import { describeExit } from "@/lib/errors";
import { contactsAtom, deliveryAddressesAtom } from "@/rpc/customers";
import { styleAtom, stylesAtom } from "@/rpc/estimating";
import {
  classificationsAtom,
  palletTypesAtom,
  specsKey,
  updateSpecVersionMutation,
} from "@/rpc/specs";
import { unitCodesAtom } from "@/rpc/stock";
import {
  combinationPatch,
  SpecBoardCombination,
  type SpecCombinationValue,
} from "./spec-board-combination";
import { type BoardSource, boardPatch, SpecBoardPicker } from "./spec-board-picker";
import { closureLabel, handHolesLabel, jointLabel, printLabel, shroudLabel } from "./spec-detail";
import { formatSixteenths, InchesField, parseSixteenths, sixteenthsText } from "./spec-format";
import { ProductionSheetPlanner } from "./spec-production-sheet";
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
  sheetDeckle: InchesField,
  sheetChop: InchesField,
  sheetCustom: Schema.Boolean,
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
  dieCut: Schema.Boolean,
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

/**
 * "Edit" on a spec: the design of a pending or unapproved latest version, in a side sheet.
 * Price breaks, route and charges have their own editors on their panels.
 */
export function SpecEditSheet({ spec }: { readonly spec: SpecDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <PencilIcon />
        Edit
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full gap-0 sm:max-w-2xl">
          <SheetHeader className="border-b px-6 py-5">
            <SheetTitle>Edit item {itemNumber(spec.specNo, spec.versionNo)}</SheetTitle>
            <SheetDescription>
              {spec.customerName} · the design, board and packing of this version
            </SheetDescription>
          </SheetHeader>
          {open && <SpecDesignFields spec={spec} onDone={() => setOpen(false)} />}
        </SheetContent>
      </Sheet>
    </>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <fieldset className="grid gap-4">
      <legend className="text-muted-foreground mb-3 text-xs font-semibold tracking-wide uppercase">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

function SpecDesignFields({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const update = useAtomSet(updateSpecVersionMutation, { mode: "promiseExit" });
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
  const [combination, setCombination] = useState<SpecCombinationValue>({
    own: spec.boardCombination !== null,
    combination: spec.boardCombination,
  });
  /** Components of the chosen style, as `StyleComponentFields` last loaded them. */
  const componentCount = useRef<number | null>(null);

  const form = useAppForm({
    defaultValues: {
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
      trimDeckle: sixteenthsText(spec.trimDeckle16ths),
      trimChop: sixteenthsText(spec.trimChop16ths),
      sheetDeckle: sixteenthsText(spec.sheetDeckle16ths),
      sheetChop: sixteenthsText(spec.sheetChop16ths),
      sheetCustom: spec.sheetCustom,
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
      dieCut: spec.dieCut,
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
    },
    validators: { onChange: Schema.toStandardSchemaV1(SpecDesignForm) },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const board = boardPatch({
        source: value.boardSource as BoardSource,
        supplierMaterialId: value.supplierMaterialId,
        stockBoardPartId: value.stockBoardPartId,
      });
      if (value.boardSource === "mill" && board.supplierMaterialId === null) {
        setFormError("Choose the board grade, or set Board from to No board yet.");
        return;
      }
      if (value.boardSource === "stock" && board.stockBoardPartId === null) {
        setFormError("Choose the stock board, or set Board from to No board yet.");
        return;
      }
      const sheetDeckle = sixteenths(value.sheetDeckle);
      const sheetChop = sixteenths(value.sheetChop);
      if ((sheetDeckle === 0) !== (sheetChop === 0)) {
        setFormError("Give the ordered sheet both a width and a length, or leave both blank.");
        return;
      }
      const millScores = parseScores(value.millScores) ?? [];
      const crossScores = parseScores(value.crossScores) ?? [];
      const blankWidth = sixteenths(value.blankWidth);
      const blankLength = sixteenths(value.blankLength);
      const sum = (parts: ReadonlyArray<number>) => parts.reduce((a, b) => a + b, 0);
      // Scores divide the blank: they add up to it (docs/functional 2.7, "Scores").
      if (millScores.length > 0 && sum(millScores) !== blankWidth) {
        setFormError(
          `The mill scores add up to ${sixteenthsText(sum(millScores)) || 0}", not the blank width of ${sixteenthsText(blankWidth) || 0}".`,
        );
        return;
      }
      if (crossScores.length > 0 && sum(crossScores) !== blankLength) {
        setFormError(
          `The cross scores add up to ${sixteenthsText(sum(crossScores)) || 0}", not the blank length of ${sixteenthsText(blankLength) || 0}".`,
        );
        return;
      }
      // The second and third components' fields count only when the style has them.
      // Until the style has loaded, they are left as they are.
      const count = componentCount.current;
      const second = (count ?? 0) >= 2;
      const third = (count ?? 0) >= 3;
      const blank2Width = second ? sixteenths(value.blank2Width) : 0;
      const blank2Length = second ? sixteenths(value.blank2Length) : 0;
      const scores2 = {
        mill: second ? (parseScores(value.component2MillScores) ?? []) : [],
        cross: second ? (parseScores(value.component2CrossScores) ?? []) : [],
      };
      if (blank2Width > 0 && scores2.mill.length > 0 && sum(scores2.mill) !== blank2Width) {
        setFormError(
          `Component 2's mill scores add up to ${sixteenthsText(sum(scores2.mill)) || 0}", not its blank width of ${sixteenthsText(blank2Width)}".`,
        );
        return;
      }
      if (blank2Length > 0 && scores2.cross.length > 0 && sum(scores2.cross) !== blank2Length) {
        setFormError(
          `Component 2's cross scores add up to ${sixteenthsText(sum(scores2.cross)) || 0}", not its blank length of ${sixteenthsText(blank2Length)}".`,
        );
        return;
      }
      const exit = await update({
        payload: {
          specNo: spec.specNo,
          versionNo: spec.versionNo,
          description: value.description.trim(),
          customerRef: value.customerRef.trim(),
          altRef: value.altRef.trim(),
          deliveryAddressId:
            value.deliveryAddressId === NONE ? null : Number(value.deliveryAddressId),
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
          blankWidth16ths: blankWidth,
          blankLength16ths: blankLength,
          numberOutDeckle: value.numberOutDeckle ?? 1,
          numberOutChop: value.numberOutChop ?? 1,
          trimDeckle16ths: sixteenths(value.trimDeckle),
          trimChop16ths: sixteenths(value.trimChop),
          sheetDeckle16ths: sheetDeckle,
          sheetChop16ths: sheetChop,
          sheetCustom: sheetDeckle > 0 && value.sheetCustom,
          millScores16ths: millScores,
          crossScores16ths: crossScores,
          crossReverseScores: reverseLinesWithin(value.crossReverseScores, value.crossScores),
          blankManual: value.blankManual,
          scoresManual: value.scoresManual,
          sheetManual: value.sheetManual,
          ...(count === null
            ? {}
            : {
                blank2Width16ths: blank2Width,
                blank2Length16ths: blank2Length,
                numberOutDeckle2: second ? (value.numberOutDeckle2 ?? 1) : 1,
                numberOutChop2: second ? (value.numberOutChop2 ?? 1) : 1,
                component2MillScores16ths: scores2.mill,
                component2CrossScores16ths: scores2.cross,
                component3MillScores16ths: third
                  ? (parseScores(value.component3MillScores) ?? [])
                  : [],
                component3CrossScores16ths: third
                  ? (parseScores(value.component3CrossScores) ?? [])
                  : [],
              }),
          ...board,
          ...combinationPatch(combination),
          printed: value.printed,
          printMethod: value.printMethod === NONE ? null : (value.printMethod as SpecPrintMethod),
          printRef: value.printRef.trim(),
          colours: value.colours
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean),
          dieCut: value.dieCut,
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
        },
        reactivityKeys: [specsKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Item ${itemNumber(spec.specNo, spec.versionNo)} saved`);
        onDone();
        return;
      }
      setFormError(describeExit(exit));
    },
  });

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
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="grid flex-1 gap-8 overflow-y-auto px-6 py-6">
        <Section title="Product">
          <form.AppField name="description">
            {(f) => <f.TextField label="Description" />}
          </form.AppField>
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="customerRef">
              {(f) => (
                <f.TextField
                  label={CUSTOMER_REF_LABEL}
                  description={CUSTOMER_REF_HINT}
                  placeholder="e.g. BOX32"
                />
              )}
            </form.AppField>
            <form.AppField name="altRef">{(f) => <f.TextField label="Alt ref" />}</form.AppField>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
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
              {(f) => (
                <f.SelectField
                  label="Selling price unit"
                  description="What the price breaks are per."
                  options={codeOptions(units, spec.priceUnitCode)}
                />
              )}
            </form.AppField>
          </div>
        </Section>

        <Section title="Customer">
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="deliveryAddressId">
              {(f) => (
                <f.SelectField
                  label="Deliver to"
                  description="Where orders go unless the order says otherwise."
                  options={addressOptions}
                />
              )}
            </form.AppField>
            <form.AppField name="contactId">
              {(f) => <f.SelectField label="Contact" options={contactOptions} />}
            </form.AppField>
          </div>
        </Section>

        <Section title="Style and size">
          <form.AppField name="styleId">
            {(f) => (
              <f.SelectField
                label="Style and flute"
                description="The flute comes with the style."
                options={styleOptions}
              />
            )}
          </form.AppField>
          <div className="grid gap-4 sm:grid-cols-3">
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
          <div className="grid gap-4 sm:grid-cols-3">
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
        </Section>

        <Section title="Blank">
          <form.Subscribe selector={(st) => st.values}>
            {(values) => (
              <BlankSync
                values={values}
                calc={calcOf(values)}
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
          <div className="grid gap-4 sm:grid-cols-2">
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
          <div className="grid gap-6 sm:grid-cols-2">
            <form.Field
              name="millScores"
              listeners={{ onChange: () => form.setFieldValue("scoresManual", true) }}
            >
              {(f) => (
                <form.Subscribe selector={(st) => st.values.blankWidth}>
                  {(width) => (
                    <ScoreListEditor
                      id="mill-scores"
                      label="Mill scores"
                      description="Across the blank width, in order."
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
                      id="cross-scores"
                      label="Cross scores"
                      description="Along the blank length, glue flap first."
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
                    <div className="sm:col-span-2">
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
        </Section>

        <Section title="Sheet">
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="numberOutDeckle">
              {(f) => <f.NumberField label="Number out across" min={1} step={1} />}
            </form.AppField>
            <form.AppField name="numberOutChop">
              {(f) => <f.NumberField label="Number out along" min={1} step={1} />}
            </form.AppField>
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
                  what="Ordered sheet"
                  manual={values.sheetManual === true}
                  available={calc.kind !== "none"}
                  note="Worked out once the blank has a size."
                  onRecalculate={() =>
                    form.setFieldValue("sheetManual", false, { dontRunListeners: true })
                  }
                />
              );
            }}
          </form.Subscribe>
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField
              name="sheetDeckle"
              listeners={{ onChange: () => form.setFieldValue("sheetManual", true) }}
            >
              {(f) => <f.TextField label="Ordered sheet width (in)" />}
            </form.AppField>
            <form.AppField
              name="sheetChop"
              listeners={{ onChange: () => form.setFieldValue("sheetManual", true) }}
            >
              {(f) => <f.TextField label="Ordered sheet length (in)" />}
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
              return (
                <ProductionSheetPlanner
                  quantity={spec.qtyBreaks[0]?.quantity ?? 1000}
                  sheet={{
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
                    onStockBoard: calc.kind === "stock",
                  }}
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
                    form.setFieldValue("trimDeckle", sixteenthsText(layout.trimDeckle16ths), quiet);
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
            {(f) => (
              <f.CheckboxField
                label="Custom sheet size"
                description="The sheet bought for the job is cut to fit, not a stock size. Leave its sizes blank to use the stock board's."
              />
            )}
          </form.AppField>
        </Section>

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
                    <Section key={n} title={title}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <form.AppField name="blank2Width">
                          {(f) => <f.TextField label="Component 2 blank width (in)" />}
                        </form.AppField>
                        <form.AppField name="blank2Length">
                          {(f) => <f.TextField label="Component 2 blank length (in)" />}
                        </form.AppField>
                        <form.AppField name="numberOutDeckle2">
                          {(f) => (
                            <f.NumberField label="Component 2 number out across" min={1} step={1} />
                          )}
                        </form.AppField>
                        <form.AppField name="numberOutChop2">
                          {(f) => (
                            <f.NumberField label="Component 2 number out along" min={1} step={1} />
                          )}
                        </form.AppField>
                      </div>
                      <form.Field name="component2MillScores">
                        {(f) => (
                          <form.Subscribe selector={(st) => st.values.blank2Width}>
                            {(blank) => (
                              <ScoreListEditor
                                id="component2MillScores"
                                label="Component 2 mill scores"
                                description="Across its blank width."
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
                                id="component2CrossScores"
                                label="Component 2 cross scores"
                                description="Along its blank length."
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
                    </Section>
                  ) : (
                    <Section key={n} title={title}>
                      <form.Field name="component3MillScores">
                        {(f) => (
                          <ScoreListEditor
                            id="component3MillScores"
                            label="Component 3 mill scores"
                            description="In order."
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
                            id="component3CrossScores"
                            label="Component 3 cross scores"
                            description="In order."
                            rows={f.state.value}
                            onChange={f.handleChange}
                            blank16ths={0}
                            blankLabel="blank"
                            error={fieldError(f.state.meta.errors)}
                          />
                        )}
                      </form.Field>
                    </Section>
                  );
                })
              }
            </StyleComponentFields>
          )}
        </form.Subscribe>

        <Section title="Board">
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
        </Section>

        <Section title="Print and die">
          <form.AppField name="printed">{(f) => <f.CheckboxField label="Printed" />}</form.AppField>
          <div className="grid gap-4 sm:grid-cols-2">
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
          </div>
          <form.AppField name="colours">
            {(f) => (
              <f.TextField
                label="Colours"
                description="Up to 6, separated by commas."
                placeholder="Black, PMS 186"
              />
            )}
          </form.AppField>
          <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-end">
            <form.AppField name="dieCut">
              {(f) => <f.CheckboxField label="Die cut" className="sm:mb-2.5" />}
            </form.AppField>
            <form.AppField name="dieRef">{(f) => <f.TextField label="Die number" />}</form.AppField>
          </div>
          <form.AppField name="handHoles">
            {(f) => (
              <f.SelectField
                label="Hand holes"
                className="sm:max-w-72"
                options={Object.entries(handHolesLabel).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            )}
          </form.AppField>
        </Section>

        <Section title="Packing">
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="palletTypeCode">
              {(f) => <f.SelectField label="Pallet type" options={palletOptions} />}
            </form.AppField>
            <form.AppField name="palletQty">
              {(f) => <f.NumberField label="Quantity per pallet" min={0} step={1} />}
            </form.AppField>
          </div>
          <form.AppField name="palletQtyFixed">
            {(f) => (
              <f.CheckboxField
                label="Fixed pallet quantity"
                description="The customer's quantity per pallet: the floor must not change it."
              />
            )}
          </form.AppField>
          <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-end">
            <form.AppField name="bundled">
              {(f) => <f.CheckboxField label="Bundled" className="sm:mb-2.5" />}
            </form.AppField>
            <form.AppField name="bundleQty">
              {(f) => <f.NumberField label="Quantity per bundle" min={0} step={1} />}
            </form.AppField>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <form.AppField name="labelsPerPallet">
              {(f) => <f.NumberField label="Labels per pallet" min={0} step={1} />}
            </form.AppField>
            <form.AppField name="straps">
              {(f) => <f.NumberField label="Straps" min={0} step={1} />}
            </form.AppField>
            <form.AppField name="maxPalletHeight">
              {(f) => <f.TextField label="Max pallet height (in)" placeholder="48" />}
            </form.AppField>
          </div>
          <div className="grid gap-4 sm:grid-cols-3 sm:items-end">
            <form.AppField name="overhang">
              {(f) => <f.CheckboxField label="Overhang allowed" className="sm:mb-2.5" />}
            </form.AppField>
            <form.AppField name="shrinkWrap">
              {(f) => <f.CheckboxField label="Shrink wrap" className="sm:mb-2.5" />}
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
          </div>
        </Section>

        <Section title="Supply">
          <form.AppField name="boughtIn">
            {(f) => (
              <f.CheckboxField
                label="Bought in"
                description="Bought from a supplier rather than made: no board or route of ours."
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(s) => s.values.boughtIn}>
            {(boughtIn) =>
              boughtIn && (
                <form.AppField name="boughtInType">
                  {(f) => (
                    <f.SelectField
                      label="Delivered"
                      className="sm:max-w-72"
                      options={[
                        { value: "receive_to_stock", label: "To us, into stock" },
                        { value: "supplier_despatch", label: "By the supplier, to the customer" },
                      ]}
                    />
                  )}
                </form.AppField>
              )
            }
          </form.Subscribe>
        </Section>

        <Section title="Notes">
          <form.AppField name="jobNotes">
            {(f) => (
              <f.TextareaField
                label="Job notes"
                description="Printed on every job sheet: keep them short, for the floor."
                rows={3}
              />
            )}
          </form.AppField>
          <form.AppField name="specialRequirements">
            {(f) => (
              <f.TextareaField
                label="Special requirements"
                description="Printed on the job sheet."
                rows={2}
              />
            )}
          </form.AppField>
          <form.AppField name="internalNotes">
            {(f) => (
              <f.TextareaField
                label="Internal notes"
                description="For the office, never printed. A converted quote's details go here."
                rows={3}
              />
            )}
          </form.AppField>
          <form.AppField name="externalNotes">
            {(f) => (
              <f.TextareaField
                label="Notes for the customer"
                description="Shown on the quotation."
                rows={2}
              />
            )}
          </form.AppField>
        </Section>
      </div>
      <SheetFooter className="bg-muted/30 border-t px-6 py-4">
        {formError && (
          <p role="alert" className="text-destructive mr-auto text-sm">
            {formError}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onDone}>
            Cancel
          </Button>
          <form.AppForm>
            <form.SubmitButton>Save</form.SubmitButton>
          </form.AppForm>
        </div>
      </SheetFooter>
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
  readonly sheetDeckle: string;
  readonly sheetChop: string;
  readonly boardSource: string;
  readonly blankManual: boolean | null;
  readonly scoresManual: boolean | null;
  readonly sheetManual: boolean | null;
}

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
 * The ordered sheet worked out as the job sheet does without one: the blank times the number
 * out plus trim. An item cut from stock board runs on the stock board's sheet (its sizes left
 * blank).
 */
type SheetCalc =
  | { readonly kind: "stock" }
  | { readonly kind: "blank"; readonly deckle16ths: number; readonly chop16ths: number }
  | { readonly kind: "none" };

const sheetCalcOf = (v: BlankValues): SheetCalc => {
  if (v.boardSource === "stock") return { kind: "stock" };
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
 * Keeps the blank, scores and ordered sheet in step with the box: each that is not typed over
 * (its `…Manual` flag false) takes the calculation whenever the style, a size, the glue flap,
 * the number out or the trim changes. A flag still null (saved before RL One kept it) is set
 * from the stored value once the calculation can run: manual where it differs, so an existing
 * item's blank is never changed without someone asking. An item with no blank yet takes it.
 */
function BlankSync({
  values,
  calc,
  set,
}: {
  readonly values: BlankValues;
  readonly calc: SpecBlankCalc | null;
  readonly set: (name: Settable, value: unknown) => void;
}) {
  const sheet = sheetCalcOf(values);
  const key = JSON.stringify([values, calc, sheet]);
  // What the item had when the sheet opened: an item with no blank yet takes the calculation.
  const initial = useRef(values);
  const noBlank =
    sixteenths(initial.current.blankWidth) === 0 && sixteenths(initial.current.blankLength) === 0;
  const noScores =
    initial.current.millScores.length === 0 && initial.current.crossScores.length === 0;
  useEffect(() => {
    if (calc === null) return;
    const blank = calc.blank;
    if (blank) {
      const same =
        sixteenths(values.blankWidth) === blank.width16ths &&
        sixteenths(values.blankLength) === blank.length16ths;
      if (values.blankManual === null) {
        set("blankManual", !(same || noBlank));
        return;
      }
      if (values.blankManual === false && !same) {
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
      if (values.scoresManual === false && values.blankManual !== true && !same) {
        set("millScores", scores.mill.map(sixteenthsText));
        set("crossScores", scores.cross.map(sixteenthsText));
        return;
      }
    }
    const deckle = sixteenths(values.sheetDeckle);
    const chop = sixteenths(values.sheetChop);
    // No sheet recorded: the job already runs on the worked-out one, so nothing is written.
    const none = deckle === 0 && chop === 0;
    if (sheet.kind === "none") return;
    const want = sheet.kind === "blank" ? sheet : { deckle16ths: 0, chop16ths: 0 };
    const same = none || (deckle === want.deckle16ths && chop === want.chop16ths);
    if (values.sheetManual === null) {
      set("sheetManual", !same);
      return;
    }
    if (values.sheetManual === false && !same) {
      set("sheetDeckle", sixteenthsText(want.deckle16ths));
      set("sheetChop", sixteenthsText(want.chop16ths));
    }
  }, [key]);
  return null;
}

/** With no ordered sheet recorded: the sheet the job runs on. */
function SheetFollows({ values }: { readonly values: BlankValues }) {
  const sheet = useMemo(() => sheetCalcOf(values), [values]);
  if (sixteenths(values.sheetDeckle) > 0 || sixteenths(values.sheetChop) > 0) return null;
  if (sheet.kind === "none") return null;
  return (
    <p className="text-muted-foreground text-xs" data-testid="sheet-follows">
      {sheet.kind === "stock"
        ? "No sheet recorded: the job runs on the stock board's sheet."
        : `No sheet recorded: the job runs on ${formatSixteenths(sheet.deckle16ths)} × ${formatSixteenths(sheet.chop16ths)}, the blank times the number out plus trim.`}
    </p>
  );
}
