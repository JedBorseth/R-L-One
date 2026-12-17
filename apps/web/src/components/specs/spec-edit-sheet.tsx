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
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PencilIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { NONE } from "@/components/estimating/dialog-parts";
import { useAppForm } from "@/components/form";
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
import { type BoardSource, boardPatch, SpecBoardPicker } from "./spec-board-picker";
import { closureLabel, handHolesLabel, jointLabel, printLabel, shroudLabel } from "./spec-detail";
import { InchesField, parseSixteenths, sixteenthsText } from "./spec-format";

const WholeNumber = (min: number, message: string) =>
  Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isInt({ message: "Use a whole number" }),
      Schema.isGreaterThanOrEqualTo(min, { message }),
    ),
  );

/** Score parts typed as inches, separated by commas: "2 1/8, 18 5/16, 2 1/8". */
const parseScores = (text: string): Array<number> | undefined => {
  const parts = text
    .split(/[,|–]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const scores = parts.map((p) => parseSixteenths(p));
  return scores.every((s): s is number => s !== undefined && s > 0) ? scores : undefined;
};
const scoresText = (scores: ReadonlyArray<number>) => scores.map(sixteenthsText).join(", ");
const ScoresField = Schema.String.check(
  Schema.makeFilter((v: string) => {
    const scores = parseScores(v);
    if (scores === undefined) return "Enter each part in inches, separated by commas";
    return scores.length > 12 ? "At most 12 parts" : undefined;
  }),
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
  millScores: ScoresField,
  crossScores: ScoresField,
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
      v.split(",").filter((c) => c.trim()).length > 5 ? "At most 5 colours" : undefined,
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
  const styles = AsyncResult.getOrElse(useAtomValue(stylesAtom({})), () => []);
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
      millScores: scoresText(spec.millScores16ths),
      crossScores: scoresText(spec.crossScores16ths),
      blank2Width: sixteenthsText(spec.blank2Width16ths),
      blank2Length: sixteenthsText(spec.blank2Length16ths),
      numberOutDeckle2: spec.numberOutDeckle2 as number | undefined,
      numberOutChop2: spec.numberOutChop2 as number | undefined,
      component2MillScores: scoresText(spec.component2MillScores16ths),
      component2CrossScores: scoresText(spec.component2CrossScores16ths),
      component3MillScores: scoresText(spec.component3MillScores16ths),
      component3CrossScores: scoresText(spec.component3CrossScores16ths),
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
              {(f) => <f.TextField label="Length (in)" placeholder="18 5/16" />}
            </form.AppField>
            <form.AppField name="width">
              {(f) => <f.TextField label="Width (in)" placeholder="12 1/2" />}
            </form.AppField>
            <form.AppField name="depth">
              {(f) => <f.TextField label="Depth (in)" placeholder="10 1/2" />}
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
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="blankWidth">
              {(f) => <f.TextField label="Blank width (in)" />}
            </form.AppField>
            <form.AppField name="blankLength">
              {(f) => <f.TextField label="Blank length (in)" />}
            </form.AppField>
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
            <form.AppField name="sheetDeckle">
              {(f) => <f.TextField label="Ordered sheet width (in)" />}
            </form.AppField>
            <form.AppField name="sheetChop">
              {(f) => <f.TextField label="Ordered sheet length (in)" />}
            </form.AppField>
          </div>
          <form.AppField name="sheetCustom">
            {(f) => (
              <f.CheckboxField
                label="Custom sheet size"
                description="The sheet bought for the job is cut to fit, not a stock size. Leave its sizes blank to use the stock board's."
              />
            )}
          </form.AppField>
          <form.AppField name="millScores">
            {(f) => (
              <f.TextField
                label="Mill scores (in)"
                description="Across the blank width, in order, separated by commas. They add up to the blank width."
                placeholder="2 1/8, 14 1/16, 2 1/8"
              />
            )}
          </form.AppField>
          <form.AppField name="crossScores">
            {(f) => (
              <f.TextField
                label="Cross scores (in)"
                description="Along the blank length, glue flap first. They add up to the blank length."
                placeholder="1 5/8, 12 1/8, 10 1/8, 12 1/8, 10"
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
                      <form.AppField name="component2MillScores">
                        {(f) => (
                          <f.TextField
                            label="Component 2 mill scores (in)"
                            description="Across its blank width, separated by commas."
                          />
                        )}
                      </form.AppField>
                      <form.AppField name="component2CrossScores">
                        {(f) => (
                          <f.TextField
                            label="Component 2 cross scores (in)"
                            description="Along its blank length, separated by commas."
                          />
                        )}
                      </form.AppField>
                    </Section>
                  ) : (
                    <Section key={n} title={title}>
                      <form.AppField name="component3MillScores">
                        {(f) => (
                          <f.TextField
                            label="Component 3 mill scores (in)"
                            description="Separated by commas."
                          />
                        )}
                      </form.AppField>
                      <form.AppField name="component3CrossScores">
                        {(f) => (
                          <f.TextField
                            label="Component 3 cross scores (in)"
                            description="Separated by commas."
                          />
                        )}
                      </form.AppField>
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
              <SpecBoardPicker
                value={{ source: source as BoardSource, supplierMaterialId, stockBoardPartId }}
                onChange={(next) => {
                  form.setFieldValue("boardSource", next.source);
                  form.setFieldValue("supplierMaterialId", next.supplierMaterialId);
                  form.setFieldValue("stockBoardPartId", next.stockBoardPartId);
                }}
              />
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
                description="Up to 5, separated by commas."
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
              <f.TextareaField label="Job notes" description="Printed on the job sheet." rows={3} />
            )}
          </form.AppField>
          <form.AppField name="specialRequirements">
            {(f) => <f.TextareaField label="Special requirements" rows={2} />}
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
