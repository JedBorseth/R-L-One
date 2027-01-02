import { useAtomValue } from "@effect/atom-react";
import {
  type CustomerCode,
  type SpecSample,
  SpecStatus,
  type SpecSummary,
  type SpecVersionSummary,
  sampleSubject,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { CheckIcon, ChevronsUpDownIcon, PackageCheckIcon, PackageXIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/customers/record-dialogs";
import { boxesFor, dayText } from "@/components/customers/record-form";
import { DialogFor } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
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
import { date, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { productionKey } from "@/rpc/production";
import {
  createSpecSampleMutation,
  replySpecSampleMutation,
  specQuery,
  specSamplesKey,
  specSearchQuery,
  updateSpecSampleMutation,
} from "@/rpc/specs";
import { SampleForm, sampleLine, toIsoDate } from "./sample-form";
import { formatDimensions, SpecStatusBadge } from "./spec-format";

/** "Of item 1234/1", under a toast. */
const ofWhat = (sample: SpecSample) => {
  const text = sampleSubject(sample);
  return { description: `${text.charAt(0).toUpperCase()}${text.slice(1)}` };
};

const isApproved = (status: SpecStatus) => status === "approved" || status === "live";

/** What the picker offers by default: a sample usually comes before the item is approved. */
const notApprovedStatuses = SpecStatus.literals.filter((status) => !isApproved(status));

const SampleChange = Schema.Struct({
  quantity: Schema.UndefinedOr(
    Schema.Number.check(
      Schema.isInt({ message: "Whole samples only" }),
      Schema.isGreaterThanOrEqualTo(0, { message: "Can't be negative" }),
    ),
  ),
  requestedBy: Schema.String,
  dueOn: Schema.String.check(Schema.isPattern(/^$|^\d{4}-\d{2}-\d{2}$/)),
  notes: Schema.String,
});

const SampleRequest = Schema.Struct({
  ...SampleChange.fields,
  specNo: Schema.String,
  versionNo: Schema.String,
  requestedOn: dayText("Pick the date it was asked for"),
});

const { Text, Area, Select, Staff, Amount } = boxesFor<typeof SampleRequest.Type>();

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

interface SampleOf {
  readonly spec?: SampleSpec | undefined;
  readonly quote?: SampleQuote | undefined;
  /** Offers only this customer's items. */
  readonly customerCode?: CustomerCode | undefined;
}

/**
 * Log that a customer asked for a sample of a spec version, or of a quote. With `spec` or
 * `quote` what it is of is fixed; without, staff search for the item, among the customer's own
 * when it opens from their page.
 */
export function NewSampleDialog({
  open,
  onOpenChange,
  ...of
}: SampleOf & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} className="sm:max-w-lg">
      {(close) => <NewSampleForm {...of} onDone={close} />}
    </FormDialog>
  );
}

function NewSampleForm({
  spec,
  quote,
  customerCode,
  onDone,
}: SampleOf & { readonly onDone: () => void }) {
  const { run, error, refuse } = useSave(createSpecSampleMutation, [specSamplesKey]);
  const [picked, setPicked] = useState<SpecSummary | null>(null);
  const [includeApproved, setIncludeApproved] = useState(false);

  // Whoever logs the request usually asked for it, and is told when it is made.
  const { user } = useAccess();
  const defaultValues: typeof SampleRequest.Type = {
    specNo: spec?.specNo ?? "",
    versionNo: spec ? String(spec.versionNo) : "",
    quantity: undefined,
    requestedBy: user.name,
    requestedOn: todayIso(),
    dueOn: "",
    notes: "",
  };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(SampleRequest) },
    onSubmit: async ({ value: { specNo, versionNo, quantity, requestedOn, dueOn, ...texts } }) => {
      if (quote === undefined && specNo === "") {
        return refuse("Choose the item the sample is of.");
      }
      if (dueOn && dueOn < requestedOn) {
        return refuse("The due date is before the date the sample was asked for.");
      }
      const requestedBy = texts.requestedBy.trim();
      const notes = texts.notes.trim();
      const saved = await run({
        ...(quote === undefined
          ? { specNo, ...(versionNo ? { versionNo: Number(versionNo) } : {}) }
          : { quoteNo: quote.quoteNo }),
        requestedOn: toIsoDate(requestedOn),
        ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
        ...(quantity !== undefined ? { quantity } : {}),
        ...(requestedBy ? { requestedBy } : {}),
        ...(notes ? { notes } : {}),
      });
      if (!saved) return;
      toast.success(`Sample ${saved.value.sampleNo} requested`, ofWhat(saved.value));
      onDone();
    },
  });

  return (
    <SampleForm
      form={form}
      title="New sample request"
      hint={
        quote
          ? `A sample of quote ${quote.reference}, which goes on its item once it is converted.`
          : spec
            ? `A sample of item ${spec.specNo} for the customer to approve or reject.`
            : "A sample of an item for the customer to approve or reject."
      }
      error={error}
      save="Request sample"
      onDone={onDone}
    >
      {quote ? null : spec ? (
        <VersionSelect specNo={spec.specNo} versions={spec.versions} />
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
          {picked && <PickedVersionSelect specNo={picked.specNo} />}
        </>
      )}
      <Amount name="quantity" label="Quantity" min={0} step={1} placeholder="0" />
      <Staff
        name="requestedBy"
        label="Requested by"
        fill="name"
        placeholder="Who asked for it"
        description="Told when the sample is made."
      />
      <Text name="requestedOn" label="Requested on" type="date" />
      <Text name="dueOn" label="Due" type="date" />
      <Area
        name="notes"
        label="Notes"
        rows={2}
        className="sm:col-span-2"
        placeholder="e.g. Two plain, one printed, for a trial pack"
      />
    </SampleForm>
  );
}

function VersionSelect({
  specNo,
  versions,
}: {
  readonly specNo: string;
  readonly versions: ReadonlyArray<SpecVersionSummary>;
}) {
  const options = [...versions]
    .sort((a, b) => b.versionNo - a.versionNo)
    .map((v) => ({
      value: String(v.versionNo),
      label: `${itemNumber(specNo, v.versionNo)}${v.versionReason ? ` · ${v.versionReason}` : ""}`,
    }));
  return (
    <Select
      name="versionNo"
      label="Version"
      none="Latest"
      options={options}
      className="sm:col-span-2"
    />
  );
}

function PickedVersionSelect({ specNo }: { readonly specNo: string }) {
  const result = useAtomValue(specQuery(specNo));
  const versions = AsyncResult.isSuccess(result) ? result.value.versions : [];
  return versions.length > 1 && <VersionSelect specNo={specNo} versions={versions} />;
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
  readonly id: string;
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
  // Until the list is of what is typed, Enter must not pick from the one before it.
  const loading = search !== draft.trim() || !AsyncResult.isSuccess(result);
  const rows = !loading && AsyncResult.isSuccess(result) ? result.value.rows : [];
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
              {loading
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
                    className={`size-4 ${s.specNo === value?.specNo ? "opacity-100" : "opacity-0"}`}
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

interface OfSample {
  readonly sample: SpecSample | null;
  readonly onOpenChange: (open: boolean) => void;
}

interface SampleFields {
  readonly sample: SpecSample;
  readonly onDone: () => void;
}

/** Change the quantity, who asked, the due date or the notes of a pending sample request. */
export function EditSampleDialog({ sample, onOpenChange }: OfSample) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={sample} onClose={close} className="sm:max-w-lg">
      {(shown) => <EditSampleFields sample={shown} onDone={close} />}
    </DialogFor>
  );
}

function EditSampleFields({ sample, onDone }: SampleFields) {
  const { run, error, refuse } = useSave(updateSpecSampleMutation, [specSamplesKey, productionKey]);
  const defaultValues: typeof SampleChange.Type = {
    quantity: sample.quantity,
    requestedBy: sample.requestedBy,
    dueOn: sample.dueOn ?? "",
    notes: sample.notes,
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(SampleChange) },
    onSubmit: async ({ value }) => {
      if (value.dueOn && value.dueOn < sample.requestedOn) {
        return refuse("The due date is before the date the sample was asked for.");
      }
      const requestedBy = value.requestedBy.trim();
      const saved = await run({
        id: sample.id,
        quantity: value.quantity ?? 0,
        dueOn: value.dueOn ? toIsoDate(value.dueOn) : null,
        notes: value.notes.trim(),
        // Blank for staff who can't see contacts: only send it when it was changed.
        ...(requestedBy !== sample.requestedBy ? { requestedBy } : {}),
      });
      if (!saved) return;
      toast.success(`Sample ${saved.value.sampleNo} changed`, ofWhat(saved.value));
      onDone();
    },
  });

  return (
    <SampleForm
      form={form}
      title="Change sample request"
      hint={
        <>
          Sample {sample.sampleNo} of {sampleSubject(sample)}, requested {date(sample.requestedOn)}.
          {sample.job !== null &&
            (sample.job.status === "complete"
              ? ` Job ${sample.job.woNo} has made it, so its quantity and due date no longer change.`
              : ` Job ${sample.job.woNo} follows a new due date, and a new quantity until work starts on it.`)}
        </>
      }
      error={error}
      save="Save changes"
      onDone={onDone}
    >
      <Amount name="quantity" label="Quantity" min={0} step={1} placeholder="0" />
      <Staff name="requestedBy" label="Requested by" fill="name" placeholder="Who asked for it" />
      <Text name="dueOn" label="Due" type="date" />
      <Area name="notes" label="Notes" rows={2} className="sm:col-span-2" />
    </SampleForm>
  );
}

const SampleReply = Schema.Struct({
  status: Schema.String.check(
    Schema.isPattern(/^(approved|rejected)$/, { message: "Choose approved or rejected" }),
  ),
  repliedBy: Schema.String,
  repliedOn: dayText("Pick the date the customer replied"),
  replyNotes: Schema.String,
});

const Reply = boxesFor<typeof SampleReply.Type>();

/** Record whether the customer approved or rejected a pending sample. */
export function SampleReplyDialog({ sample, onOpenChange }: OfSample) {
  const close = () => onOpenChange(false);
  return (
    <DialogFor on={sample} onClose={close} className="sm:max-w-lg">
      {(shown) => <SampleReplyFields sample={shown} onDone={close} />}
    </DialogFor>
  );
}

function SampleReplyFields({ sample, onDone }: SampleFields) {
  const { run, error, refuse } = useSave(replySpecSampleMutation, [specSamplesKey]);
  const form = useAppForm({
    defaultValues: { status: "", repliedBy: "", repliedOn: todayIso(), replyNotes: "" },
    validators: { onChange: Schema.toStandardSchemaV1(SampleReply) },
    onSubmit: async ({ value }) => {
      if (value.status !== "approved" && value.status !== "rejected") return;
      if (value.repliedOn < sample.requestedOn) {
        return refuse("The reply date is before the sample was asked for.");
      }
      const repliedBy = value.repliedBy.trim();
      const replyNotes = value.replyNotes.trim();
      const saved = await run({
        id: sample.id,
        status: value.status,
        repliedOn: toIsoDate(value.repliedOn),
        ...(repliedBy ? { repliedBy } : {}),
        ...(replyNotes ? { replyNotes } : {}),
      });
      if (!saved) return;
      const { sampleNo, status } = saved.value;
      toast.success(`Sample ${sampleNo} ${status}`, ofWhat(saved.value));
      onDone();
    },
  });

  return (
    <SampleForm
      form={form}
      title="Record reply"
      hint={sampleLine(sample)}
      note={
        (sample.job?.status === "open" || sample.job?.status === "in_progress") && (
          <p
            role="status"
            className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2 text-sm"
          >
            Job {sample.job.woNo} is still making this sample. Recording the reply leaves the job as
            it is; cancel or complete it if the sample is no longer needed.
          </p>
        )
      }
      error={error}
      save="Save reply"
      onDone={onDone}
    >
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
                <ToggleGroupItem value="approved" className="flex-1">
                  <PackageCheckIcon />
                  Approved
                </ToggleGroupItem>
                <ToggleGroupItem value="rejected" className="flex-1">
                  <PackageXIcon />
                  Rejected
                </ToggleGroupItem>
              </ToggleGroup>
              {invalid && <FieldError>Choose approved or rejected</FieldError>}
            </Field>
          );
        }}
      </form.Field>
      <Reply.Staff
        name="repliedBy"
        label="Approved or rejected by"
        fill="name"
        placeholder="Who replied"
      />
      <Reply.Text name="repliedOn" label="Replied on" type="date" />
      <Reply.Area
        name="replyNotes"
        label="Notes"
        rows={2}
        className="sm:col-span-2"
        placeholder="e.g. Flaps too short, needs 0.25 in. more"
      />
    </SampleForm>
  );
}
