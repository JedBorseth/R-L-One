import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  IsoDate,
  type SpecSample,
  SpecStatus,
  type SpecSummary,
  type SpecVersionSummary,
  sampleSubject,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  PackageCheckIcon,
  PackageXIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { useAppForm, useFormDirty } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useHighlightedRow } from "@/hooks/use-highlighted-row";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, formatInteger, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { productionKey } from "@/rpc/production";
import {
  createSpecSampleMutation,
  replySpecSampleMutation,
  specQuery,
  specSamplesKey,
  specSearchQuery,
  updateSpecSampleMutation,
} from "@/rpc/specs";
import { formatDimensions, SpecStatusBadge } from "./spec-format";

const capitalised = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const toIsoDate = Schema.decodeUnknownSync(IsoDate);

function ServerError({ message }: { readonly message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// New sample request

const isApproved = (status: SpecStatus) => status === "approved" || status === "live";

/** What the picker offers by default: a sample usually comes before the item is approved. */
const notApprovedStatuses = SpecStatus.literals.filter((status) => !isApproved(status));

const SampleRequestForm = Schema.Struct({
  specNo: Schema.String,
  versionNo: Schema.String,
  quantity: Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isInt({ message: "Whole samples only" }),
      Schema.isGreaterThanOrEqualTo(0, { message: "Can't be negative" }),
    ),
  ),
  requestedBy: Schema.String,
  requestedOn: Schema.String.check(
    Schema.isPattern(ISO_DATE, { message: "Pick the date it was asked for" }),
  ),
  dueOn: Schema.String.check(Schema.isPattern(/^$|^\d{4}-\d{2}-\d{2}$/)),
  notes: Schema.String,
});

interface SampleRequestValues {
  specNo: string;
  versionNo: string;
  quantity: number | undefined;
  requestedBy: string;
  requestedOn: string;
  dueOn: string;
  notes: string;
}

/** The spec a request is for when the dialog opens from the spec's own page. */
export interface SampleSpec {
  readonly specNo: string;
  readonly versionNo: number;
  readonly versions: ReadonlyArray<SpecVersionSummary>;
}

/** The quote a request is for when the dialog opens from the quote: it may be no item yet. */
export interface SampleQuote {
  readonly quoteNo: number;
  readonly reference: string;
}

/**
 * Log that a customer asked for a sample of a spec version, or of a quote. With `spec` or
 * `quote` what it is of is fixed; without, staff search for the item, among the customer's own
 * when it opens from their page.
 */
export function NewSampleDialog({
  open,
  onOpenChange,
  spec,
  quote,
  customerCode,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly spec?: SampleSpec | undefined;
  readonly quote?: SampleQuote | undefined;
  /** Offers only this customer's items. */
  readonly customerCode?: CustomerCode | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open && (
          <NewSampleForm
            spec={spec}
            quote={quote}
            customerCode={customerCode}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewSampleForm({
  spec,
  quote,
  customerCode,
  onDone,
}: {
  readonly spec: SampleSpec | undefined;
  readonly quote: SampleQuote | undefined;
  readonly customerCode: CustomerCode | undefined;
  readonly onDone: () => void;
}) {
  const create = useAtomSet(createSpecSampleMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const [picked, setPicked] = useState<SpecSummary | null>(null);
  const [includeApproved, setIncludeApproved] = useState(false);

  // Whoever logs the request usually asked for it, and is told when it is made.
  const { user } = useAccess();
  const defaultValues: SampleRequestValues = {
    specNo: spec?.specNo ?? "",
    versionNo: spec ? String(spec.versionNo) : "",
    quantity: undefined,
    requestedBy: user.name,
    requestedOn: todayIso(),
    dueOn: "",
    notes: "",
  };

  const form = useSampleRequestForm(defaultValues, async (value) => {
    setServerError(null);
    if (quote === undefined && value.specNo === "") {
      setServerError("Choose the item the sample is of.");
      return;
    }
    if (value.dueOn && value.dueOn < value.requestedOn) {
      setServerError("The due date is before the date the sample was asked for.");
      return;
    }
    const requestedBy = value.requestedBy.trim();
    const notes = value.notes.trim();
    const exit = await create({
      payload: {
        ...(quote === undefined
          ? {
              specNo: value.specNo,
              ...(value.versionNo ? { versionNo: Number(value.versionNo) } : {}),
            }
          : { quoteNo: quote.quoteNo }),
        requestedOn: toIsoDate(value.requestedOn),
        ...(value.dueOn ? { dueOn: toIsoDate(value.dueOn) } : {}),
        ...(value.quantity !== undefined ? { quantity: value.quantity } : {}),
        ...(requestedBy ? { requestedBy } : {}),
        ...(notes ? { notes } : {}),
      },
      reactivityKeys: [specSamplesKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Sample ${exit.value.sampleNo} requested`, {
        description: capitalised(sampleSubject(exit.value)),
      });
      onDone();
      return;
    }
    setServerError(describeExit(exit));
  });

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>New sample request</DialogTitle>
        <DialogDescription>
          {quote
            ? `A sample of quote ${quote.reference}, which goes on its item once it is converted.`
            : spec
              ? `A sample of item ${spec.specNo} for the customer to approve or reject.`
              : "A sample of an item for the customer to approve or reject."}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-2">
        {quote ? null : spec ? (
          <VersionSelect
            form={form}
            specNo={spec.specNo}
            versions={spec.versions}
            className="sm:col-span-2"
          />
        ) : (
          <>
            <form.Field name="specNo">
              {(field) => {
                const invalid = field.state.meta.isTouched && field.state.meta.errors.length > 0;
                return (
                  <Field data-invalid={invalid || undefined} className="sm:col-span-2">
                    <FieldLabel htmlFor="sample-spec">Item</FieldLabel>
                    <SpecPicker
                      id="sample-spec"
                      value={picked}
                      includeApproved={includeApproved}
                      customerCode={customerCode}
                      onChange={(s) => {
                        setPicked(s);
                        field.handleChange(s.specNo);
                        field.handleBlur();
                        form.setFieldValue("versionNo", String(s.versionNo));
                      }}
                    />
                    {invalid && <FieldError>Choose an item</FieldError>}
                  </Field>
                );
              }}
            </form.Field>
            <Field orientation="horizontal" className="sm:col-span-2">
              <Checkbox
                id="sample-include-approved"
                checked={includeApproved}
                onCheckedChange={(checked) => {
                  const include = checked === true;
                  setIncludeApproved(include);
                  if (!include && picked && isApproved(picked.status)) {
                    setPicked(null);
                    form.setFieldValue("specNo", "");
                    form.setFieldValue("versionNo", "");
                  }
                }}
              />
              <FieldContent>
                <FieldLabel htmlFor="sample-include-approved" className="font-normal">
                  Include approved items
                </FieldLabel>
                <FieldDescription>
                  Approved and live items, for a sample of a product you already make.
                </FieldDescription>
              </FieldContent>
            </Field>
            {picked && <PickedVersionSelect form={form} specNo={picked.specNo} />}
          </>
        )}
        <form.AppField name="quantity">
          {(f) => <f.NumberField label="Quantity" min={0} step={1} placeholder="0" />}
        </form.AppField>
        <form.AppField name="requestedBy">
          {(f) => (
            <f.StaffField
              label="Requested by"
              fill="name"
              placeholder="Who asked for it"
              description="Told when the sample is made."
            />
          )}
        </form.AppField>
        <form.AppField name="requestedOn">
          {(f) => <f.TextField label="Requested on" type="date" />}
        </form.AppField>
        <form.AppField name="dueOn">{(f) => <f.TextField label="Due" type="date" />}</form.AppField>
        <form.AppField name="notes">
          {(f) => (
            <f.TextareaField
              label="Notes"
              rows={2}
              className="sm:col-span-2"
              placeholder="e.g. Two plain, one printed, for a trial pack"
            />
          )}
        </form.AppField>
      </div>

      <ServerError message={serverError} />

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Request sample</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

function useSampleRequestForm(
  defaultValues: SampleRequestValues,
  onSubmit: (value: SampleRequestValues) => Promise<void>,
) {
  return useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(SampleRequestForm) },
    onSubmit: ({ value }) => onSubmit(value),
  });
}

type SampleForm = ReturnType<typeof useSampleRequestForm>;

function VersionSelect({
  form,
  specNo,
  versions,
  className,
}: {
  readonly form: SampleForm;
  readonly specNo: string;
  readonly versions: ReadonlyArray<SpecVersionSummary>;
  readonly className?: string;
}) {
  const options = [...versions]
    .sort((a, b) => b.versionNo - a.versionNo)
    .map((v) => ({
      value: String(v.versionNo),
      label: `${itemNumber(specNo, v.versionNo)}${v.versionReason ? ` · ${v.versionReason}` : ""}`,
    }));
  return (
    <form.AppField name="versionNo">
      {(f) => (
        <f.SelectField
          label="Version"
          placeholder="Latest"
          options={options}
          className={className}
        />
      )}
    </form.AppField>
  );
}

function PickedVersionSelect({
  form,
  specNo,
}: {
  readonly form: SampleForm;
  readonly specNo: string;
}) {
  const result = useAtomValue(specQuery(specNo));
  const versions = AsyncResult.isSuccess(result) ? result.value.versions : [];
  if (versions.length <= 1) return null;
  return (
    <VersionSelect form={form} specNo={specNo} versions={versions} className="sm:col-span-2" />
  );
}

/**
 * Search the spec catalogue by number, customer, reference or description. Approved and live
 * specs are left out unless `includeApproved`.
 */
function SpecPicker({
  id,
  value,
  includeApproved,
  customerCode,
  onChange,
}: {
  readonly id?: string;
  readonly value: SpecSummary | null;
  readonly includeApproved: boolean;
  readonly customerCode: CustomerCode | undefined;
  readonly onChange: (spec: SpecSummary) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(draft.trim()), 250);
    return () => clearTimeout(timer);
  }, [draft]);
  const result = useAtomValue(
    specSearchQuery(search, includeApproved ? undefined : notApprovedStatuses, customerCode),
  );
  const rows = AsyncResult.isSuccess(result) ? result.value.rows : [];
  const [noItems, noUnapproved] = customerCode
    ? ["None of this customer's items", "None of this customer's unapproved items"]
    : ["No items", "No unapproved items"];
  const [highlighted, setHighlighted] = useState("");
  useHighlightedRow(
    setHighlighted,
    search,
    rows.map((s) => String(s.specNo)),
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-auto min-h-9 w-full justify-between px-3 py-1.5 font-normal"
        >
          {value ? (
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="font-mono text-[12.5px] font-medium">{value.specNo}</span>
              <span className="text-muted-foreground truncate text-sm">
                {value.customerName} · {value.description || value.customerRef}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">Choose an item…</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-80 p-0" align="start">
        <Command shouldFilter={false} value={highlighted} onValueChange={setHighlighted}>
          <CommandInput
            placeholder="Item no., customer ref or description…"
            value={draft}
            onValueChange={setDraft}
          />
          <CommandList>
            <CommandEmpty>
              {!AsyncResult.isSuccess(result)
                ? "Searching…"
                : includeApproved
                  ? `${noItems} match.`
                  : `${noUnapproved} match. Tick “Include approved items” to look through those too.`}
            </CommandEmpty>
            <CommandGroup>
              {rows.map((s) => (
                <CommandItem
                  key={s.specNo}
                  value={String(s.specNo)}
                  onSelect={() => {
                    onChange(s);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn(
                      "size-4",
                      s.specNo === value?.specNo ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <span className="font-mono text-[12.5px] font-medium">
                    {itemNumber(s.specNo, s.versionNo)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {s.description || s.customerRef || "—"}
                    <span className="text-muted-foreground ml-2 text-xs">
                      {formatDimensions(s.length16ths, s.width16ths, s.depth16ths)}
                    </span>
                  </span>
                  <span className="text-muted-foreground font-mono text-[11.5px]">
                    {s.customerCode}
                  </span>
                  <SpecStatusBadge status={s.status} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------------------
// Change a pending request

const SampleChangeForm = Schema.Struct({
  quantity: SampleRequestForm.fields.quantity,
  requestedBy: Schema.String,
  dueOn: SampleRequestForm.fields.dueOn,
  notes: Schema.String,
});

/** Change the quantity, who asked, the due date or the notes of a pending sample request. */
export function EditSampleDialog({
  sample,
  onOpenChange,
}: {
  readonly sample: SpecSample | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={sample !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {sample && <EditSampleFields sample={sample} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function EditSampleFields({
  sample,
  onDone,
}: {
  readonly sample: SpecSample;
  readonly onDone: () => void;
}) {
  const update = useAtomSet(updateSpecSampleMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: {
      quantity: sample.quantity as number | undefined,
      requestedBy: sample.requestedBy,
      dueOn: sample.dueOn ?? "",
      notes: sample.notes,
    },
    validators: { onChange: Schema.toStandardSchemaV1(SampleChangeForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      if (value.dueOn && value.dueOn < sample.requestedOn) {
        setServerError("The due date is before the date the sample was asked for.");
        return;
      }
      const requestedBy = value.requestedBy.trim();
      const exit = await update({
        payload: {
          id: sample.id,
          quantity: value.quantity ?? 0,
          dueOn: value.dueOn ? toIsoDate(value.dueOn) : null,
          notes: value.notes.trim(),
          // Blank for staff who can't see contacts: only send it when it was changed.
          ...(requestedBy !== sample.requestedBy ? { requestedBy } : {}),
        },
        reactivityKeys: [specSamplesKey, productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Sample ${exit.value.sampleNo} changed`, {
          description: capitalised(sampleSubject(exit.value)),
        });
        onDone();
        return;
      }
      setServerError(describeExit(exit));
    },
  });

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Change sample request</DialogTitle>
        <DialogDescription>
          Sample {sample.sampleNo} of {sampleSubject(sample)}, requested {date(sample.requestedOn)}.
          {sample.job !== null &&
            (sample.job.status === "complete"
              ? ` Job ${sample.job.woNo} has made it, so its quantity and due date no longer change.`
              : ` Job ${sample.job.woNo} follows a new due date, and a new quantity until work starts on it.`)}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="quantity">
          {(f) => <f.NumberField label="Quantity" min={0} step={1} placeholder="0" />}
        </form.AppField>
        <form.AppField name="requestedBy">
          {(f) => <f.StaffField label="Requested by" fill="name" placeholder="Who asked for it" />}
        </form.AppField>
        <form.AppField name="dueOn">{(f) => <f.TextField label="Due" type="date" />}</form.AppField>
        <form.AppField name="notes">
          {(f) => <f.TextareaField label="Notes" rows={2} className="sm:col-span-2" />}
        </form.AppField>
      </div>

      <ServerError message={serverError} />

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save changes</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------------------
// Reply

const SampleReplyForm = Schema.Struct({
  status: Schema.String.check(
    Schema.isPattern(/^(approved|rejected)$/, { message: "Choose approved or rejected" }),
  ),
  repliedBy: Schema.String,
  repliedOn: Schema.String.check(
    Schema.isPattern(ISO_DATE, { message: "Pick the date the customer replied" }),
  ),
  replyNotes: Schema.String,
});

/** Record whether the customer approved or rejected a pending sample. */
export function SampleReplyDialog({
  sample,
  onOpenChange,
}: {
  readonly sample: SpecSample | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={sample !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {sample && <SampleReplyFields sample={sample} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SampleReplyFields({
  sample,
  onDone,
}: {
  readonly sample: SpecSample;
  readonly onDone: () => void;
}) {
  const reply = useAtomSet(replySpecSampleMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: {
      status: "",
      repliedBy: "",
      repliedOn: todayIso(),
      replyNotes: "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(SampleReplyForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      if (value.status !== "approved" && value.status !== "rejected") return;
      if (value.repliedOn < sample.requestedOn) {
        setServerError("The reply date is before the sample was asked for.");
        return;
      }
      const repliedBy = value.repliedBy.trim();
      const replyNotes = value.replyNotes.trim();
      const exit = await reply({
        payload: {
          id: sample.id,
          status: value.status,
          repliedOn: toIsoDate(value.repliedOn),
          ...(repliedBy ? { repliedBy } : {}),
          ...(replyNotes ? { replyNotes } : {}),
        },
        reactivityKeys: [specSamplesKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Sample ${exit.value.sampleNo} ${exit.value.status}`, {
          description: capitalised(sampleSubject(exit.value)),
        });
        onDone();
        return;
      }
      setServerError(describeExit(exit));
    },
  });

  useDirtyDialog(useFormDirty(form));
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Record reply</DialogTitle>
        <DialogDescription>
          Sample {sample.sampleNo} of {sampleSubject(sample)}
          {sample.quantity > 0 ? ` (${formatInteger(sample.quantity)} off)` : ""}, requested{" "}
          {date(sample.requestedOn)}.
        </DialogDescription>
      </DialogHeader>

      {(sample.job?.status === "open" || sample.job?.status === "in_progress") && (
        <p role="status" className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2 text-sm">
          Job {sample.job.woNo} is still making this sample. Recording the reply leaves the job as
          it is; cancel or complete it if the sample is no longer needed.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <form.Field name="status">
          {(field) => {
            const invalid = field.state.meta.isTouched && field.state.meta.errors.length > 0;
            return (
              <Field data-invalid={invalid || undefined} className="sm:col-span-2">
                <FieldLabel>Customer's answer</FieldLabel>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  className="w-full"
                  value={field.state.value}
                  onValueChange={(v) => {
                    if (v) field.handleChange(v);
                    field.handleBlur();
                  }}
                >
                  <ReplyOption value="approved" icon={<PackageCheckIcon />}>
                    Approved
                  </ReplyOption>
                  <ReplyOption value="rejected" icon={<PackageXIcon />}>
                    Rejected
                  </ReplyOption>
                </ToggleGroup>
                {invalid && <FieldError>Choose approved or rejected</FieldError>}
              </Field>
            );
          }}
        </form.Field>
        <form.AppField name="repliedBy">
          {(f) => (
            <f.StaffField label="Approved or rejected by" fill="name" placeholder="Who replied" />
          )}
        </form.AppField>
        <form.AppField name="repliedOn">
          {(f) => <f.TextField label="Replied on" type="date" />}
        </form.AppField>
        <form.AppField name="replyNotes">
          {(f) => (
            <f.TextareaField
              label="Notes"
              rows={2}
              className="sm:col-span-2"
              placeholder="e.g. Flaps too short, needs 0.25 in. more"
            />
          )}
        </form.AppField>
      </div>

      <ServerError message={serverError} />

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save reply</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

function ReplyOption({
  value,
  icon,
  children,
}: {
  readonly value: string;
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <ToggleGroupItem value={value} className="flex-1">
      {icon}
      {children}
    </ToggleGroupItem>
  );
}

/** The "Record reply" button in a samples table; only pending samples can be answered. */
export function RecordReplyButton({
  sample,
  onClick,
}: {
  readonly sample: SpecSample;
  readonly onClick: (sample: SpecSample) => void;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 compact:h-6 compact:px-2 compact:text-xs"
      onClick={() => onClick(sample)}
      aria-label={`Record reply to sample ${sample.sampleNo} of ${sampleSubject(sample)}`}
    >
      Record reply
    </Button>
  );
}
