import { useAtomSet } from "@effect/atom-react";
import type { ConvertQuoteResult, Quote, QuoteStatus } from "@rl-one/domain";
import {
  type Alternative,
  type BaseInputs,
  type ColumnsInput,
  type QuotingContext,
  quoteEngine,
  runQuote,
} from "@rl-one/domain/quoting";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  FileOutputIcon,
  MoreHorizontalIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PrinterIcon,
  RotateCcwIcon,
  SaveIcon,
  SendIcon,
  Trash2Icon,
  TrophyIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Code, PageHeader, Panel } from "@/components/app/page";
import { OrderLink, SpecLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  deleteQuoteMutation,
  duplicateQuoteMutation,
  quoteKeys,
  quotesKey,
  saveQuoteMutation,
  setQuoteStatusMutation,
} from "@/rpc/quotes";
import { ApprovalBar } from "./approval-bar";
import { ColumnsEditor } from "./columns-editor";
import { ConvertQuoteDialog } from "./convert-dialog";
import { ApprovalBadge, isExpired, QuoteStatusBadge } from "./editor/badges";
import { changesOf, changesPricing, draftOf, type QuoteDraft } from "./editor/draft";
import { LeaveGuard } from "./editor/leave-guard";
import {
  Alternatives,
  NearBreaks,
  OneTimeCharges,
  ResultBlock,
  SheetsToOrder,
  SummaryFacts,
  Warnings,
} from "./editor/result-panels";
import { useMediaQuery } from "./editor/use-media-query";
import { QField } from "./fields";
import { LostQuoteDialog } from "./lost-dialog";
import { NotesEditor } from "./notes-editor";
import { PriceTable } from "./price-table";
import { QuoteHeaderFields, type QuoteHeaderValue } from "./quote-header";
import { QuoteTimeline } from "./quote-timeline";
import { QUOTE_TYPE_UI } from "./types";

/**
 * The quote editor (docs/quoting.md, "Web"; rl-erp quotes.js `renderTplDetail`). It keeps a
 * local draft of the header, inputs, manual prices and notes, runs the engine on every change
 * for the live price table, and saves only what changed. The quote type's own form edits the
 * rest of the inputs; the approval bar, notes page, timeline and the lost / convert dialogs
 * are the workflow pieces it places.
 */
export function QuoteEditor({
  quote,
  ctx,
  viewer,
}: {
  /** The saved quote, as the server last returned it. */
  readonly quote: Quote;
  readonly ctx: QuotingContext;
  /** The signed-in staff member: whether they wrote the quote or approve quotes. */
  readonly viewer?: { readonly id: string; readonly email: string } | undefined;
}) {
  const navigate = useNavigate();
  const quoteNo = quote.quoteNo;

  // The saved quote this draft is based on, and the draft itself.
  const [saved, setSaved] = useState(quote);
  const baseline = useMemo(() => draftOf(saved, ctx), [saved, ctx]);
  const [draft, setDraft] = useState<QuoteDraft>(baseline);
  /** A newer version someone else saved while this one had unsaved changes. */
  const [conflict, setConflict] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"lost" | "convert" | "delete" | null>(null);

  const changes = useMemo(() => changesOf(draft, baseline), [draft, baseline]);
  const dirty = Object.keys(changes).length > 0;

  const engine = quoteEngine(saved.quoteType);
  const Form = QUOTE_TYPE_UI[saved.quoteType].Form;
  const readOnly =
    saved.status === "won" ||
    saved.status === "lost" ||
    (saved.approvalStatus === "submitted" && !saved.canApprove);
  const lockedForApproval = saved.approvalStatus === "submitted" && !saved.canApprove;
  const viewerIsAuthor = viewer !== undefined && saved.createdBy === viewer.id;
  const viewerIsApprover =
    viewer !== undefined &&
    ctx.settings.approval.approvers.some(
      (e) => e.trim().toLowerCase() === viewer.email.trim().toLowerCase(),
    );

  // The live calculation: cheap, so on every change.
  const run = useMemo(
    () => runQuote(saved.quoteType, draft.inputs, ctx),
    [saved.quoteType, draft.inputs, ctx],
  );
  const columns: ColumnsInput = draft.inputs.columns ?? run.inputs.columns;

  // Refs read by callbacks that outlive a render (keyboard, leave guard, async saves).
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  /** Set while the editor navigates away itself after saving. */
  const leavingRef = useRef(false);

  /** A quote the server returned: becomes the saved version; the draft follows unless edited. */
  const accept = useCallback(
    (q: Quote, opts?: { readonly sentDraft?: QuoteDraft }) => {
      savedRef.current = q;
      setSaved(q);
      setConflict(null);
      const keep = opts?.sentDraft ? draftRef.current !== opts.sentDraft : dirtyRef.current;
      if (!keep) {
        dirtyRef.current = false;
        setDraft(draftOf(q, ctx));
      }
    },
    [ctx],
  );

  // The server's copy changed (a refetch after any quote mutation).
  const lastProp = useRef(quote);
  useEffect(() => {
    if (quote === lastProp.current) return;
    lastProp.current = quote;
    const theirs = quote.updatedAt.getTime();
    const ours = saved.updatedAt.getTime();
    if (theirs < ours) return;
    if (theirs === ours || !dirtyRef.current) {
      setSaved(quote);
      if (!dirtyRef.current) setDraft(draftOf(quote, ctx));
    } else {
      setConflict(quote);
    }
  }, [quote, saved, ctx]);

  const edit = (fn: (d: QuoteDraft) => QuoteDraft) => {
    if (!readOnly) setDraft(fn);
  };
  const setInputs = (inputs: BaseInputs) => edit((d) => ({ ...d, inputs }));
  const setColumns = (next: ColumnsInput) =>
    edit((d) => ({ ...d, inputs: { ...d.inputs, columns: next } }));

  /* -------------------------------------------------------------------------------------- */
  /* Mutations                                                                              */

  const saveQuote = useAtomSet(saveQuoteMutation, { mode: "promiseExit" });
  const setQuoteStatus = useAtomSet(setQuoteStatusMutation, { mode: "promiseExit" });
  const duplicateQuote = useAtomSet(duplicateQuoteMutation, { mode: "promiseExit" });
  const deleteQuote = useAtomSet(deleteQuoteMutation, { mode: "promiseExit" });

  const changesRef = useRef(changes);
  changesRef.current = changes;
  const inFlightSaveRef = useRef<Promise<Quote | null> | null>(null);

  /** Saves what changed. Resolves the saved quote, or null when it failed (toasted). */
  const save = useCallback(async (): Promise<Quote | null> => {
    if (inFlightSaveRef.current) {
      const prior = await inFlightSaveRef.current;
      if (!prior) return null;
      if (!dirtyRef.current) return prior;
    }
    if (!dirtyRef.current) return savedRef.current;
    if (busyRef.current !== null) return null;
    const runSave = (async (): Promise<Quote | null> => {
      busyRef.current = "save";
      setBusy("save");
      const sentDraft = draftRef.current;
      const exit = await saveQuote({
        payload: { quoteNo, ...changesRef.current },
        reactivityKeys: quoteKeys(quoteNo),
      });
      busyRef.current = null;
      setBusy(null);
      if (Exit.isSuccess(exit)) {
        accept(exit.value, { sentDraft });
        return exit.value;
      }
      toast.error("Couldn't save the quote", { description: describeExit(exit) });
      return null;
    })();
    inFlightSaveRef.current = runSave;
    try {
      return await runSave;
    } finally {
      if (inFlightSaveRef.current === runSave) inFlightSaveRef.current = null;
    }
  }, [saveQuote, quoteNo, accept]);

  const saveRef = useRef(save);
  saveRef.current = save;

  // Ctrl/Cmd+S saves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (
          !readOnlyRef.current &&
          dirtyRef.current &&
          !inFlightSaveRef.current &&
          busyRef.current === null
        ) {
          void saveRef.current().then((q) => q && toast.success(`Quote ${q.reference} saved`));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onSaveClick = async () => {
    const q = await save();
    if (q) toast.success(`Quote ${q.reference} saved`);
  };

  /** Saves first when there are changes; null when the save failed. */
  const ensureSaved = async () => (dirtyRef.current || inFlightSaveRef.current ? save() : saved);

  const changeStatus = async (status: QuoteStatus, done: string) => {
    if (!(await ensureSaved())) return;
    setBusy(status);
    const exit = await setQuoteStatus({
      payload: { quoteNo, status },
      reactivityKeys: quoteKeys(quoteNo),
    });
    setBusy(null);
    if (Exit.isSuccess(exit)) {
      accept(exit.value);
      toast.success(done);
    } else {
      toast.error("Couldn't change the quote's status", { description: describeExit(exit) });
    }
  };

  const openDialog = async (which: "lost" | "convert") => {
    if (await ensureSaved()) setDialog(which);
  };

  const duplicate = async () => {
    if (!(await ensureSaved())) return;
    setBusy("duplicate");
    const exit = await duplicateQuote({ payload: { quoteNo }, reactivityKeys: [quotesKey] });
    setBusy(null);
    if (Exit.isSuccess(exit)) {
      toast.success(`Copied to quote ${exit.value.reference}`);
      leavingRef.current = true;
      try {
        await navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(exit.value.quoteNo) } });
      } finally {
        leavingRef.current = false;
      }
    } else {
      toast.error("Couldn't copy the quote", { description: describeExit(exit) });
    }
  };

  const remove = async () => {
    setBusy("delete");
    const exit = await deleteQuote({ payload: { quoteNo }, reactivityKeys: quoteKeys(quoteNo) });
    setBusy(null);
    setDialog(null);
    if (Exit.isSuccess(exit)) {
      toast.success(`Quote ${saved.reference} deleted`);
      leavingRef.current = true;
      await navigate({ to: "/quotes" });
    } else {
      toast.error("Couldn't delete the quote", { description: describeExit(exit) });
    }
  };

  const print = async () => {
    if (!(await ensureSaved())) return;
    leavingRef.current = true;
    try {
      await navigate({ to: "/quotes/$quoteNo/print", params: { quoteNo: String(quoteNo) } });
    } finally {
      leavingRef.current = false;
    }
  };

  const onConverted = (r: ConvertQuoteResult) => {
    accept(r.quote);
    setDialog(null);
  };

  /* -------------------------------------------------------------------------------------- */
  /* Layout                                                                                 */

  const wide = useMediaQuery("(min-width: 1280px)");
  const [asideOpen, setAsideOpen] = useState(true);
  const minMarginPct = ctx.settings.approval.minMarginPct;
  const expired = isExpired(saved);
  const gated = saved.needsApproval;
  const gateTitle = gated ? "Needs approval first" : undefined;

  const header: QuoteHeaderValue = draft.header;
  const noteIds = { customer: useId(), internal: useId() };

  // The inputs sit beside the requirements panel on a wide screen; the price table and what
  // follows it take the full width below, so every quantity column shows.
  const inputsBody = (
    <div className="flex min-w-0 flex-col gap-6">
      <Panel title="Quote details">
        <QuoteHeaderFields
          value={header}
          customerName={saved.customerName}
          readOnly={readOnly}
          onChange={(patch) => edit((d) => ({ ...d, header: { ...d.header, ...patch } }))}
        />
      </Panel>

      <div className="flex min-w-0 flex-col gap-4">
        <Form
          inputs={draft.inputs}
          onChange={setInputs}
          ctx={ctx}
          result={run.result}
          readOnly={readOnly}
        />
      </div>
    </div>
  );

  const pricingBody = (
    <div className="flex min-w-0 flex-col gap-6">
      <Panel
        title="Price by volume"
        description={`CAD per ${engine.unit === "boxes" ? "box" : "piece"}; the quoted price is at the bottom`}
        contentClassName="space-y-5"
      >
        <ColumnsEditor
          value={columns}
          onChange={setColumns}
          modes={engine.columnModes}
          unit={engine.unit}
          readOnly={readOnly}
        />
        <SummaryFacts summary={run.result.summary} />
        <Warnings warnings={run.result.warnings} />
        <PriceTable
          result={run.result}
          overrides={draft.priceOverrides}
          onOverridesChange={(priceOverrides) => edit((d) => ({ ...d, priceOverrides }))}
          minMarginPct={minMarginPct}
          unit={engine.unit}
          readOnly={readOnly}
        />
        <p className="text-muted-foreground text-xs">
          Type your own price per piece in "Your price / pc" to override a column: the quote, spec
          and order use it and the real margin shows under it. Clear it to go back to the calculated
          price.
          {minMarginPct > 0 && ` Margins under ${minMarginPct}% need a second look.`}
        </p>
        {run.result.nearBreaks.length > 0 && (
          <ResultBlock title="Near a price break">
            <NearBreaks
              nearBreaks={run.result.nearBreaks}
              columns={columns}
              result={run.result}
              readOnly={readOnly}
              onAdd={(v) =>
                setColumns({ ...columns, values: [...columns.values, v].sort((a, b) => a - b) })
              }
            />
          </ResultBlock>
        )}
        {run.result.alternatives.length > 0 && (
          <ResultBlock title="Alternatives">
            <Alternatives
              alternatives={run.result.alternatives}
              columns={run.result.columns}
              readOnly={readOnly}
              onUse={(a: Alternative) =>
                edit((d) => ({
                  ...d,
                  inputs: { ...d.inputs, ...(a.patch as Partial<BaseInputs>) },
                }))
              }
            />
          </ResultBlock>
        )}
      </Panel>

      {run.result.oneTime.length > 0 && (
        <Panel title="One-time charges" description="Billed once, as their own lines">
          <OneTimeCharges charges={run.result.oneTime} />
        </Panel>
      )}

      {run.result.columns.some((c) => c.orderSheets.length > 0) && (
        <Panel
          title="Sheets to order"
          description="From the board supplier, with overs; for the order, never on the quote"
        >
          <SheetsToOrder columns={run.result.columns} />
        </Panel>
      )}

      <Panel title="Notes" contentClassName="grid gap-4 md:grid-cols-2">
        <QField label="Notes for the customer (on the quote)" htmlFor={noteIds.customer}>
          <Textarea
            id={noteIds.customer}
            rows={3}
            value={draft.customerNotes}
            disabled={readOnly}
            placeholder="Print, lead time, packing…"
            onChange={(e) => {
              const customerNotes = e.target.value;
              edit((d) => ({ ...d, customerNotes }));
            }}
          />
        </QField>
        <QField label="Internal notes (not shown to the customer)" htmlFor={noteIds.internal}>
          <Textarea
            id={noteIds.internal}
            rows={3}
            value={draft.internalNotes}
            disabled={readOnly}
            placeholder="ArtiosCAD file, assumptions, who asked…"
            onChange={(e) => {
              const internalNotes = e.target.value;
              edit((d) => ({ ...d, internalNotes }));
            }}
          />
        </QField>
      </Panel>
    </div>
  );

  const notes = (
    <NotesEditor
      value={draft.notesDoc}
      onChange={(notesDoc) => edit((d) => ({ ...d, notesDoc }))}
      readOnly={readOnly}
    />
  );
  const timeline = <QuoteTimeline events={saved.events} />;

  return (
    <>
      <LeaveGuard
        shouldBlock={() => dirtyRef.current && !leavingRef.current}
        onSave={async () => (await saveRef.current()) !== null}
      />

      <PageHeader
        eyebrow={
          <Link
            to="/quotes"
            className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
          >
            <ArrowLeftIcon className="size-3.5" />
            All quotes
          </Link>
        }
        title={
          <span className="inline-flex items-baseline gap-2">
            Quote <Code className="text-2xl">{saved.reference}</Code>
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <QuoteStatusBadge status={saved.status} />
            {(saved.needsApproval || saved.approvalStatus !== "none") && (
              <ApprovalBadge
                approvalStatus={saved.approvalStatus}
                needsApproval={saved.needsApproval}
              />
            )}
            {expired && (
              <span className="text-warning-ink text-xs font-medium">
                Expired {formatDate(saved.validUntil)}
              </span>
            )}
            <span>
              {engine.title}
              {run.description.title && run.description.title !== engine.title
                ? ` · ${run.description.title}`
                : ""}
              {saved.customerName ? ` · ${saved.customerName}` : ""}
            </span>
            {dirty && (
              <span className="text-warning-ink text-xs font-medium" role="status">
                Unsaved changes
              </span>
            )}
          </span>
        }
        actions={
          <EditorActions
            quote={saved}
            dirty={dirty}
            readOnly={readOnly}
            busy={busy}
            gateTitle={gateTitle}
            onSave={onSaveClick}
            onStatus={changeStatus}
            onLost={() => openDialog("lost")}
            onConvert={() => openDialog("convert")}
            onPrint={print}
            onDuplicate={duplicate}
            onDelete={() => setDialog("delete")}
          />
        }
      />

      <ApprovalBar
        quote={saved}
        onChanged={(q) => accept(q)}
        beforeSubmit={ensureSaved}
        beforeApprove={ensureSaved}
        viewerIsAuthor={viewerIsAuthor}
        viewerIsApprover={viewerIsApprover}
      />

      {conflict && (
        <Banner tone="warning">
          <span className="flex-1">
            Someone else saved this quote while you were editing. Your changes are kept here; saving
            replaces their version.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSaved(conflict);
              setDraft(draftOf(conflict, ctx));
              setConflict(null);
            }}
          >
            Load their version
          </Button>
        </Banner>
      )}
      {lockedForApproval && (
        <Banner tone="info">
          Waiting for approval: only an approver can change this quote now
          {viewerIsAuthor ? " (withdraw it to make changes)." : "."}
        </Banner>
      )}
      {(saved.status === "won" || saved.status === "lost") && (
        <Banner tone="neutral">
          This quote is {saved.status}
          {saved.status === "lost" && saved.lostNote ? ` (${saved.lostNote})` : ""}. Reopen it to
          change it.
        </Banner>
      )}
      {saved.approvalStatus === "approved" && !viewerIsApprover && changesPricing(changes) && (
        <Banner tone="warning">
          Saving these price or input changes sends the quote back for approval.
        </Banner>
      )}
      {(saved.specNo !== null || saved.salesOrderNo !== null) && (
        <Banner tone="success">
          <span>
            Converted
            {saved.specNo !== null && (
              <>
                {" "}
                to spec <SpecLink specNo={saved.specNo} />
              </>
            )}
            {saved.salesOrderNo !== null && (
              <>
                {" "}
                with order <OrderLink orderNo={saved.salesOrderNo} />
              </>
            )}
            .
          </span>
        </Banner>
      )}

      {wide ? (
        <div
          className={cn(
            "grid items-start gap-6",
            asideOpen ? "grid-cols-[minmax(0,1fr)_minmax(320px,380px)]" : "grid-cols-1",
          )}
        >
          <div className="min-w-0">{inputsBody}</div>
          {asideOpen ? (
            <aside className="sticky top-20 flex max-h-[calc(100vh-6rem)] min-w-0 flex-col gap-6 overflow-y-auto pb-2">
              <Panel
                title="Customer requirements"
                description="What the customer needs, for whoever approves and makes it"
                action={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Hide the requirements panel"
                    onClick={() => setAsideOpen(false)}
                  >
                    <PanelRightCloseIcon />
                  </Button>
                }
              >
                {notes}
              </Panel>
              <Panel title="History">{timeline}</Panel>
            </aside>
          ) : (
            <div className="fixed right-6 bottom-6 z-20">
              <Button variant="outline" className="shadow-card" onClick={() => setAsideOpen(true)}>
                <PanelRightOpenIcon />
                Requirements and history
              </Button>
            </div>
          )}
        </div>
      ) : null}
      {wide && pricingBody}
      {!wide && (
        <Tabs defaultValue="quote" className="gap-4">
          <TabsList className="w-full">
            <TabsTrigger value="quote">Quote</TabsTrigger>
            <TabsTrigger value="notes">Requirements</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="quote" className="flex flex-col gap-6">
            {inputsBody}
            {pricingBody}
          </TabsContent>
          <TabsContent value="notes">
            <Panel>{notes}</Panel>
          </TabsContent>
          <TabsContent value="history">
            <Panel>{timeline}</Panel>
          </TabsContent>
        </Tabs>
      )}

      <LostQuoteDialog
        quote={saved}
        open={dialog === "lost"}
        onOpenChange={(o) => setDialog(o ? "lost" : null)}
        onDone={(q) => {
          accept(q);
          setDialog(null);
        }}
      />
      <ConvertQuoteDialog
        quote={saved}
        open={dialog === "convert"}
        onOpenChange={(o) => setDialog(o ? "convert" : null)}
        onConverted={onConverted}
      />
      <Dialog open={dialog === "delete"} onOpenChange={(o) => setDialog(o ? "delete" : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete quote {saved.reference}?</DialogTitle>
            <DialogDescription>
              The draft and its notes are removed for good. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Keep it
            </Button>
            <Button variant="destructive" disabled={busy === "delete"} onClick={remove}>
              {busy === "delete" ? "Deleting…" : "Delete quote"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Actions                                                                                    */
/* ------------------------------------------------------------------------------------------ */

/** Save, the status steps the quote can take next, print, and the rarer actions in a menu. */
function EditorActions({
  quote,
  dirty,
  readOnly,
  busy,
  gateTitle,
  onSave,
  onStatus,
  onLost,
  onConvert,
  onPrint,
  onDuplicate,
  onDelete,
}: {
  readonly quote: Quote;
  readonly dirty: boolean;
  readonly readOnly: boolean;
  readonly busy: string | null;
  /** Why sending, winning, printing and converting are blocked (approval), if they are. */
  readonly gateTitle: string | undefined;
  readonly onSave: () => void;
  readonly onStatus: (status: QuoteStatus, done: string) => void;
  readonly onLost: () => void;
  readonly onConvert: () => void;
  readonly onPrint: () => void;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
}) {
  const s = quote.status;
  const gated = gateTitle !== undefined;
  const locked = quote.approvalStatus === "submitted" && !quote.canApprove;
  const canConvert =
    quote.specNo === null && s !== "lost" && (s === "won" || quote.approvalStatus === "approved");
  const canDelete = s === "draft" && quote.sentAt === null && quote.specNo === null;
  const working = busy !== null;
  return (
    <>
      {!readOnly && (
        <Button
          onClick={onSave}
          disabled={!dirty || working}
          variant={dirty ? "default" : "outline"}
          aria-keyshortcuts="Control+S Meta+S"
        >
          {busy === "save" ? <SaveIcon className="animate-pulse" /> : <SaveIcon />}
          {busy === "save" ? "Saving…" : dirty ? "Save" : "Saved"}
          {dirty && (
            <Kbd className="bg-primary-foreground/15 text-primary-foreground hidden sm:inline-flex">
              ⌘S
            </Kbd>
          )}
        </Button>
      )}
      {s === "draft" && (
        <ActionButton
          icon={<SendIcon />}
          disabled={working || gated || locked}
          title={gateTitle}
          onClick={() => onStatus("sent", `Quote ${quote.reference} marked sent`)}
        >
          Mark sent
        </ActionButton>
      )}
      {(s === "draft" || s === "sent") && (
        <>
          <ActionButton
            icon={<TrophyIcon />}
            disabled={working || gated || locked}
            title={gateTitle}
            onClick={() => onStatus("won", `Quote ${quote.reference} won`)}
          >
            Won
          </ActionButton>
          <ActionButton icon={<XIcon />} disabled={working || locked} onClick={onLost}>
            Lost
          </ActionButton>
        </>
      )}
      {canConvert && (
        <ActionButton
          icon={<FileOutputIcon />}
          disabled={working || gated}
          title={gateTitle}
          onClick={onConvert}
        >
          Convert
        </ActionButton>
      )}
      {(s === "won" || s === "lost") && quote.specNo === null && (
        <ActionButton
          icon={<RotateCcwIcon />}
          disabled={working}
          onClick={() => onStatus("draft", `Quote ${quote.reference} reopened`)}
        >
          Reopen
        </ActionButton>
      )}
      <ActionButton
        icon={<PrinterIcon />}
        disabled={working || gated}
        title={gateTitle}
        onClick={onPrint}
      >
        Print
      </ActionButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label="More actions" disabled={working}>
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onDuplicate}>
            <CopyIcon />
            Duplicate
          </DropdownMenuItem>
          {s === "sent" && (
            <DropdownMenuItem
              disabled={locked}
              onSelect={() => onStatus("draft", `Quote ${quote.reference} back to draft`)}
            >
              <RotateCcwIcon />
              Back to draft
            </DropdownMenuItem>
          )}
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={locked} onSelect={onDelete}>
                <Trash2Icon />
                Delete draft
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

function ActionButton({
  icon,
  children,
  disabled,
  title,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly title?: string | undefined;
  readonly onClick: () => void;
}) {
  return (
    // A wrapper keeps the tooltip title on a disabled button.
    <span title={title} className="inline-flex">
      <Button variant="outline" disabled={disabled} onClick={onClick}>
        {icon}
        {children}
      </Button>
    </span>
  );
}

const bannerTone = {
  neutral: "bg-muted text-foreground",
  info: "bg-info-soft text-info-ink",
  success: "bg-success-soft text-success-ink",
  warning: "bg-warning-soft text-warning-ink",
} as const;

function Banner({
  tone,
  children,
}: {
  readonly tone: keyof typeof bannerTone;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm",
        bannerTone[tone],
      )}
    >
      {tone === "success" && <CheckIcon className="size-4 shrink-0" />}
      {children}
    </div>
  );
}
