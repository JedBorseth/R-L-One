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
import { useState } from "react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { CustomerPicker } from "@/components/quotes/quote-header";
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
import { Label } from "@/components/ui/label";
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
import { describeCause, describeExit } from "@/lib/errors";
import { date, dateTime, formatInteger, todayIso } from "@/lib/format";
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
import { SpecStatusBadge } from "./spec-format";

/** The message of a failed call's expected error, or a fallback. */
const failure = (exit: Exit.Exit<unknown, unknown>, fallback?: string) => {
  if (Exit.isSuccess(exit)) return null;
  const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
    | { readonly _tag?: string; readonly message?: string; readonly entity?: string }
    | undefined;
  if (error?._tag === "NotFound") return `${error.entity ?? "Record"} not found.`;
  if (error?.message) return error.message.endsWith(".") ? error.message : `${error.message}.`;
  return fallback ?? describeCause(exit.cause);
};

/* ------------------------------------------------------------------------------------------ */
/* Header actions on the spec page                                                            */
/* ------------------------------------------------------------------------------------------ */

type Open = "copy" | "move" | "renumber" | "archive" | null;

/**
 * Copy, move to another customer, renumber, archive or restore: the spec page's header
 * actions.
 */
export function SpecHousekeepingActions({ spec }: { readonly spec: SpecDetail }) {
  const { canCall } = useAccess();
  const [open, setOpen] = useState<Open>(null);
  const archive = useAtomSet(archiveSpecMutation, { mode: "promiseExit" });
  const [restoring, setRestoring] = useState(false);
  const close = (next: boolean) => {
    if (!next) setOpen(null);
  };

  const restore = async () => {
    setRestoring(true);
    const exit = await archive({
      payload: { specNo: spec.specNo, archived: false },
      reactivityKeys: [specsKey],
    });
    setRestoring(false);
    if (Exit.isSuccess(exit)) toast.success(`Item ${spec.specNo} restored`);
    else toast.error("Couldn't restore the item", { description: failure(exit) });
  };

  return (
    <>
      {canCall("cloneSpec") && (
        <Button variant="outline" size="sm" onClick={() => setOpen("copy")}>
          <CopyIcon />
          Copy
        </Button>
      )}
      {canCall("renumberSpec") && (
        <Button variant="outline" size="sm" onClick={() => setOpen("renumber")}>
          <HashIcon />
          Renumber
        </Button>
      )}
      {!canCall("archiveSpec") ? null : spec.archived ? (
        <Button variant="outline" size="sm" onClick={restore} disabled={restoring}>
          <ArchiveRestoreIcon />
          {restoring ? "Restoring…" : "Restore"}
        </Button>
      ) : (
        <>
          {canCall("moveSpec") && (
            <Button variant="outline" size="sm" onClick={() => setOpen("move")}>
              <ArrowRightLeftIcon />
              Move
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setOpen("archive")}>
            <ArchiveIcon />
            Archive
          </Button>
        </>
      )}
      <Dialog open={open === "copy"} onOpenChange={close}>
        <DialogContent className="sm:max-w-md">
          {open === "copy" && <CopyForm spec={spec} onDone={() => setOpen(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={open === "move"} onOpenChange={close}>
        <DialogContent className="sm:max-w-md">
          {open === "move" && <MoveForm spec={spec} onDone={() => setOpen(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={open === "renumber"} onOpenChange={close}>
        <DialogContent className="sm:max-w-md">
          {open === "renumber" && <RenumberForm spec={spec} onDone={() => setOpen(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={open === "archive"} onOpenChange={close}>
        <DialogContent className="sm:max-w-md">
          {open === "archive" && <ArchiveForm spec={spec} onDone={() => setOpen(null)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function CopyForm({ spec, onDone }: { readonly spec: SpecDetail; readonly onDone: () => void }) {
  const navigate = useNavigate();
  const clone = useAtomSet(cloneSpecMutation, { mode: "promiseExit" });
  const [customerCode, setCustomerCode] = useState<string>(spec.customerCode);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const other = customerCode !== spec.customerCode;

  const submit = async () => {
    setPending(true);
    setError(null);
    const exit = await clone({
      payload: {
        specNo: spec.specNo,
        versionNo: spec.versionNo,
        ...(other ? { customerCode: customerCode as CustomerCode } : {}),
      },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(failure(exit));
      return;
    }
    toast.success(`Copied to item ${exit.value.specNo}`, {
      description: `${exit.value.customerName} · pending`,
    });
    onDone();
    void navigate({
      to: "/specs/$specNo",
      params: { specNo: String(exit.value.specNo) },
      search: {},
    });
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Copy item {itemNumber(spec.specNo, spec.versionNo)}</DialogTitle>
        <DialogDescription>
          The copy gets a new item number and starts pending, with this version's design, route,
          price breaks and charges. Customer prices, stock and orders stay with this item.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="copy-spec-customer">Customer</Label>
        <CustomerPicker
          id="copy-spec-customer"
          value={customerCode}
          fallbackName={spec.customerName}
          allowNone={false}
          onChange={(code) => {
            setCustomerCode(code ?? spec.customerCode);
            setError(null);
          }}
        />
        <p className="text-muted-foreground text-xs">
          {other
            ? "For another customer, what is this customer's is left blank: references, delivery address, contact, print plate, special requirements, notes, and fixed prices and pallet quantity. Check the description and job notes for anything else of theirs."
            : "Same customer: a variant of this design under a new number."}
        </p>
      </div>
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Copying…" : "Copy item"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function MoveForm({ spec, onDone }: { readonly spec: SpecDetail; readonly onDone: () => void }) {
  const move = useAtomSet(moveSpecMutation, { mode: "promiseExit" });
  const [customerCode, setCustomerCode] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (customerCode === null) {
      setError("Choose the customer to move it to.");
      return;
    }
    setPending(true);
    setError(null);
    const exit = await move({
      payload: {
        specNo: spec.specNo,
        customerCode: customerCode as CustomerCode,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(failure(exit));
      return;
    }
    toast.success(`Item ${spec.specNo} moved to ${exit.value.customerName}`);
    onDone();
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Move item {spec.specNo} to another customer</DialogTitle>
        <DialogDescription>
          Every version moves, keeping its number. Past orders stay with {spec.customerName};{" "}
          {spec.customerName}'s prices for it stop being used, and the delivery address and contact
          are cleared. An item with open orders, open jobs or stock can't be moved.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="move-spec-customer">New customer</Label>
        <CustomerPicker
          id="move-spec-customer"
          value={customerCode}
          allowNone={false}
          placeholder="Choose a customer"
          invalid={error !== null && customerCode === null}
          onChange={(code) => {
            setCustomerCode(code);
            setError(null);
          }}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="move-spec-reason">Reason</Label>
        <Input
          id="move-spec-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Optional; kept in the item's history"
          autoComplete="off"
          maxLength={200}
        />
      </div>
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Moving…" : "Move item"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function RenumberForm({
  spec,
  onDone,
}: {
  readonly spec: SpecDetail;
  readonly onDone: () => void;
}) {
  const navigate = useNavigate();
  const renumber = useAtomSet(renumberSpecMutation, { mode: "promiseExit" });
  const [newNo, setNewNo] = useState<string>(spec.specNo);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = newNo.trim().toUpperCase();

  const submit = async () => {
    if (!/^[A-Z0-9][A-Z0-9.-]{0,23}$/.test(typed)) {
      setError("Type the new item number: letters and digits, like ABC1000.");
      return;
    }
    if (typed === spec.specNo) {
      setError(`Item ${spec.specNo} already has that number.`);
      return;
    }
    setPending(true);
    setError(null);
    const exit = await renumber({
      payload: {
        specNo: spec.specNo,
        newSpecNo: typed,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    toast.success(`Item ${spec.specNo} is now ${exit.value.specNo}`);
    onDone();
    void navigate({
      to: "/specs/$specNo",
      params: { specNo: exit.value.specNo },
      search: {},
      replace: true,
    });
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>Renumber item {spec.specNo}</DialogTitle>
        <DialogDescription>
          Every version takes the new number, and so do its stock, quotes, orders, jobs, purchase
          orders, shipments and invoices. Search still finds it by {spec.specNo}, and its history
          keeps the change. Labels and paperwork already printed keep the old number.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="renumber-spec-no">New item number</Label>
        <Input
          id="renumber-spec-no"
          value={newNo}
          onChange={(e) => {
            setNewNo(e.target.value.toUpperCase());
            setError(null);
          }}
          className="font-mono"
          autoComplete="off"
          maxLength={24}
          aria-invalid={error !== null}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="renumber-spec-reason">Reason</Label>
        <Input
          id="renumber-spec-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Optional; kept in the item's history"
          autoComplete="off"
          maxLength={200}
        />
      </div>
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Renumbering…" : "Renumber item"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ArchiveForm({ spec, onDone }: { readonly spec: SpecDetail; readonly onDone: () => void }) {
  const archive = useAtomSet(archiveSpecMutation, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setPending(true);
    setError(null);
    const exit = await archive({
      payload: { specNo: spec.specNo, archived: true },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(failure(exit));
      return;
    }
    toast.success(`Item ${spec.specNo} archived`);
    onDone();
  };

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Archive item {spec.specNo}?</DialogTitle>
        <DialogDescription>
          It leaves the current list and can't be changed while archived. It stays on file under
          Archived and can be restored at any time.
        </DialogDescription>
      </DialogHeader>
      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="button" onClick={submit} disabled={pending}>
          {pending ? "Archiving…" : "Archive item"}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** Restore an archived spec from the quick-look sheet. */
export function RestoreSpecButton({ specNo }: { readonly specNo: string }) {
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
    <Button variant="outline" onClick={restore} disabled={pending}>
      <ArchiveRestoreIcon />
      {pending ? "Restoring…" : "Restore"}
    </Button>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* History                                                                                    */
/* ------------------------------------------------------------------------------------------ */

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
      return (
        <>
          Copied from item <SpecLink specNo={event.otherSpecNo} />
        </>
      );
    case "copied_to":
      return (
        <>
          Copied to item <SpecLink specNo={event.otherSpecNo} />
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
      return <>Archived</>;
    case "restored":
      return <>Restored</>;
    case "ai_reviewed":
      return <>AI conversion checked</>;
    case "design_changed":
      return <>Changed after it was ordered</>;
  }
}

/**
 * Copies, moves, renumbering, archiving and restoring, an AI conversion checked, and why an
 * ordered version was changed, newest
 * first.
 */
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

/* ------------------------------------------------------------------------------------------ */
/* Bulk archive                                                                               */
/* ------------------------------------------------------------------------------------------ */

/** The same day two years ago. */
const twoYearsAgo = () => {
  const today = todayIso();
  return `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`;
};

/** "Archive old specs": pick a cut-off (and a customer), preview the specs, then archive. */
export function ArchiveOldSpecsButton() {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall("archiveOldSpecs")) return null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <ArchiveIcon />
        Archive old items
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          {open && <ArchiveOldSpecsForm onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ArchiveOldSpecsForm({ onDone }: { readonly onDone: () => void }) {
  const previewCall = useAtomSet(previewSpecArchiveMutation, { mode: "promiseExit" });
  const archiveCall = useAtomSet(archiveOldSpecsMutation, { mode: "promiseExit" });
  const [since, setSince] = useState(twoYearsAgo);
  const [customerCode, setCustomerCode] = useState<string | null>(null);
  const [preview, setPreview] = useState<SpecArchivePreview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cutOff = () => ({
    notOrderedSince: since as IsoDate,
    ...(customerCode === null ? {} : { customerCode: customerCode as CustomerCode }),
  });

  const changed = () => {
    setPreview(null);
    setError(null);
  };

  const runPreview = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) {
      setError("Enter the date.");
      return;
    }
    setPending(true);
    setError(null);
    const exit = await previewCall({ payload: cutOff() });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(failure(exit));
      return;
    }
    setPreview(exit.value);
  };

  const runArchive = async () => {
    if (!preview) return;
    const specNos = preview.candidates.map((c) => c.specNo);
    setPending(true);
    setError(null);
    const exit = await archiveCall({
      payload: { ...cutOff(), specNos },
      reactivityKeys: [specsKey],
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(failure(exit));
      return;
    }
    const done = exit.value.length;
    const kept = specNos.length - done;
    toast.success(`Archived ${formatInteger(done)} item${done === 1 ? "" : "s"}`, {
      ...(kept > 0
        ? { description: `${formatInteger(kept)} changed since the preview and stayed current.` }
        : {}),
    });
    onDone();
  };

  const count = preview?.candidates.length ?? 0;

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void (preview ? runArchive() : runPreview());
      }}
    >
      <DialogHeader>
        <DialogTitle>Archive old items</DialogTitle>
        <DialogDescription>
          Archives items created before the date that haven't been ordered since. Items with open
          orders, open jobs or stock stay current. Archived items stay on file under Archived and
          can be restored one by one.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="archive-since">Not ordered since</Label>
          <Input
            id="archive-since"
            type="date"
            value={since}
            onChange={(e) => {
              setSince(e.target.value);
              changed();
            }}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="archive-customer">Customer</Label>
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
        </div>
      </div>

      {preview && (
        <div className="grid gap-3">
          <p className="text-sm" aria-live="polite">
            <span className="font-medium">
              {count === 0
                ? "No items to archive."
                : `${formatInteger(count)} item${count === 1 ? "" : "s"} will be archived.`}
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
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead>Last ordered</TableHead>
                  </TableRow>
                </TableHeader>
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

      <Refusal message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        {preview ? (
          <Button type="submit" variant="destructive" disabled={pending || count === 0}>
            {pending
              ? "Archiving…"
              : `Archive ${formatInteger(count)} item${count === 1 ? "" : "s"}`}
          </Button>
        ) : (
          <Button type="submit" disabled={pending}>
            {pending ? "Checking…" : "Preview"}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Delete for good                                                                            */
/* ------------------------------------------------------------------------------------------ */

/** "Delete items": check item numbers, then delete the unused ones for good (PCKs004). */
export function DeleteSpecsButton() {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall("deleteSpecs")) return null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Trash2Icon />
        Delete items
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-2xl">
          {open && <DeleteSpecsForm onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function DeleteSpecsForm({ onDone }: { readonly onDone: () => void }) {
  const checkCall = useAtomSet(previewSpecDeletionLookup, { mode: "promiseExit" });
  const deleteCall = useAtomSet(deleteSpecsMutation, { mode: "promiseExit" });
  const [numbers, setNumbers] = useState("");
  const [reason, setReason] = useState("");
  const [checks, setChecks] = useState<ReadonlyArray<SpecDeletionCheck> | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const specNos = numbers
    .split(/[\s,;]+/)
    .map((n) => n.trim().toUpperCase())
    .filter((n) => n !== "");
  const deletable = checks?.filter((c) => c.deletable) ?? [];

  const runCheck = async () => {
    if (specNos.length === 0) {
      setError("Enter the item numbers to delete.");
      return;
    }
    setPending(true);
    setError(null);
    const exit = await checkCall({ payload: { specNos } });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(failure(exit));
      return;
    }
    setChecks(exit.value);
  };

  const runDelete = async () => {
    if (reason.trim() === "") {
      setError("Give the reason for deleting them.");
      return;
    }
    setPending(true);
    setError(null);
    const exit = await deleteCall({
      payload: { specNos: deletable.map((c) => c.specNo), reason: reason.trim() },
      reactivityKeys: specDeletionKeys,
    });
    setPending(false);
    if (Exit.isFailure(exit)) {
      setError(failure(exit));
      return;
    }
    const done = exit.value.length;
    toast.success(`Deleted ${formatInteger(done)} item${done === 1 ? "" : "s"}`);
    onDone();
  };

  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void (checks ? runDelete() : runCheck());
      }}
    >
      <DialogHeader>
        <DialogTitle>Delete items</DialogTitle>
        <DialogDescription>
          Deletes items for good, with every version. An item that has been ordered, made, bought or
          stocked, has a price list, came from a quote, is part of a kit or had a price increase is
          refused: archive it instead. Each deleted item is kept in the deletion log below.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="delete-spec-numbers">Item numbers</Label>
        <Textarea
          id="delete-spec-numbers"
          rows={3}
          value={numbers}
          placeholder="One or more, separated by spaces, commas or new lines"
          onChange={(e) => {
            setNumbers(e.target.value);
            setChecks(null);
            setError(null);
          }}
        />
      </div>
      {checks && (
        <div className="max-h-64 overflow-y-auto rounded-md border">
          <Table aria-label="Items to delete">
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Delete?</TableHead>
              </TableRow>
            </TableHeader>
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
      {checks && deletable.length > 0 && (
        <div className="grid gap-2">
          <Label htmlFor="delete-spec-reason">Reason</Label>
          <Input
            id="delete-spec-reason"
            value={reason}
            maxLength={500}
            placeholder="Kept in the deletion log"
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      )}
      <Refusal message={error} />
      <RecentDeletions />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        {checks ? (
          <Button type="submit" variant="destructive" disabled={pending || deletable.length === 0}>
            {pending
              ? "Deleting…"
              : `Delete ${formatInteger(deletable.length)} item${deletable.length === 1 ? "" : "s"}`}
          </Button>
        ) : (
          <Button type="submit" disabled={pending}>
            {pending ? "Checking…" : "Check"}
          </Button>
        )}
      </DialogFooter>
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
