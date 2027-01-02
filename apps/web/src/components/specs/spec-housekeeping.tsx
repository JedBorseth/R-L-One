import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  CustomerCode,
  IsoDate,
  SpecArchivePreview,
  SpecDeletionCheck,
  SpecDetail,
  SpecEvent,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowRightLeftIcon,
  CopyIcon,
  HashIcon,
  HistoryIcon,
  type LucideIcon,
  PencilIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import { type ComponentProps, type ComponentType, useState } from "react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { FormDialog, useDialogs } from "@/components/customers/record-dialogs";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { SaveForm } from "@/components/save-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { date, dateTime, formatInteger, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import {
  deleteSpecsMutation,
  previewSpecDeletionLookup,
  specDeletionKeys,
  specDeletionsAtom,
} from "@/rpc/price-changes";
import {
  archiveOldSpecsMutation,
  archiveSpecMutation,
  cloneSpecMutation,
  moveSpecMutation,
  previewSpecArchiveMutation,
  renumberSpecMutation,
  specEventsQuery,
  specsKey,
} from "@/rpc/specs";
import { type SpecFormProps, specDialog } from "./spec-dialog";
import { SpecStatusBadge } from "./spec-format";

/** The message of a failed call's expected error, as the server gives it. */
const failure = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return null;
  const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
    | { readonly _tag?: string; readonly message?: string; readonly entity?: string }
    | undefined;
  if (error?._tag === "NotFound") return `${error.entity ?? "Record"} not found.`;
  if (error?.message) return error.message.endsWith(".") ? error.message : `${error.message}.`;
  return describeCause(exit.cause);
};

const items = (n: number) => `${formatInteger(n)} item${n === 1 ? "" : "s"}`;

/** What an item's page is opened with after a change to its number. */
const itemPage = (specNo: string) =>
  ({ to: "/specs/$specNo", params: { specNo }, search: {} }) as const;

/** Copy, renumber, move to another customer, archive or restore, in the item page's header. */
export function SpecHousekeepingActions({ spec }: { readonly spec: SpecDetail }) {
  const { canCall } = useAccess();
  const { show, opens } = useDialogs<"copy" | "renumber" | "move" | "archive">();
  const canArchive = canCall("archiveSpec") && !spec.archived;
  const actions = [
    ["copy", CopyIcon, "Copy", canCall("cloneSpec")],
    ["renumber", HashIcon, "Renumber", canCall("renumberSpec")],
    ["move", ArrowRightLeftIcon, "Move", canArchive && canCall("moveSpec")],
    ["archive", ArchiveIcon, "Archive", canArchive],
  ] as const;
  return (
    <>
      {actions.map(
        ([name, Icon, label, may]) =>
          may && (
            <Button key={name} variant="outline" size="sm" onClick={() => show(name)}>
              <Icon />
              {label}
            </Button>
          ),
      )}
      {spec.archived && <RestoreSpecButton specNo={spec.specNo} size="sm" />}
      <CopyDialog spec={spec} {...opens("copy")} />
      <MoveDialog spec={spec} {...opens("move")} />
      <RenumberDialog spec={spec} {...opens("renumber")} />
      <ArchiveDialog spec={spec} {...opens("archive")} />
    </>
  );
}

const CopyDialog = specDialog(CopyForm, { className: "sm:max-w-md" });
const MoveDialog = specDialog(MoveForm, { className: "sm:max-w-md" });
const RenumberDialog = specDialog(RenumberForm, { className: "sm:max-w-md" });
const ArchiveDialog = specDialog(ArchiveForm, { className: "sm:max-w-md" });

function CopyForm({ spec, onDone }: SpecFormProps) {
  const navigate = useNavigate();
  const clone = useSave(cloneSpecMutation, [specsKey], failure);
  const [customerCode, setCustomerCode] = useState<string>(spec.customerCode);
  const other = customerCode !== spec.customerCode;

  const submit = async () => {
    const copied = await clone.run({
      specNo: spec.specNo,
      versionNo: spec.versionNo,
      ...(other ? { customerCode: customerCode as CustomerCode } : {}),
    });
    if (!copied) return;
    const { specNo, customerName } = copied.value;
    toast.success(`Copied to item ${specNo}`, { description: `${customerName} · pending` });
    onDone();
    void navigate(itemPage(specNo));
  };

  return (
    <SaveForm
      title={<>Copy item {itemNumber(spec.specNo, spec.versionNo)}</>}
      hint="The copy gets a new item number and starts pending, with this version's design, route, price breaks and charges. Customer prices, stock and orders stay with this item."
      state={clone}
      onSave={submit}
      onCancel={onDone}
      save="Copy item"
      saving="Copying…"
    >
      <Labelled id="copy-spec-customer" label="Customer">
        <CustomerPicker
          id="copy-spec-customer"
          value={customerCode}
          fallbackName={spec.customerName}
          allowNone={false}
          onChange={(code) => {
            setCustomerCode(code ?? spec.customerCode);
            clone.refuse(null);
          }}
        />
        <p className="text-muted-foreground text-xs">
          {other
            ? "For another customer, what is this customer's is left blank: references, delivery address, contact, print plate, special requirements, notes, and fixed prices and pallet quantity. Check the description and job notes for anything else of theirs."
            : "Same customer: a variant of this design under a new number."}
        </p>
      </Labelled>
    </SaveForm>
  );
}

function ReasonBox({
  id,
  ...input
}: { readonly id: string } & Pick<ComponentProps<typeof Input>, "value" | "onChange">) {
  return (
    <Labelled id={id} label="Reason">
      <Input
        id={id}
        placeholder="Optional; kept in the item's history"
        autoComplete="off"
        maxLength={200}
        {...input}
      />
    </Labelled>
  );
}

function MoveForm({ spec, onDone }: SpecFormProps) {
  const move = useSave(moveSpecMutation, [specsKey], failure);
  const [customerCode, setCustomerCode] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const submit = async () => {
    if (customerCode === null) return move.refuse("Choose the customer to move it to.");
    const moved = await move.run({
      specNo: spec.specNo,
      customerCode: customerCode as CustomerCode,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    });
    if (!moved) return;
    toast.success(`Item ${spec.specNo} moved to ${moved.value.customerName}`);
    onDone();
  };

  return (
    <SaveForm
      title={<>Move item {spec.specNo} to another customer</>}
      hint={`Every version moves, keeping its number. Past orders stay with ${spec.customerName}; ${spec.customerName}'s prices for it stop being used, and the delivery address and contact are cleared. An item with open orders, open jobs or stock can't be moved.`}
      state={move}
      onSave={submit}
      onCancel={onDone}
      save="Move item"
      saving="Moving…"
    >
      <Labelled id="move-spec-customer" label="New customer">
        <CustomerPicker
          id="move-spec-customer"
          value={customerCode}
          allowNone={false}
          placeholder="Choose a customer"
          invalid={move.error !== null && customerCode === null}
          onChange={(code) => {
            setCustomerCode(code);
            move.refuse(null);
          }}
        />
      </Labelled>
      <ReasonBox id="move-spec-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
    </SaveForm>
  );
}

function RenumberForm({ spec, onDone }: SpecFormProps) {
  const navigate = useNavigate();
  const renumber = useSave(renumberSpecMutation, [specsKey]);
  const [newNo, setNewNo] = useState<string>(spec.specNo);
  const [reason, setReason] = useState("");
  const typed = newNo.trim().toUpperCase();

  const submit = async () => {
    if (!/^[A-Z0-9][A-Z0-9.-]{0,23}$/.test(typed)) {
      return renumber.refuse("Type the new item number: letters and digits, like ABC1000.");
    }
    if (typed === spec.specNo) {
      return renumber.refuse(`Item ${spec.specNo} already has that number.`);
    }
    const saved = await renumber.run({
      specNo: spec.specNo,
      newSpecNo: typed,
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    });
    if (!saved) return;
    toast.success(`Item ${spec.specNo} is now ${saved.value.specNo}`);
    onDone();
    void navigate({ ...itemPage(saved.value.specNo), replace: true });
  };

  return (
    <SaveForm
      title={<>Renumber item {spec.specNo}</>}
      hint={`Every version takes the new number, and so do its stock, quotes, orders, jobs, purchase orders, shipments and invoices. Search still finds it by ${spec.specNo}, and its history keeps the change. Labels and paperwork already printed keep the old number.`}
      state={renumber}
      onSave={submit}
      onCancel={onDone}
      save="Renumber item"
      saving="Renumbering…"
    >
      <Labelled id="renumber-spec-no" label="New item number">
        <Input
          id="renumber-spec-no"
          value={newNo}
          onChange={(e) => {
            setNewNo(e.target.value.toUpperCase());
            renumber.refuse(null);
          }}
          className="font-mono"
          autoComplete="off"
          maxLength={24}
          aria-invalid={renumber.error !== null}
        />
      </Labelled>
      <ReasonBox
        id="renumber-spec-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </SaveForm>
  );
}

function ArchiveForm({ spec, onDone }: SpecFormProps) {
  const { run, busy, error } = useSave(archiveSpecMutation, [specsKey], failure);
  const submit = async () => {
    if (!(await run({ specNo: spec.specNo, archived: true }))) return;
    toast.success(`Item ${spec.specNo} archived`);
    onDone();
  };
  return (
    <div className="grid gap-5">
      <DialogHead title={<>Archive item {spec.specNo}?</>}>
        It leaves the current list and can't be changed while archived. It stays on file under
        Archived and can be restored at any time.
      </DialogHead>
      <Refusal message={error} />
      <DialogButtons
        onCancel={onDone}
        locked={busy}
        save={busy ? "Archiving…" : "Archive item"}
        disabled={busy}
        onSave={submit}
      />
    </div>
  );
}

/** Restores an archived item, in its page's header and the list's quick look. */
export function RestoreSpecButton({
  specNo,
  size = "default",
}: {
  readonly specNo: string;
  readonly size?: "default" | "sm";
}) {
  const archive = useAtomSet(archiveSpecMutation, { mode: "promiseExit" });
  const canRestore = useAccess().canCall("archiveSpec");
  const [pending, setPending] = useState(false);
  const restore = async () => {
    setPending(true);
    const exit = await archive({
      payload: { specNo, archived: false },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) toast.success(`Item ${specNo} restored`);
    else toast.error("Couldn't restore the item", { description: failure(exit) });
  };
  if (!canRestore) return null;
  return (
    <Button variant="outline" size={size} onClick={restore} disabled={pending}>
      <ArchiveRestoreIcon />
      {pending ? "Restoring…" : "Restore"}
    </Button>
  );
}

const eventIcon: Record<SpecEvent["kind"], LucideIcon> = {
  copied_from: CopyIcon,
  copied_to: CopyIcon,
  moved: ArrowRightLeftIcon,
  renumbered: HashIcon,
  archived: ArchiveIcon,
  restored: ArchiveRestoreIcon,
  ai_reviewed: SparklesIcon,
  design_changed: PencilIcon,
};

function SpecLink({ specNo }: { readonly specNo: string | null }) {
  if (specNo === null) return <span>another item</span>;
  return (
    <Link
      to="/specs/$specNo"
      params={{ specNo: String(specNo) }}
      search={{}}
      className="text-brand font-mono font-medium hover:underline"
    >
      {specNo}
    </Link>
  );
}

function EventText({ event }: { readonly event: SpecEvent }) {
  switch (event.kind) {
    case "copied_from":
    case "copied_to":
      return (
        <>
          Copied {event.kind === "copied_from" ? "from" : "to"} item{" "}
          <SpecLink specNo={event.otherSpecNo} />
        </>
      );
    case "moved":
      return (
        <>
          Moved from <Code>{event.fromCustomerCode}</Code> to <Code>{event.toCustomerCode}</Code>
        </>
      );
    case "renumbered":
      return (
        <>
          Renumbered from <Code>{event.fromItemNo}</Code> to <SpecLink specNo={event.toItemNo} />
        </>
      );
    case "archived":
      return "Archived";
    case "restored":
      return "Restored";
    case "ai_reviewed":
      return "AI conversion checked";
    case "design_changed":
      return "Changed after it was ordered";
  }
}

/** What happened to an item, newest first, with why where a reason was given. */
export function SpecHistory({ specNo }: { readonly specNo: string }) {
  const result = useAtomValue(specEventsQuery(specNo));
  const events = AsyncResult.isSuccess(result) ? result.value : undefined;
  return (
    <Panel title="Copies, moves, archiving and reasons for changes" className="w-full max-w-3xl">
      {AsyncResult.isFailure(result) ? (
        <p className="text-muted-foreground text-sm">Couldn't load the history.</p>
      ) : events === undefined ? (
        <p className="text-muted-foreground text-sm">Loading…</p>
      ) : events.length === 0 ? (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <HistoryIcon className="size-4" />
          Never copied, moved, archived, or changed after it was ordered.
        </p>
      ) : (
        <ol className="space-y-3" aria-label="Item history">
          {events.map((event) => {
            const Icon = eventIcon[event.kind];
            return (
              <li key={event.id} className="flex gap-3 text-sm">
                <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                <div className="min-w-0">
                  <div>
                    <EventText event={event} />
                  </div>
                  {event.note && <div className="text-muted-foreground">{event.note}</div>}
                  <div className="text-muted-foreground text-xs">
                    {dateTime(event.occurredAt)}
                    {event.byName && ` · ${event.byName}`}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

/** The same day two years ago. */
const twoYearsAgo = () => {
  const today = todayIso();
  return `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`;
};

/** One of the item list's clean-ups, in a dialog its button opens. */
function CleanUpButton({
  rpc,
  Icon,
  label,
  Form,
}: {
  readonly rpc: "archiveOldSpecs" | "deleteSpecs";
  readonly Icon: LucideIcon;
  readonly label: string;
  readonly Form: ComponentType<{ readonly onDone: () => void }>;
}) {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall(rpc)) return null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Icon />
        {label}
      </Button>
      <FormDialog open={open} onOpenChange={setOpen} className="sm:max-w-2xl">
        {(close) => <Form onDone={close} />}
      </FormDialog>
    </>
  );
}

/** Pick a cut-off (and a customer), preview the items, then archive them. */
export const ArchiveOldSpecsButton = () => (
  <CleanUpButton
    rpc="archiveOldSpecs"
    Icon={ArchiveIcon}
    label="Archive old items"
    Form={ArchiveOldSpecsForm}
  />
);

/** Check item numbers, then delete the unused ones for good (PCKs004). */
export const DeleteSpecsButton = () => (
  <CleanUpButton rpc="deleteSpecs" Icon={Trash2Icon} label="Delete items" Form={DeleteSpecsForm} />
);

/** A clean-up's buttons: first `check`, then `act` on the `found` it may. */
function CheckThenAct({
  onCancel,
  pending,
  found,
  check,
  act,
  acting,
}: {
  readonly onCancel: () => void;
  readonly pending: boolean;
  /** Null until it has been checked. */
  readonly found: number | null;
  readonly check: string;
  readonly act: string;
  readonly acting: string;
}) {
  return (
    <DialogButtons onCancel={onCancel} locked={pending}>
      {found === null ? (
        <Button type="submit" disabled={pending}>
          {pending ? "Checking…" : check}
        </Button>
      ) : (
        <Button type="submit" variant="destructive" disabled={pending || found === 0}>
          {pending ? acting : `${act} ${items(found)}`}
        </Button>
      )}
    </DialogButtons>
  );
}

const heads = (...names: ReadonlyArray<string>) => (
  <TableHeader>
    <TableRow>
      {names.map((name) => (
        <TableHead key={name}>{name}</TableHead>
      ))}
    </TableRow>
  </TableHeader>
);

function ArchiveOldSpecsForm({ onDone }: { readonly onDone: () => void }) {
  const check = useSave(previewSpecArchiveMutation, [], failure);
  const archive = useSave(archiveOldSpecsMutation, [specsKey], failure);
  const pending = check.busy || archive.busy;
  const [since, setSince] = useState(twoYearsAgo);
  const [customerCode, setCustomerCode] = useState<string | null>(null);
  const [preview, setPreview] = useState<SpecArchivePreview | null>(null);
  const count = preview?.candidates.length ?? 0;

  const changed = () => {
    setPreview(null);
    check.refuse(null);
    archive.refuse(null);
  };

  const submit = async () => {
    const cutOff = {
      notOrderedSince: since as IsoDate,
      ...(customerCode === null ? {} : { customerCode: customerCode as CustomerCode }),
    };
    if (preview === null) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) return check.refuse("Enter the date.");
      const found = await check.run(cutOff);
      if (found) setPreview(found.value);
      return;
    }
    const archived = await archive.run({
      ...cutOff,
      specNos: preview.candidates.map((c) => c.specNo),
    });
    if (!archived) return;
    const kept = count - archived.value.length;
    toast.success(
      `Archived ${items(archived.value.length)}`,
      kept > 0
        ? { description: `${formatInteger(kept)} changed since the preview and stayed current.` }
        : {},
    );
    onDone();
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(submit)}>
      <DialogHead title="Archive old items">
        Archives items created before the date that haven't been ordered since. Items with open
        orders, open jobs or stock stay current. Archived items stay on file under Archived and can
        be restored one by one.
      </DialogHead>
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled id="archive-since" label="Not ordered since">
          <Input
            id="archive-since"
            type="date"
            value={since}
            onChange={(e) => {
              setSince(e.target.value);
              changed();
            }}
          />
        </Labelled>
        <Labelled id="archive-customer" label="Customer">
          <CustomerPicker
            id="archive-customer"
            value={customerCode}
            noneLabel="All customers"
            placeholder="All customers"
            onChange={(code) => {
              setCustomerCode(code);
              changed();
            }}
          />
        </Labelled>
      </div>

      {preview && (
        <div className="grid gap-3">
          <p className="text-sm" aria-live="polite">
            <span className="font-medium">
              {count === 0 ? "No items to archive." : `${items(count)} will be archived.`}
            </span>
            {preview.held > 0 && (
              <span className="text-muted-foreground">
                {" "}
                {formatInteger(preview.held)} as old stay current: they have open orders, open jobs
                or stock.
              </span>
            )}
          </p>
          {count > 0 && (
            <div className="max-h-72 overflow-y-auto rounded-md border">
              <Table aria-label="Items to archive">
                {heads("Item", "Customer", "Description", "Status", "Created", "Last ordered")}
                <TableBody>
                  {preview.candidates.map((c) => (
                    <TableRow key={c.specNo}>
                      <TableCell>
                        <Code>{c.specNo}</Code>
                      </TableCell>
                      <TableCell className="max-w-[160px] truncate">
                        {c.customerName}{" "}
                        <span className="text-muted-foreground font-mono text-[11px]">
                          {c.customerCode}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-[180px] truncate">
                        {c.description || c.customerRef || "—"}
                      </TableCell>
                      <TableCell>
                        <SpecStatusBadge status={c.status} />
                      </TableCell>
                      <TableCell className="tabular">{date(c.createdOn)}</TableCell>
                      <TableCell className="tabular">
                        {c.lastOrderedOn ? date(c.lastOrderedOn) : "Never"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}

      <Refusal message={check.error ?? archive.error} />
      <CheckThenAct
        onCancel={onDone}
        pending={pending}
        found={preview && count}
        check="Preview"
        act="Archive"
        acting="Archiving…"
      />
    </form>
  );
}

function DeleteSpecsForm({ onDone }: { readonly onDone: () => void }) {
  const check = useSave(previewSpecDeletionLookup, [], failure);
  const remove = useSave(deleteSpecsMutation, specDeletionKeys, failure);
  const pending = check.busy || remove.busy;
  const [numbers, setNumbers] = useState("");
  const [reason, setReason] = useState("");
  const [checks, setChecks] = useState<ReadonlyArray<SpecDeletionCheck> | null>(null);
  const deletable = checks?.filter((c) => c.deletable) ?? [];

  const submit = async () => {
    if (checks === null) {
      const specNos = numbers
        .toUpperCase()
        .split(/[\s,;]+/)
        .filter(Boolean);
      if (specNos.length === 0) return check.refuse("Enter the item numbers to delete.");
      const found = await check.run({ specNos });
      if (found) setChecks(found.value);
      return;
    }
    if (reason.trim() === "") return remove.refuse("Give the reason for deleting them.");
    const deleted = await remove.run({
      specNos: deletable.map((c) => c.specNo),
      reason: reason.trim(),
    });
    if (!deleted) return;
    toast.success(`Deleted ${items(deleted.value.length)}`);
    onDone();
  };

  return (
    <form noValidate className="grid gap-5" onSubmit={submits(submit)}>
      <DialogHead title="Delete items">
        Deletes items for good, with every version. An item that has been ordered, made, bought or
        stocked, has a price list, came from a quote, is part of a kit or had a price increase is
        refused: archive it instead. Each deleted item is kept in the deletion log below.
      </DialogHead>
      <Labelled id="delete-spec-numbers" label="Item numbers">
        <Textarea
          id="delete-spec-numbers"
          rows={3}
          value={numbers}
          placeholder="One or more, separated by spaces, commas or new lines"
          onChange={(e) => {
            setNumbers(e.target.value);
            setChecks(null);
            check.refuse(null);
            remove.refuse(null);
          }}
        />
      </Labelled>
      {checks && (
        <div className="max-h-64 overflow-y-auto rounded-md border">
          <Table aria-label="Items to delete">
            {heads("Item", "Customer", "Description", "Delete?")}
            <TableBody>
              {checks.map((c) => (
                <TableRow key={c.specNo}>
                  <TableCell>
                    <Code>{c.specNo}</Code>
                  </TableCell>
                  <TableCell className="max-w-[160px] truncate">
                    {c.customerCode ? `${c.customerName} (${c.customerCode})` : "—"}
                  </TableCell>
                  <TableCell className="max-w-[160px] truncate">{c.description || "—"}</TableCell>
                  <TableCell className={c.deletable ? "" : "text-muted-foreground"}>
                    {c.deletable
                      ? `Yes, ${c.versions} version${c.versions === 1 ? "" : "s"}`
                      : c.refusal}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {deletable.length > 0 && (
        <Labelled id="delete-spec-reason" label="Reason">
          <Input
            id="delete-spec-reason"
            value={reason}
            maxLength={500}
            placeholder="Kept in the deletion log"
            onChange={(e) => setReason(e.target.value)}
          />
        </Labelled>
      )}
      <Refusal message={check.error ?? remove.error} />
      <RecentDeletions />
      <CheckThenAct
        onCancel={onDone}
        pending={pending}
        found={checks && deletable.length}
        check="Check"
        act="Delete"
        acting="Deleting…"
      />
    </form>
  );
}

/** The deletion log: what was deleted, by whom, when and why. */
function RecentDeletions() {
  const result = useAtomValue(specDeletionsAtom);
  const rows = AsyncResult.isSuccess(result) ? result.value.slice(0, 20) : [];
  if (rows.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="text-muted-foreground cursor-pointer">Deletion log</summary>
      <ul className="mt-2 grid max-h-40 gap-1 overflow-y-auto" aria-label="Deletion log">
        {rows.map((d) => (
          <li key={d.id}>
            <Code>{d.specNo}</Code> {d.customerCode} · {d.reason}
            <span className="text-muted-foreground">
              {" "}
              · {dateTime(d.deletedAt)}
              {d.deletedBy && ` · ${d.deletedBy}`}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
