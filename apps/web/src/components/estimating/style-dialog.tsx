import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Style } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { createStyleAtom, estimatingKey, flutesAtom, updateStyleAtom } from "@/rpc/estimating";
import { fluteOptions, ServerError } from "./dialog-parts";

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
  manualDimensions: Schema.Boolean,
  nonCorrugated: Schema.Boolean,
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
  readonly style: Style | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        {open && <StyleFormBody style={style} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function StyleFormBody({
  style,
  onDone,
}: {
  readonly style: Style | null;
  readonly onDone: () => void;
}) {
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
      manualDimensions: style?.manualDimensions ?? false,
      nonCorrugated: style?.nonCorrugated ?? false,
      live: style?.live ?? true,
    },
    validators: { onChange: Schema.toStandardSchemaV1(StyleForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const fields = {
        description: value.description.trim(),
        ...(seePrices ? { minJobValue: value.minJobValue ?? 0 } : {}),
        flapRequired: value.flapRequired,
        twoDimensional: value.twoDimensional,
        manualDimensions: value.manualDimensions,
        nonCorrugated: value.nonCorrugated,
        live: value.live,
      };
      if (style) {
        const exit = await update({
          payload: { id: style.id, ...fields },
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
            ? "New specs of this style take these settings."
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
        <div className="grid gap-3 sm:grid-cols-2">
          <form.AppField name="flapRequired">
            {(f) => <f.CheckboxField label="Flap required" />}
          </form.AppField>
          <form.AppField name="twoDimensional">
            {(f) => <f.CheckboxField label="Two-dimensional" />}
          </form.AppField>
          <form.AppField name="manualDimensions">
            {(f) => <f.CheckboxField label="Manual dimensions" />}
          </form.AppField>
          <form.AppField name="nonCorrugated">
            {(f) => <f.CheckboxField label="Non-corrugated" />}
          </form.AppField>
        </div>
        {style && (
          <form.AppField name="live">
            {(f) => (
              <f.CheckboxField
                label="Live"
                description="Retired styles stay on existing specs but are no longer offered."
              />
            )}
          </form.AppField>
        )}
      </div>

      <ServerError message={serverError} />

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
