import { useAtomSet } from "@effect/atom-react";
import type { ConvertQuoteResult, Quote } from "@rl-one/domain";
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
  CopyPlusIcon,
  FileOutputIcon,
  LockIcon,
  MoreHorizontalIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PrinterIcon,
  SaveIcon,
  SendIcon,
  Trash2Icon,
  UndoIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Code, Panel } from "@/components/app/page";
import { CommentThread, useLocationHash } from "@/components/comments/comment-thread";
import { useCommentCounts } from "@/components/comments/comments-button";
import { HistoryButton } from "@/components/history/history-sheet";
import { OrderLink, SpecLink } from "@/components/links";
import { RollNeedsPanel } from "@/components/purchasing/roll-needs-panel";
import { ConvertedSpecWaiting } from "@/components/quotes/converted-spec";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  deleteQuoteMutation,
  duplicateQuoteMutation,
  quoteKeys,
  quotesKey,
  saveQuoteMutation,
} from "@/rpc/quotes";
import { ApprovalBar } from "./approval-bar";
import { BoardCompareOff } from "./board-picker";
import { ColumnsEditor } from "./columns-editor";
import { ConvertQuoteDialog } from "./convert-dialog";
import { CustomerCopyFields } from "./copy-fields";
import { QuoteAtAGlance } from "./editor/at-a-glance";
import { ApprovalBadge, isExpired, QuoteStatusBadge } from "./editor/badges";
import { BoardPrices, quoteBoard } from "./editor/board-prices";
import { changesOf, changesPricing, draftOf, type QuoteDraft } from "./editor/draft";
import { IncreaseBanner } from "./editor/increase-banner";
import { LeaveGuard } from "./editor/leave-guard";
import { PriceStrip } from "./editor/price-strip";
import {
  Alternatives,
  NearBreaks,
  OneTimeCharges,
  ResultBlock,
  SheetsToOrder,
  Warnings,
} from "./editor/result-panels";
import { useMediaQuery } from "./editor/use-media-query";
import { QuoteVersions, SentLog } from "./editor/versions";
import { QField } from "./fields";
import { LostQuoteDialog } from "./lost-dialog";
import { NotesEditor } from "./notes-editor";
import { PriceTable, withBreakGp } from "./price-table";
import { QuoteAiConversion } from "./quote-ai-conversion";
import { printedText } from "./quote-document";
import { QuoteHeaderFields, type QuoteHeaderValue } from "./quote-header";
import { QuoteTimeline } from "./quote-timeline";
import { RequoteDialog } from "./requote-dialog";
import { SendQuoteDialog } from "./send-dialog";
import { QUOTE_TYPE_UI } from "./types";
import { FollowUpNote, WinRatingSelect } from "./win-rating";

/**
 * The quote editor (docs/quoting.md, "Web"; rl-erp quotes.js `renderTplDetail`). It keeps a
 * local draft of the header, inputs, manual prices and notes, runs the engine on every change
 * for the live price table, and saves only what changed. The quote type's own form edits the
 * rest of the inputs; the approval bar, notes page, timeline and the lost / convert dialogs
 * are the workflow pieces it places. Staff who can't save quotes see it read-only; the price
 * panels need `prices.view`, and the engine's cost workings and margins `costs.view`.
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
  const [dialog, setDialog] = useState<"lost" | "convert" | "delete" | "send" | "requote" | null>(
    null,
  );

  const changes = useMemo(() => changesOf(draft, baseline), [draft, baseline]);
  const dirty = Object.keys(changes).length > 0;

  const engine = quoteEngine(saved.quoteType);
  const Form = QUOTE_TYPE_UI[saved.quoteType].Form;
  const access = useAccess();
  const canEdit = access.canCall("saveQuote");
  const seePrices = access.can("prices.view");
  const seeCosts = access.can("costs.view");
  const lockedForApproval = saved.approvalStatus === "submitted" && !saved.canApprove;
  // Once sent, a quote stays as the customer got it (a change is a requote); only the internal
  // notes and the requirements page can still change.
  const readOnly = !canEdit || saved.status !== "draft" || lockedForApproval;
  const notesReadOnly = lockedForApproval;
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
  // What converting the first break would make: the at-a-glance card's style, closure, print.
  const glanceSpec = useMemo(() => {
    const first = run.result.columns[0];
    if (first === undefined) return null;
    try {
      return engine.toSpec(run.inputs, first, ctx);
    } catch {
      return null;
    }
  }, [engine, run, ctx]);

  // Refs read by callbacks that outlive a render (keyboard, leave guard, async saves).
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const notesReadOnlyRef = useRef(notesReadOnly);
  notesReadOnlyRef.current = notesReadOnly;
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
  /** Internal notes and the requirements page, editable after sending. */
  const editNotes = (fn: (d: QuoteDraft) => QuoteDraft) => {
    if (!notesReadOnly) setDraft(fn);
  };
  const setInputs = (inputs: BaseInputs) => edit((d) => ({ ...d, inputs }));
  const setColumns = (next: ColumnsInput) =>
    edit((d) => ({ ...d, inputs: { ...d.inputs, columns: next } }));

  /* -------------------------------------------------------------------------------------- */
  /* Mutations                                                                              */

  const saveQuote = useAtomSet(saveQuoteMutation, { mode: "promiseExit" });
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
          !notesReadOnlyRef.current &&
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

  const [requoteWithIncrease, setRequoteWithIncrease] = useState(false);
  const openDialog = async (
    which: "lost" | "convert" | "send" | "requote",
    withIncrease = false,
  ) => {
    setRequoteWithIncrease(withIncrease);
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

  const onRequoted = async (q: Quote) => {
    setDialog(null);
    leavingRef.current = true;
    try {
      await navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(q.quoteNo) } });
    } finally {
      leavingRef.current = false;
    }
  };

  /* -------------------------------------------------------------------------------------- */
  /* Layout                                                                                 */

  const wide = useMediaQuery("(min-width: 1280px)");
  const [railOpen, setRailOpen] = useRailOpen();
  const [railTab, setRailTab] = useState<RailTab>("comments");
  const [narrowTab, setNarrowTab] = useState<NarrowTab>("quote");
  const commentCount = useCommentCounts("quote", [String(saved.quoteNo)])(saved.quoteNo);
  // A notification's link (`#comment-12`) opens the comments wherever they are on screen.
  const hash = useLocationHash();
  useEffect(() => {
    if (!/^comments?(-\d+)?$/.test(hash)) return;
    setRailOpen(true);
    setRailTab("comments");
    setNarrowTab("comments");
  }, [hash, setRailOpen]);
  const minMarginPct = ctx.settings.approval.minMarginPct;
  const expired = isExpired(saved);
  const gateTitle = saved.aiUnreviewed
    ? "Converted by AI: check it and mark it checked first"
    : saved.needsApproval
      ? "Needs approval first"
      : undefined;
  const unitWord = engine.unit === "boxes" ? "box" : "piece";
  const hasOrderSheets = run.result.columns.some((c) => c.orderSheets.length > 0);
  // One-time charges are prices: staff without `prices.view` don't see them.
  const oneTime = seePrices ? run.result.oneTime : [];
  // Supplier prices are costs: the Board prices panel needs both, and replaces the board
  // picker's own "Compare suppliers" table where it shows.
  const boardPrices = seePrices && seeCosts && quoteBoard(saved.quoteType, run.inputs) !== null;

  const header: QuoteHeaderValue = draft.header;
  const noteIds = { customer: useId(), internal: useId() };

  const discard = () => {
    setDraft(baseline);
    toast.success("Changes discarded");
  };

  // rl-erp's layout: the quote details, then the quote type's cards two by two across the
  // page, then the price columns and the price table at full width. The header and a strip
  // of prices stay pinned while the inputs scroll.
  const inputsBody = (
    <div className="flex min-w-0 flex-col gap-4">
      <QuoteAtAGlance
        draft={draft}
        customerName={draft.header.customerCode === saved.customerCode ? saved.customerName : null}
        run={run}
        spec={glanceSpec}
        showCosts={seeCosts}
      />
      <Panel title="Quote details">
        <QuoteHeaderFields
          value={header}
          customerName={saved.customerName}
          readOnly={readOnly}
          onChange={(patch) => edit((d) => ({ ...d, header: { ...d.header, ...patch } }))}
          yourRef={draft.copy.yourRef}
          onYourRefChange={(yourRef) => edit((d) => ({ ...d, copy: { ...d.copy, yourRef } }))}
        />
      </Panel>
      <BoardCompareOff off={boardPrices}>
        <Form
          inputs={draft.inputs}
          onChange={setInputs}
          ctx={ctx}
          result={run.result}
          readOnly={readOnly}
        />
      </BoardCompareOff>
    </div>
  );

  const pricingBody = (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel
        title="Price columns"
        description={`The ${engine.unit} the customer asked for`}
        contentClassName="space-y-4"
      >
        <ColumnsEditor
          value={columns}
          onChange={setColumns}
          modes={engine.columnModes}
          unit={engine.unit}
          readOnly={readOnly}
        />
        {seePrices && run.result.nearBreaks.length > 0 && (
          <NearBreaks
            nearBreaks={run.result.nearBreaks}
            columns={columns}
            result={run.result}
            readOnly={readOnly}
            onAdd={(v) =>
              setColumns({ ...columns, values: [...columns.values, v].sort((a, b) => a - b) })
            }
          />
        )}
      </Panel>

      <Panel
        title="Price by volume"
        description={`CAD per ${unitWord}; the quoted price is at the bottom`}
        contentClassName="space-y-4"
      >
        <Warnings warnings={run.result.warnings} />
        {seePrices ? (
          <PriceTable
            result={run.result}
            overrides={draft.priceOverrides}
            onOverridesChange={(priceOverrides) => edit((d) => ({ ...d, priceOverrides }))}
            minMarginPct={minMarginPct}
            unit={engine.unit}
            readOnly={readOnly}
            showCosts={seeCosts}
            onGpChange={(colKey, gp) =>
              edit((d) => ({
                ...d,
                inputs: {
                  ...d.inputs,
                  gpByCol: withBreakGp(d.inputs.gpByCol, run.result.columns, colKey, gp),
                },
              }))
            }
          />
        ) : (
          <p className="text-muted-foreground text-sm">Prices are not shown for your role.</p>
        )}
        {seePrices && !readOnly && (
          <p className="text-muted-foreground text-xs">
            Type a price in "Your price / pc" to override a column; clear it to go back to the
            calculated price.
            {seeCosts && minMarginPct > 0 && ` Margins under ${minMarginPct}% need a second look.`}
          </p>
        )}
        {seePrices && run.result.alternatives.length > 0 && (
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

      {boardPrices && (
        <BoardPrices
          quoteType={saved.quoteType}
          inputs={run.inputs}
          result={run.result}
          ctx={ctx}
          unit={engine.unit}
          readOnly={readOnly}
          onBoardChange={(board) =>
            edit((d) => ({ ...d, inputs: { ...d.inputs, board } as BaseInputs }))
          }
        />
      )}

      {(oneTime.length > 0 || hasOrderSheets) && (
        <div
          className={cn(
            "grid min-w-0 items-start gap-4",
            oneTime.length > 0 && hasOrderSheets && "xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]",
          )}
        >
          {hasOrderSheets && (
            <Panel
              title="Sheets to order"
              description="From the board supplier, with overs; for the order, never on the quote"
            >
              <SheetsToOrder columns={run.result.columns} />
            </Panel>
          )}
          {oneTime.length > 0 && (
            <Panel title="One-time charges" description="Billed once, as their own lines">
              <OneTimeCharges charges={oneTime} />
            </Panel>
          )}
        </div>
      )}

      {saved.status === "won" && saved.quoteType === "partition" && access.canCall("rollNeeds") && (
        <RollNeedsPanel source={{ quoteNo: saved.quoteNo }} />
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
            disabled={notesReadOnly}
            placeholder="ArtiosCAD file, assumptions, who asked…"
            onChange={(e) => {
              const internalNotes = e.target.value;
              editNotes((d) => ({ ...d, internalNotes }));
            }}
          />
        </QField>
      </Panel>

      <Panel
        title="Customer's copy"
        description="What the printed quote carries besides the prices"
      >
        <CustomerCopyFields
          value={draft.copy}
          onChange={(patch) => edit((d) => ({ ...d, copy: { ...d.copy, ...patch } }))}
          customerCode={header.customerCode}
          quantities={run.result.columns.map((c) => c.qty).filter((q) => q > 0)}
          hasFreight={run.result.columns.some(
            (c) => typeof c.values.freightPc === "number" && c.values.freightPc > 0,
          )}
          printedDefault={printedText(run.description)}
          readOnly={readOnly}
        />
      </Panel>
    </div>
  );

  const notes = (
    <NotesEditor
      value={draft.notesDoc}
      onChange={(notesDoc) => editNotes((d) => ({ ...d, notesDoc }))}
      readOnly={notesReadOnly}
    />
  );
  const timeline = <QuoteTimeline events={saved.events} />;
  const comments = <CommentThread kind="quote" recordKey={String(saved.quoteNo)} />;
  const replacement = saved.replacedBy
    ? saved.versions.find((v) => v.reference === saved.replacedBy)
    : undefined;
  const records = (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
      <Panel title="Sent log" description="Who each send went to, with the prices sent">
        <SentLog quote={saved} />
      </Panel>
      {saved.versions.length > 1 && (
        <Panel title="Versions" description="This quote and its requotes">
          <QuoteVersions quote={saved} />
        </Panel>
      )}
    </div>
  );

  return (
    <>
      <LeaveGuard
        shouldBlock={() => dirtyRef.current && !leavingRef.current}
        onSave={async () => (await saveRef.current()) !== null}
      />

      <header className="bg-background/95 supports-[backdrop-filter]:bg-background/80 sticky top-14 z-20 -mx-4 flex flex-col gap-2 border-b px-4 pt-2 pb-2.5 backdrop-blur-md sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link
                to="/quotes"
                className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs font-medium transition-colors"
              >
                <ArrowLeftIcon className="size-3.5" />
                All quotes
              </Link>
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="text-foreground text-xl font-semibold tracking-[-0.02em]">
                <span className="inline-flex items-baseline gap-2">
                  Quote <Code className="text-xl">{saved.reference}</Code>
                </span>
              </h1>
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
              {(saved.status === "draft" || saved.status === "sent") &&
                saved.replacedBy === null &&
                access.canCall("rateQuote") && <WinRatingSelect quote={saved} onRated={accept} />}
              {dirty && (
                <span
                  className="bg-warning-soft text-warning-ink rounded-full px-2 py-0.5 text-xs font-medium"
                  role="status"
                >
                  Unsaved changes
                </span>
              )}
            </div>
            <p className="text-muted-foreground truncate text-xs">
              {engine.title}
              {run.description.title && run.description.title !== engine.title
                ? ` · ${run.description.title}`
                : ""}
              {saved.customerName ? ` · ${saved.customerName}` : ""}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <EditorActions
              quote={saved}
              dirty={dirty}
              readOnly={notesReadOnly}
              busy={busy}
              gateTitle={gateTitle}
              onSave={onSaveClick}
              onDiscard={discard}
              onSend={() => openDialog("send")}
              onRequote={() => openDialog("requote")}
              onLost={() => openDialog("lost")}
              onConvert={() => openDialog("convert")}
              onPrint={print}
              onDuplicate={duplicate}
              onDelete={() => setDialog("delete")}
            />
            <HistoryButton
              kind="quote"
              recordKey={saved.quoteNo}
              title={`Quote ${saved.reference}`}
            />
          </div>
        </div>
        {seePrices && (
          <PriceStrip
            result={run.result}
            overrides={draft.priceOverrides}
            minMarginPct={minMarginPct}
            unit={engine.unit}
            showCosts={seeCosts}
          />
        )}
      </header>

      <QuoteAiConversion quote={saved} onChanged={(q) => accept(q)} />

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
      {replacement && (
        <Banner tone="info">
          <span className="flex-1">
            Replaced by quote{" "}
            <Link
              to="/quotes/$quoteNo"
              params={{ quoteNo: String(replacement.quoteNo) }}
              className="font-medium underline"
            >
              {replacement.reference}
            </Link>
            .
          </span>
        </Banner>
      )}
      <IncreaseBanner
        quote={saved}
        canRequote={access.canCall("requoteQuote")}
        onRequote={() => void openDialog("requote", true)}
      />
      {saved.status === "sent" && !replacement && (
        <Banner tone="neutral">
          <LockIcon className="size-4 shrink-0" />
          <span className="flex-1">
            Sent{saved.sentAt ? ` ${formatDate(saved.sentAt)}` : ""} and kept as the customer got
            it. Requote it to change the prices or the job; internal notes and requirements can
            still change. <FollowUpNote quote={saved} />
          </span>
        </Banner>
      )}
      {(saved.status === "won" || saved.status === "lost") &&
        saved.specNo === null &&
        !replacement && (
          <Banner tone="neutral">
            This quote is {saved.status}
            {saved.status === "lost" && (saved.lostReason || saved.lostNote)
              ? ` (${[saved.lostReason, saved.lostNote].filter(Boolean).join(": ")})`
              : ""}
            . Requote it to quote the customer again.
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
                to item <SpecLink specNo={saved.specNo} />
              </>
            )}
            {saved.salesOrderNo !== null && (
              <>
                {" "}
                with order <OrderLink orderNo={saved.salesOrderNo} />
              </>
            )}
            .
            {saved.specNo !== null && saved.salesOrderNo === null && (
              <ConvertedSpecWaiting specNo={saved.specNo} />
            )}
          </span>
        </Banner>
      )}

      {wide ? (
        <div
          className={cn(
            "grid items-start gap-4",
            railOpen
              ? "grid-cols-[minmax(0,1fr)_minmax(320px,360px)]"
              : "grid-cols-[minmax(0,1fr)_2.75rem]",
          )}
        >
          <div className="flex min-w-0 flex-col gap-4">
            {inputsBody}
            {pricingBody}
            {records}
            <Panel title="History">{timeline}</Panel>
          </div>
          <aside
            aria-label="Comments and requirements"
            className="sticky top-48 flex max-h-[calc(100vh-13rem)] min-w-0 flex-col overflow-y-auto pb-2"
          >
            {railOpen ? (
              <Tabs value={railTab} onValueChange={(v) => setRailTab(v as RailTab)}>
                <Panel
                  title={railTab === "comments" ? "Comments" : "Customer requirements"}
                  description={
                    railTab === "comments"
                      ? "Feedback and questions about this quote. Type @ to mention someone."
                      : "What the customer needs, for whoever approves and makes it"
                  }
                  action={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Hide comments and requirements"
                      onClick={() => setRailOpen(false)}
                    >
                      <PanelRightCloseIcon />
                    </Button>
                  }
                >
                  <TabsList className="mb-3 w-full">
                    <TabsTrigger value="comments">
                      Comments{commentCount > 0 ? ` (${commentCount})` : ""}
                    </TabsTrigger>
                    <TabsTrigger value="requirements">Requirements</TabsTrigger>
                  </TabsList>
                  <TabsContent value="comments">{comments}</TabsContent>
                  <TabsContent value="requirements">{notes}</TabsContent>
                </Panel>
              </Tabs>
            ) : (
              <button
                type="button"
                onClick={() => setRailOpen(true)}
                aria-label="Show comments and requirements"
                className="bg-card shadow-card text-muted-foreground hover:text-foreground flex flex-col items-center gap-2 rounded-xl px-2 py-3 text-xs font-medium transition-colors"
              >
                <PanelRightOpenIcon className="size-4" />
                {commentCount > 0 && (
                  <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[0.7rem] leading-4 font-semibold tabular-nums">
                    {commentCount}
                  </span>
                )}
                <span className="[writing-mode:vertical-rl]">Comments and requirements</span>
              </button>
            )}
          </aside>
        </div>
      ) : (
        <Tabs
          value={narrowTab}
          onValueChange={(v) => setNarrowTab(v as NarrowTab)}
          className="gap-4"
        >
          <TabsList className="w-full">
            <TabsTrigger value="quote">Quote</TabsTrigger>
            <TabsTrigger value="comments">
              Comments{commentCount > 0 ? ` (${commentCount})` : ""}
            </TabsTrigger>
            <TabsTrigger value="notes">Requirements</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="quote" className="flex flex-col gap-4">
            {inputsBody}
            {pricingBody}
          </TabsContent>
          <TabsContent value="comments">
            <Panel>{comments}</Panel>
          </TabsContent>
          <TabsContent value="notes">
            <Panel>{notes}</Panel>
          </TabsContent>
          <TabsContent value="history" className="flex flex-col gap-4">
            {records}
            <Panel title="History">{timeline}</Panel>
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
      <SendQuoteDialog
        quote={saved}
        open={dialog === "send"}
        onOpenChange={(o) => setDialog(o ? "send" : null)}
        onDone={(q) => {
          accept(q);
          setDialog(null);
        }}
      />
      <RequoteDialog
        quote={saved}
        open={dialog === "requote"}
        withIncrease={requoteWithIncrease}
        onOpenChange={(o) => setDialog(o ? "requote" : null)}
        onDone={(q) => void onRequoted(q)}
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

/**
 * Save (and Discard while there are changes), the steps the quote can take next, print, and
 * the rarer actions in a menu; each only when the user may call its RPC, and printing the
 * customer's copy needs `prices.view`. As in rl-erp there is no separate "Won": converting the
 * quote to a spec (and order) is what wins it. A sent quote is never edited back: Requote
 * makes the next version.
 */
function EditorActions({
  quote,
  dirty,
  readOnly,
  busy,
  gateTitle,
  onSave,
  onDiscard,
  onSend,
  onRequote,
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
  /** Why sending, printing and converting are blocked (AI conversion, approval), if they are. */
  readonly gateTitle: string | undefined;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly onSend: () => void;
  readonly onRequote: () => void;
  readonly onLost: () => void;
  readonly onConvert: () => void;
  readonly onPrint: () => void;
  readonly onDuplicate: () => void;
  readonly onDelete: () => void;
}) {
  const access = useAccess();
  const s = quote.status;
  const gated = gateTitle !== undefined;
  const locked = quote.approvalStatus === "submitted" && !quote.canApprove;
  const canStatus = access.canCall("setQuoteStatus");
  const canSend = access.canCall("sendQuote");
  const canRequote = access.canCall("requoteQuote");
  const canConvert =
    access.canCall("convertQuote") &&
    quote.specNo === null &&
    s !== "lost" &&
    quote.replacedBy === null;
  const canDelete =
    access.canCall("deleteQuote") &&
    s === "draft" &&
    quote.sentAt === null &&
    quote.specNo === null;
  const canDuplicate = access.canCall("duplicateQuote");
  const canPrint = access.can("prices.view");
  const working = busy !== null;
  return (
    <>
      {!readOnly && (
        <Button
          size="sm"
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
      {!readOnly && dirty && (
        <Button size="sm" variant="ghost" disabled={working} onClick={onDiscard}>
          <UndoIcon />
          Discard
        </Button>
      )}
      {canSend && s === "draft" && (
        <ActionButton
          icon={<SendIcon />}
          disabled={working || gated || locked}
          title={gateTitle}
          onClick={onSend}
        >
          Mark sent
        </ActionButton>
      )}
      {canConvert && (
        <ActionButton
          icon={<FileOutputIcon />}
          disabled={working || gated || locked}
          title={gateTitle}
          onClick={onConvert}
        >
          Convert to order
        </ActionButton>
      )}
      {canStatus && (s === "draft" || s === "sent") && (
        <ActionButton icon={<XIcon />} disabled={working || locked} onClick={onLost}>
          Lost
        </ActionButton>
      )}
      {canRequote && s !== "draft" && quote.replacedBy === null && (
        <ActionButton icon={<CopyPlusIcon />} disabled={working} onClick={onRequote}>
          Requote
        </ActionButton>
      )}
      {canPrint && (
        <ActionButton
          icon={<PrinterIcon />}
          disabled={working || gated}
          title={gateTitle}
          onClick={onPrint}
        >
          Print
        </ActionButton>
      )}
      {(canDuplicate || (canSend && s === "sent") || canDelete) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label="More actions" disabled={working}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canDuplicate && (
              <DropdownMenuItem onSelect={onDuplicate}>
                <CopyIcon />
                Duplicate
              </DropdownMenuItem>
            )}
            {canSend && s === "sent" && (
              <DropdownMenuItem onSelect={onSend}>
                <SendIcon />
                Log another send
              </DropdownMenuItem>
            )}
            {canDelete && (
              <>
                {canDuplicate && <DropdownMenuSeparator />}
                <DropdownMenuItem variant="destructive" disabled={locked} onSelect={onDelete}>
                  <Trash2Icon />
                  Delete draft
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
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
      <Button size="sm" variant="outline" disabled={disabled} onClick={onClick}>
        {icon}
        {children}
      </Button>
    </span>
  );
}

type RailTab = "comments" | "requirements";
type NarrowTab = "quote" | "comments" | "notes" | "history";

const RAIL_KEY = "rl-one.quote-requirements-open";

/**
 * Whether the comments and requirements rail is open, remembered on this device (open at
 * first, so the conversation about a quote is in view).
 */
function useRailOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return window.localStorage.getItem(RAIL_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const set = useCallback((next: boolean) => {
    setOpen(next);
    try {
      window.localStorage.setItem(RAIL_KEY, next ? "1" : "0");
    } catch {
      // Private mode: the choice lasts for this page only.
    }
  }, []);
  return [open, set];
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
