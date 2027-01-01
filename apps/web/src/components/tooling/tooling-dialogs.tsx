import { useAtomSet } from "@effect/atom-react";
import type { InUseCondition, Tooling, ToolingKind } from "@rl-one/domain";
import { inchesText, parseInches } from "@rl-one/domain/quoting";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { WrenchIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DiscardChangesDialog, useDirtyDialog, useSavingDialog } from "@/components/confirm";
import { NONE } from "@/components/estimating/dialog-parts";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { createToolingAtom, retireToolingAtom, toolingKey, updateToolingAtom } from "@/rpc/tooling";
import { useDieTypeOptions } from "./die-types";
import { ToolingPurchases } from "./tooling-purchases";
import { ToolingRepairHistory } from "./tooling-repair";

/** What staff call a kind of tool. */
export const kindName = (kind: ToolingKind) => (kind === "die" ? "die" : "printing plate");

export const conditionOptions: ReadonlyArray<{
  readonly value: InUseCondition;
  readonly label: string;
}> = [
  { value: "good", label: "Good" },
  { value: "worn", label: "Worn" },
  { value: "damaged", label: "Damaged" },
];

const RETIRED = "retired";

/** Inches as typed ("48 1/2", "48.5") to whole sixteenths; blank is 0, unreadable undefined. */
const toSixteenths = (value: string): number | undefined => {
  if (value.trim() === "") return 0;
  const inches = parseInches(value);
  return Number.isFinite(inches) && inches >= 0 ? Math.round(inches * 16) : undefined;
};

const InchesText = Schema.String.check(
  Schema.makeFilter((v) =>
    toSixteenths(v) === undefined ? "Enter inches, e.g. 48.5, or leave blank" : undefined,
  ),
);

const ToolingForm = Schema.Struct({
  number: Schema.String.check(
    Schema.makeFilter((v) => (v.trim() === "" ? "Enter the number marked on it" : undefined)),
    Schema.isMaxLength(30, { message: "Numbers are at most 30 characters" }),
  ),
  description: Schema.String,
  dieType: Schema.String,
  numberUp: Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isInt({ message: "Use a whole number" }),
      Schema.isGreaterThanOrEqualTo(0, { message: "Can't be below 0" }),
    ),
  ),
  colours: Schema.String.check(
    Schema.makeFilter((v) =>
      splitColours(v).length > 6 ? "A plate set prints at most 6 colours" : undefined,
    ),
  ),
  length: InchesText,
  width: InchesText,
  maker: Schema.String,
  location: Schema.String,
  condition: Schema.String,
  conditionNote: Schema.String,
});

const splitColours = (text: string) =>
  text
    .split(",")
    .map((c) => c.trim())
    .filter((c) => c !== "");

const inchesOf = (sixteenths: number) => (sixteenths > 0 ? inchesText(sixteenths / 16) : "");

/**
 * Add a die or printing plate (`tool` null) or change one: its number, details, where it is
 * kept and its condition. Picking a condition for a retired tool puts it back in use.
 */
export function ToolingDialog({
  open,
  kind,
  tool,
  onOpenChange,
  onFlagRepair,
}: {
  readonly open: boolean;
  readonly kind: ToolingKind;
  readonly tool: Tooling | null;
  readonly onOpenChange: (open: boolean) => void;
  /**
   * Offers Needs repair (Trello card 105) on a tool in use that isn't flagged: closes this
   * dialog and opens the flag dialog. Omitted for staff who can't flag.
   */
  readonly onFlagRepair?: ((tool: Tooling) => void) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        {open && (
          <ToolingFormBody
            kind={kind}
            tool={tool}
            onDone={() => onOpenChange(false)}
            onFlagRepair={onFlagRepair}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ToolingFormBody({
  kind,
  tool,
  onDone,
  onFlagRepair,
}: {
  readonly kind: ToolingKind;
  readonly tool: Tooling | null;
  readonly onDone: () => void;
  readonly onFlagRepair?: ((tool: Tooling) => void) | undefined;
}) {
  const create = useAtomSet(createToolingAtom, { mode: "promiseExit" });
  const update = useAtomSet(updateToolingAtom, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const isDie = kind === "die";
  const name = kindName(kind);
  const dieTypeOptions = useDieTypeOptions(tool?.dieType);

  const form = useAppForm({
    defaultValues: {
      number: tool?.number ?? "",
      description: tool?.description ?? "",
      dieType: tool?.dieType ?? NONE,
      numberUp: (tool && tool.numberUp > 0 ? tool.numberUp : undefined) as number | undefined,
      colours: tool?.colours.join(", ") ?? "",
      length: inchesOf(tool?.length16ths ?? 0),
      width: inchesOf(tool?.width16ths ?? 0),
      maker: tool?.maker ?? "",
      location: tool?.location ?? "",
      condition: (tool?.condition ?? "good") as string,
      conditionNote: tool?.conditionNote ?? "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(ToolingForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const number = value.number.trim();
      const fields = {
        number,
        description: value.description,
        length16ths: toSixteenths(value.length) ?? 0,
        width16ths: toSixteenths(value.width) ?? 0,
        maker: value.maker,
        location: value.location,
        conditionNote: value.conditionNote,
        ...(value.condition === RETIRED ? {} : { condition: value.condition as InUseCondition }),
        ...(isDie
          ? {
              dieType: value.dieType === NONE ? null : value.dieType,
              numberUp: value.numberUp ?? 0,
            }
          : { colours: splitColours(value.colours) }),
      };
      const exit = tool
        ? await update({
            payload: { id: tool.id, seenUpdatedAt: tool.updatedAt, ...fields },
            reactivityKeys: [toolingKey],
          })
        : await create({ payload: { kind, ...fields }, reactivityKeys: [toolingKey] });
      if (Exit.isSuccess(exit)) {
        toast.success(tool ? `Saved ${number}` : `Added ${name} ${number}`);
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
    },
  });
  const dirty = useFormDirty(form);
  useDirtyDialog(dirty);
  /** Needs repair was pressed with changes in the form. */
  const [leaving, setLeaving] = useState(false);
  const toRepair = () => {
    if (!tool || !onFlagRepair) return;
    onDone();
    onFlagRepair(tool);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>{tool ? `Edit ${tool.number}` : `New ${name}`}</DialogTitle>
        <DialogDescription>
          {tool
            ? tool.condition === RETIRED
              ? `Retired. Pick a condition to put this ${name} back in use.`
              : `Where this ${name} is and the state it is in.`
            : isDie
              ? "A cutting die you keep. Items name it by number in their die reference."
              : "A printing plate set you keep. Items name it by number in their print reference."}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="number">
            {(f) => (
              <f.TextField
                label={isDie ? "Die number" : "Plate number"}
                placeholder={isDie ? "e.g. RL-0310-0" : "e.g. 66-26-0024"}
                autoComplete="off"
              />
            )}
          </form.AppField>
          {isDie ? (
            <form.AppField name="dieType">
              {(f) => (
                <f.SelectField
                  label="Die type"
                  options={[{ value: NONE, label: "Not recorded" }, ...dieTypeOptions]}
                />
              )}
            </form.AppField>
          ) : (
            <form.AppField name="colours">
              {(f) => (
                <f.TextField
                  label="Colours"
                  placeholder="e.g. Black, PMS 186"
                  description="Separate colours with commas."
                  autoComplete="off"
                />
              )}
            </form.AppField>
          )}
        </div>
        <form.AppField name="description">
          {(f) => <f.TextField label="Description" autoComplete="off" />}
        </form.AppField>
        {isDie ? (
          <div className="grid gap-2">
            <div className="grid gap-4 sm:grid-cols-3">
              <form.AppField name="width">
                {(f) => <f.TextField label="Finished size width (in)" autoComplete="off" />}
              </form.AppField>
              <form.AppField name="length">
                {(f) => <f.TextField label="Finished size length (in)" autoComplete="off" />}
              </form.AppField>
              <form.AppField name="numberUp">
                {(f) => <f.NumberField label="Number up" min={0} step={1} />}
              </form.AppField>
            </div>
            <p className="text-muted-foreground text-xs">
              The die's overall cut size, every piece included: not the sheet it runs on. Naming
              this die on an item fills in the item's finished size and number up.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-3">
            <form.AppField name="length">
              {(f) => <f.TextField label="Length (in)" autoComplete="off" />}
            </form.AppField>
            <form.AppField name="width">
              {(f) => <f.TextField label="Width (in)" autoComplete="off" />}
            </form.AppField>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="location">
            {(f) => (
              <f.TextField
                label="Location"
                placeholder={isDie ? "e.g. Shelf 12 B" : "e.g. Plate rack 3"}
                autoComplete="off"
              />
            )}
          </form.AppField>
          <form.AppField name="maker">
            {(f) => <f.TextField label="Made by" autoComplete="off" />}
          </form.AppField>
        </div>
        <form.AppField name="condition">
          {(f) => (
            <f.SelectField
              label="Condition"
              className="sm:max-w-[50%]"
              options={[
                ...(tool?.condition === RETIRED ? [{ value: RETIRED, label: "Retired" }] : []),
                ...conditionOptions,
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="conditionNote">
          {(f) => (
            <f.TextareaField label="Condition note" rows={2} placeholder="e.g. Nicks on the rule" />
          )}
        </form.AppField>
      </div>

      {tool && <ToolingRepairHistory tool={tool} />}
      {tool && <ToolingPurchases tool={tool} />}

      <Refusal message={serverError} />
      <DiscardChangesDialog open={leaving} onOpenChange={setLeaving} onDiscard={toRepair} />

      <DialogFooter>
        {tool && onFlagRepair && tool.condition !== RETIRED && tool.repair === null && (
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            aria-label={`${tool.number} needs repair`}
            onClick={() => (dirty ? setLeaving(true) : toRepair())}
          >
            <WrenchIcon />
            Needs repair
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>{tool ? "Save" : `Add ${name}`}</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** Retire a die or plate, with the reason. It stays on record and its number is freed. */
export function RetireToolingDialog({
  tool,
  onOpenChange,
}: {
  /** `null` closes the dialog. */
  readonly tool: Tooling | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={tool !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]">
        {tool && <RetireBody tool={tool} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RetireBody({ tool, onDone }: { readonly tool: Tooling; readonly onDone: () => void }) {
  const retire = useAtomSet(retireToolingAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  useSavingDialog(busy);
  const name = kindName(tool.kind);

  const submit = async () => {
    setBusy(true);
    setServerError(null);
    const exit = await retire({
      payload: { id: tool.id, ...(reason.trim() ? { note: reason.trim() } : {}) },
      reactivityKeys: [toolingKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Retired ${tool.number}`);
      onDone();
    } else {
      setServerError(describeExit(exit));
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Retire {tool.number}</DialogTitle>
        <DialogDescription>
          The {name} stays on record but leaves the list, and its number can be used for a new{" "}
          {name}.
          {tool.specNos.length > 0 &&
            ` ${tool.specNos.length === 1 ? "1 item still names" : `${tool.specNos.length} items still name`} it.`}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="retire-reason">Reason</Label>
        <Textarea
          id="retire-reason"
          rows={2}
          value={reason}
          placeholder="e.g. Rule broken, scrapped"
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <Refusal message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="destructive" disabled={busy}>
          Retire {name}
        </Button>
      </DialogFooter>
    </form>
  );
}
