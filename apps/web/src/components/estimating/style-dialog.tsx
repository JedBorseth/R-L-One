import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Style, StyleBlankLayout, StyleComponent, StyleDimsMode } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import { createStyleAtom, estimatingKey, flutesAtom, updateStyleAtom } from "@/rpc/estimating";
import { fluteOptions, NONE } from "./dialog-parts";

/** How a style's sizes are worked out (OrderlineBOX's three dimensions modes). */
export const DIMS_MODES: ReadonlyArray<{ value: StyleDimsMode; label: string }> = [
  { value: "calculated", label: "Calculated blank and scores" },
  { value: "manual_scores", label: "Calculated blank, manual scores" },
  { value: "manual", label: "Manual blank and scores" },
];

/** The FEFCO families the quoting engine lays out (docs/departures.md). */
export const BLANK_LAYOUTS: ReadonlyArray<{ value: StyleBlankLayout; label: string }> = [
  { value: "rsc", label: "0201 Regular slotted (RSC)" },
  { value: "hsc", label: "0200 Half slotted (HSC)" },
  { value: "fol", label: "0203 Full overlap (FOL)" },
  { value: "sleeve", label: "Sleeve (no flaps)" },
  { value: "tray", label: "Tray" },
  { value: "wrap", label: "5-panel wrap" },
  { value: "pad", label: "Pad" },
  { value: "die_cut", label: "Die cut (blank from the CAD)" },
];

export const blankLayoutLabel = (layout: StyleBlankLayout | null) =>
  BLANK_LAYOUTS.find((l) => l.value === layout)?.label ?? "Keyed by hand";

const FLAGS = [
  ["flapRequired", "Flap required"],
  ["twoDimensional", "Two-dimensional"],
  ["nonCorrugated", "Non-corrugated"],
  ["printScores", "Print scores"],
  ["multiDepth", "Multi depth"],
  ["divisions", "Divisions"],
  ["buffers", "Buffers"],
  ["pads", "Pads"],
  ["slits", "Slits"],
  ["reverseSlits", "Reverse slits"],
] as const;

interface ComponentRow {
  readonly key: number;
  readonly description: string;
  readonly quantity: string;
}
let nextComponentKey = 1;

const StyleForm = Schema.Struct({
  styleNo: Schema.String.check(
    Schema.isPattern(/^[A-Z0-9]{1,10}$/, {
      message: "Style numbers are 1–10 letters and digits",
    }),
  ),
  fluteCode: Schema.String.check(Schema.isMinLength(1, { message: "Choose a flute" })),
  description: Schema.String,
  minJobValue: Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isGreaterThanOrEqualTo(0, { message: "Minimum job value can't be negative" }),
    ),
  ),
  flapRequired: Schema.Boolean,
  twoDimensional: Schema.Boolean,
  nonCorrugated: Schema.Boolean,
  printScores: Schema.Boolean,
  multiDepth: Schema.Boolean,
  divisions: Schema.Boolean,
  buffers: Schema.Boolean,
  pads: Schema.Boolean,
  slits: Schema.Boolean,
  reverseSlits: Schema.Boolean,
  dimsMode: Schema.String,
  blankLayout: Schema.String,
  flatPct: Schema.UndefinedOr(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" })),
  ),
  stackFactorPct: Schema.UndefinedOr(
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" })),
  ),
  live: Schema.Boolean,
});

/**
 * Add a style (`style` null; opens the new style so its route can be set) or change one. A
 * style is a style number in one flute, so those two are fixed once it exists.
 */
export function StyleDialog({
  open,
  style,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly style: (Style & { readonly components?: ReadonlyArray<StyleComponent> }) | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[640px]">
        {open && <StyleFormBody style={style} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function StyleFormBody({
  style: live,
  onDone,
}: {
  readonly style: (Style & { readonly components?: ReadonlyArray<StyleComponent> }) | null;
  readonly onDone: () => void;
}) {
  // The style page reads its style live: keep what this form opened with, to save only what
  // changed in it.
  const [style] = useState(live);
  const [components, setComponents] = useState<Array<ComponentRow>>(() =>
    (style?.components ?? []).map((c) => ({
      key: nextComponentKey++,
      description: c.description,
      quantity: String(c.quantity),
    })),
  );
  const [openedComponents] = useState(components);
  const componentError = components.some(
    (c) => !/^\d+$/.test(c.quantity) || Number(c.quantity) < 1 || Number(c.quantity) > 99,
  )
    ? "Each component's quantity is a whole number from 1 to 99."
    : null;
  const create = useAtomSet(createStyleAtom, { mode: "promiseExit" });
  const update = useAtomSet(updateStyleAtom, { mode: "promiseExit" });
  const flutes = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  const navigate = useNavigate();
  const [serverError, setServerError] = useState<string | null>(null);
  // The minimum job value is a selling price: hidden, and never sent, without prices.view.
  const seePrices = useAccess().can("prices.view");

  const form = useAppForm({
    defaultValues: {
      styleNo: style?.styleNo ?? "",
      fluteCode: style?.fluteCode ?? "",
      description: style?.description ?? "",
      minJobValue: style?.minJobValue ?? undefined,
      flapRequired: style?.flapRequired ?? false,
      twoDimensional: style?.twoDimensional ?? false,
      nonCorrugated: style?.nonCorrugated ?? false,
      printScores: style?.printScores ?? false,
      multiDepth: style?.multiDepth ?? false,
      divisions: style?.divisions ?? false,
      buffers: style?.buffers ?? false,
      pads: style?.pads ?? false,
      slits: style?.slits ?? false,
      reverseSlits: style?.reverseSlits ?? false,
      dimsMode: (style?.dimsMode ?? "calculated") as string,
      blankLayout: (style?.blankLayout ?? NONE) as string,
      flatPct: style?.flatPct ?? undefined,
      stackFactorPct: style?.stackFactorPct ?? undefined,
      live: style?.live ?? true,
    },
    validators: { onChange: Schema.toStandardSchemaV1(StyleForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      if (componentError) {
        setServerError(componentError);
        return;
      }
      const fields = {
        description: value.description.trim(),
        ...(seePrices ? { minJobValue: value.minJobValue ?? 0 } : {}),
        flapRequired: value.flapRequired,
        twoDimensional: value.twoDimensional,
        nonCorrugated: value.nonCorrugated,
        printScores: value.printScores,
        multiDepth: value.multiDepth,
        divisions: value.divisions,
        buffers: value.buffers,
        pads: value.pads,
        slits: value.slits,
        reverseSlits: value.reverseSlits,
        dimsMode: value.dimsMode as StyleDimsMode,
        blankLayout: value.blankLayout === NONE ? null : (value.blankLayout as StyleBlankLayout),
        flatPct: value.flatPct ?? 0,
        stackFactorPct: value.stackFactorPct ?? 0,
        components: components.map((c) => ({
          description: c.description.trim(),
          quantity: Number(c.quantity),
        })),
        live: value.live,
      };
      if (style) {
        const exit = await update({
          payload: {
            id: style.id,
            ...changedFields(fields, {
              ...style,
              minJobValue: style.minJobValue ?? 0,
              components: (style.components ?? []).map(({ description, quantity }) => ({
                description,
                quantity,
              })),
            }),
          },
          reactivityKeys: [estimatingKey],
        });
        if (Exit.isSuccess(exit)) {
          toast.success(`Saved style ${style.styleNo} ${style.fluteCode}`);
          onDone();
        } else {
          setServerError(describeExit(exit));
        }
        return;
      }
      const exit = await create({
        payload: { styleNo: value.styleNo, fluteCode: value.fluteCode, ...fields },
        reactivityKeys: [estimatingKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Added style ${exit.value.styleNo} ${exit.value.fluteCode}`, {
          description: "Set its standard route next.",
        });
        onDone();
        void navigate({
          to: "/setup/styles/$styleId",
          params: { styleId: String(exit.value.id) },
        });
      } else {
        setServerError(describeExit(exit));
      }
    },
  });

  const dirty = useFormDirty(form);
  useDirtyDialog(dirty || components !== openedComponents);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>
          {style ? `Edit style ${style.styleNo} ${style.fluteCode}` : "New style"}
        </DialogTitle>
        <DialogDescription>
          {style
            ? "New items of this style take these settings."
            : "A box style in one flute. The same style number can exist in several flutes."}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        {!style && (
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="styleNo">
              {(f) => (
                <f.TextField
                  label="Style number"
                  placeholder="e.g. 201"
                  autoComplete="off"
                  transform={(v) => v.toUpperCase()}
                />
              )}
            </form.AppField>
            <form.AppField name="fluteCode">
              {(f) => (
                <f.SelectField
                  label="Flute"
                  placeholder="Choose a flute"
                  options={fluteOptions(flutes, null)}
                />
              )}
            </form.AppField>
          </div>
        )}
        <form.AppField name="description">
          {(f) => <f.TextField label="Description" autoComplete="off" />}
        </form.AppField>
        {seePrices && (
          <form.AppField name="minJobValue">
            {(f) => (
              <f.NumberField
                label="Minimum job value"
                min={0}
                step="any"
                className="sm:max-w-[50%]"
              />
            )}
          </form.AppField>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="blankLayout">
            {(f) => (
              <f.SelectField
                label="Blank layout (FEFCO)"
                options={[{ value: NONE, label: "Keyed by hand" }, ...BLANK_LAYOUTS]}
              />
            )}
          </form.AppField>
          <form.AppField name="dimsMode">
            {(f) => <f.SelectField label="Dimensions" options={DIMS_MODES} />}
          </form.AppField>
          <form.AppField name="flatPct">
            {(f) => <f.NumberField label="Percentage of flat" min={0} step="any" />}
          </form.AppField>
          <form.AppField name="stackFactorPct">
            {(f) => <f.NumberField label="Pallet stack factor %" min={0} step="any" />}
          </form.AppField>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {FLAGS.map(([name, label]) => (
            <form.AppField key={name} name={name}>
              {(f) => <f.CheckboxField label={label} />}
            </form.AppField>
          ))}
        </div>
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">Components</legend>
          <p className="text-muted-foreground text-xs">
            The pieces one box is made of, up to five. None: the style is one piece. A two-piece box
            is one component of quantity 2.
          </p>
          {components.map((c, i) => (
            <div key={c.key} className="flex items-center gap-2">
              <span className="text-muted-foreground w-5 text-sm tabular-nums">{i + 1}</span>
              <Input
                aria-label={`Component ${i + 1} description`}
                value={c.description}
                onChange={(e) =>
                  setComponents((rows) =>
                    rows.map((r) => (r.key === c.key ? { ...r, description: e.target.value } : r)),
                  )
                }
              />
              <Input
                aria-label={`Component ${i + 1} quantity`}
                className="w-20 tabular-nums"
                inputMode="numeric"
                value={c.quantity}
                onChange={(e) =>
                  setComponents((rows) =>
                    rows.map((r) => (r.key === c.key ? { ...r, quantity: e.target.value } : r)),
                  )
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove component ${i + 1}`}
                onClick={() => setComponents((rows) => rows.filter((r) => r.key !== c.key))}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          {components.length < 5 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="justify-self-start"
              onClick={() =>
                setComponents((rows) => [
                  ...rows,
                  { key: nextComponentKey++, description: "", quantity: "1" },
                ])
              }
            >
              <PlusIcon />
              Add component
            </Button>
          )}
        </fieldset>
        {style && (
          <form.AppField name="live">
            {(f) => (
              <f.CheckboxField
                label="Live"
                description="Retired styles stay on existing items but are no longer offered."
              />
            )}
          </form.AppField>
        )}
      </div>

      <Refusal message={serverError} />

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>{style ? "Save style" : "Add style"}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
