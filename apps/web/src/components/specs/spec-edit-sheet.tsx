import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  SpecBoughtInType,
  SpecClosure,
  SpecDetail,
  SpecJoint,
  SpecPrintMethod,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PencilIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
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
import { describeExit } from "@/lib/errors";
import { stylesAtom } from "@/rpc/estimating";
import { palletTypesAtom, specsKey, updateSpecVersionMutation } from "@/rpc/specs";
import { type BoardSource, boardPatch, SpecBoardPicker } from "./spec-board-picker";
import { closureLabel, jointLabel, printLabel } from "./spec-detail";
import { InchesField, parseSixteenths, sixteenthsText } from "./spec-format";

const WholeNumber = (min: number, message: string) =>
  Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isInt({ message: "Use a whole number" }),
      Schema.isGreaterThanOrEqualTo(min, { message }),
    ),
  );

/** What the sheet checks before it calls `updateSpecVersion` (the server checks again). */
const SpecDesignForm = Schema.Struct({
  description: Schema.String,
  customerRef: Schema.String,
  altRef: Schema.String,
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
  palletTypeCode: Schema.String,
  palletQty: WholeNumber(0, "Can't be negative"),
  bundled: Schema.Boolean,
  bundleQty: WholeNumber(0, "Can't be negative"),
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
            <SheetTitle>Edit spec {itemNumber(spec.specNo, spec.versionNo)}</SheetTitle>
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
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: {
      description: spec.description,
      customerRef: spec.customerRef,
      altRef: spec.altRef,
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
      palletTypeCode: spec.palletTypeCode ?? NONE,
      palletQty: spec.palletQty as number | undefined,
      bundled: spec.bundled,
      bundleQty: spec.bundleQty as number | undefined,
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
      const exit = await update({
        payload: {
          specNo: spec.specNo,
          versionNo: spec.versionNo,
          description: value.description.trim(),
          customerRef: value.customerRef.trim(),
          altRef: value.altRef.trim(),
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
          palletTypeCode: value.palletTypeCode === NONE ? null : value.palletTypeCode,
          palletQty: value.palletQty ?? 0,
          bundled: value.bundled,
          bundleQty: value.bundleQty ?? 0,
          boughtIn: value.boughtIn,
          boughtInType: value.boughtIn ? (value.boughtInType as SpecBoughtInType) : null,
          jobNotes: value.jobNotes,
          specialRequirements: value.specialRequirements,
          externalNotes: value.externalNotes,
        },
        reactivityKeys: [specsKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Spec ${itemNumber(spec.specNo, spec.versionNo)} saved`);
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
              {(f) => <f.TextField label="Customer ref" />}
            </form.AppField>
            <form.AppField name="altRef">{(f) => <f.TextField label="Alt ref" />}</form.AppField>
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
              {(f) => <f.TextField label="Blank width, deckle (in)" />}
            </form.AppField>
            <form.AppField name="blankLength">
              {(f) => <f.TextField label="Blank length, chop (in)" />}
            </form.AppField>
            <form.AppField name="numberOutDeckle">
              {(f) => <f.NumberField label="Number out across" min={1} step={1} />}
            </form.AppField>
            <form.AppField name="numberOutChop">
              {(f) => <f.NumberField label="Number out along" min={1} step={1} />}
            </form.AppField>
          </div>
        </Section>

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
          <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-end">
            <form.AppField name="bundled">
              {(f) => <f.CheckboxField label="Bundled" className="sm:mb-2.5" />}
            </form.AppField>
            <form.AppField name="bundleQty">
              {(f) => <f.NumberField label="Quantity per bundle" min={0} step={1} />}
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
