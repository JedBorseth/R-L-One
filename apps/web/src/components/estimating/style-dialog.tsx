import { useAtomValue } from "@effect/atom-react";
import type { Style, StyleBlankLayout, StyleComponent, StyleDimsMode } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogFor, DialogHead } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { ChoiceBox, FormFrame, NumberBox, TextBox, TickBox } from "@/components/setup/form-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { changedFields } from "@/lib/changed-fields";
import { useSave } from "@/lib/use-save";
import { createStyleAtom, estimatingKey, flutesAtom, updateStyleAtom } from "@/rpc/estimating";
import { blankOrFromZero, codeOptions, NONE, StyleKey } from "./dialog-parts";
import { BLANK_LAYOUTS, DIMS_MODES } from "./style-labels";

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

const eachFlag = <T,>(of: (flag: (typeof FLAGS)[number][0]) => T) =>
  Object.fromEntries(FLAGS.map(([flag]) => [flag, of(flag)])) as Record<
    (typeof FLAGS)[number][0],
    T
  >;

interface ComponentRow {
  readonly key: number;
  readonly description: string;
  readonly quantity: string;
}
let nextComponentKey = 1;

const StyleForm = Schema.Struct({
  ...StyleKey,
  description: Schema.String,
  minJobValue: blankOrFromZero("Minimum job value can't be negative"),
  ...eachFlag(() => Schema.Boolean),
  dimsMode: Schema.String,
  blankLayout: Schema.String,
  flatPct: blankOrFromZero("Can't be below 0"),
  stackFactorPct: blankOrFromZero("Can't be below 0"),
  live: Schema.Boolean,
});

type EditedStyle = Style & { readonly components?: ReadonlyArray<StyleComponent> };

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
  readonly style: EditedStyle | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogFor
      on={open || null}
      onClose={() => onOpenChange(false)}
      className="max-h-[90vh] overflow-y-auto sm:max-w-[640px]"
    >
      {() => <StyleFormBody style={style} onDone={() => onOpenChange(false)} />}
    </DialogFor>
  );
}

function StyleFormBody({
  style: live,
  onDone,
}: {
  readonly style: EditedStyle | null;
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
  const changeComponent = (key: number, patch: Partial<ComponentRow>) =>
    setComponents((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const create = useSave(createStyleAtom, [estimatingKey]);
  const update = useSave(updateStyleAtom, [estimatingKey]);
  const flutes = AsyncResult.getOrElse(useAtomValue(flutesAtom), () => []);
  const navigate = useNavigate();
  // The minimum job value is a selling price: hidden, and never sent, without prices.view.
  const seePrices = useAccess().can("prices.view");

  const form = useAppForm({
    defaultValues: {
      styleNo: style?.styleNo ?? "",
      fluteCode: style?.fluteCode ?? "",
      description: style?.description ?? "",
      minJobValue: style?.minJobValue ?? undefined,
      ...eachFlag((flag) => style?.[flag] ?? false),
      dimsMode: style?.dimsMode ?? "calculated",
      blankLayout: style?.blankLayout ?? NONE,
      flatPct: style?.flatPct ?? undefined,
      stackFactorPct: style?.stackFactorPct ?? undefined,
      live: style?.live ?? true,
    } as typeof StyleForm.Type,
    validators: { onChange: Schema.toStandardSchemaV1(StyleForm) },
    onSubmit: async ({ value: { styleNo, fluteCode, minJobValue, ...value } }) => {
      if (componentError) return (style ? update : create).refuse(componentError);
      const fields = {
        ...value,
        description: value.description.trim(),
        ...(seePrices ? { minJobValue: minJobValue ?? 0 } : {}),
        dimsMode: value.dimsMode as StyleDimsMode,
        blankLayout: value.blankLayout === NONE ? null : (value.blankLayout as StyleBlankLayout),
        flatPct: value.flatPct ?? 0,
        stackFactorPct: value.stackFactorPct ?? 0,
        components: components.map((c) => ({
          description: c.description.trim(),
          quantity: Number(c.quantity),
        })),
      };
      if (style) {
        const saved = await update.run({
          id: style.id,
          ...changedFields(fields, {
            ...style,
            minJobValue: style.minJobValue ?? 0,
            components: (style.components ?? []).map(({ description, quantity }) => ({
              description,
              quantity,
            })),
          }),
        });
        if (!saved) return;
        toast.success(`Saved style ${style.styleNo} ${style.fluteCode}`);
        return onDone();
      }
      const added = await create.run({ styleNo, fluteCode, ...fields });
      if (!added) return;
      toast.success(`Added style ${added.value.styleNo} ${added.value.fluteCode}`, {
        description: "Set its standard route next.",
      });
      onDone();
      void navigate({
        to: "/setup/styles/$styleId",
        params: { styleId: String(added.value.id) },
      });
    },
  });

  const dirty = useFormDirty(form);
  useDirtyDialog(dirty || components !== openedComponents);

  return (
    <FormFrame
      form={form}
      className="grid gap-5"
      head={
        <DialogHead title={style ? `Edit style ${style.styleNo} ${style.fluteCode}` : "New style"}>
          {style
            ? "New items of this style take these settings."
            : "A box style in one flute. The same style number can exist in several flutes."}
        </DialogHead>
      }
      error={style ? update.error : create.error}
      onCancel={onDone}
      save={style ? "Save style" : "Add style"}
    >
      <div className="grid gap-4">
        {!style && (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextBox
              of={form}
              name="styleNo"
              label="Style number"
              placeholder="e.g. 201"
              autoComplete="off"
              transform={(v) => v.toUpperCase()}
            />
            <ChoiceBox
              of={form}
              name="fluteCode"
              label="Flute"
              placeholder="Choose a flute"
              options={codeOptions(flutes)}
            />
          </div>
        )}
        <TextBox of={form} name="description" label="Description" autoComplete="off" />
        {seePrices && (
          <NumberBox
            of={form}
            name="minJobValue"
            label="Minimum job value"
            min={0}
            step="any"
            className="sm:max-w-[50%]"
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <ChoiceBox
            of={form}
            name="blankLayout"
            label="Blank layout (FEFCO)"
            options={[{ value: NONE, label: "Keyed by hand" }, ...BLANK_LAYOUTS]}
          />
          <ChoiceBox of={form} name="dimsMode" label="Dimensions" options={DIMS_MODES} />
          <NumberBox of={form} name="flatPct" label="Percentage of flat" min={0} step="any" />
          <NumberBox
            of={form}
            name="stackFactorPct"
            label="Pallet stack factor %"
            min={0}
            step="any"
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {FLAGS.map(([name, label]) => (
            <TickBox key={name} of={form} name={name} label={label} />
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
                onChange={(e) => changeComponent(c.key, { description: e.target.value })}
              />
              <Input
                aria-label={`Component ${i + 1} quantity`}
                className="w-20 tabular-nums"
                inputMode="numeric"
                value={c.quantity}
                onChange={(e) => changeComponent(c.key, { quantity: e.target.value })}
              />
              <Button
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
          <TickBox
            of={form}
            name="live"
            label="Live"
            description="Retired styles stay on existing items but are no longer offered."
          />
        )}
      </div>
    </FormFrame>
  );
}
