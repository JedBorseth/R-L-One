import { useAtomSet } from "@effect/atom-react";
import {
  awaitsConversion,
  type ConvertQuoteResult,
  type CustomerCode,
  partLetter,
  type Quote,
} from "@rl-one/domain";
import {
  type Alternative,
  type BaseInputs,
  type CalcColumn,
  CHIPBOARD_DOUBT,
  type ColumnsInput,
  cheaperForQuote,
  cutsFromRoll,
  DEFAULT_QTY_COLUMNS,
  forCustomer,
  movedPrices,
  type QuoteRates,
  type QuotingContext,
  quoteBoards,
  quoteEngine,
  resultAsSaved,
  runQuote,
  saysChipboardButCorrugated,
  setupRates,
  startingColumns,
  storedOtherPrice,
  unitPriceText,
  withOtherPrice,
  withPriceKept,
  withQuoteRates,
  withTypedPrice,
} from "@rl-one/domain/quoting";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import {
  ArrowLeftIcon,
  CheckIcon,
  ClipboardCheckIcon,
  CopyIcon,
  CopyPlusIcon,
  FileOutputIcon,
  LockIcon,
  MoreHorizontalIcon,
  PrinterIcon,
  SaveIcon,
  SendIcon,
  ShapesIcon,
  Trash2Icon,
  TruckIcon,
  UndoIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { OriginalQuoteFiles } from "@/components/app/original-quote";
import { Code, Panel } from "@/components/app/page";
import { PriceHistoryPanel } from "@/components/app/price-history";
import { RecordNav } from "@/components/app/record-nav";
import { RecordTabs, useOpenRecordTab } from "@/components/app/record-tabs";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { OrderLink, SpecLink } from "@/components/links";
import { RollNeedsPanel } from "@/components/purchasing/roll-needs-panel";
import { ConvertedSpecWaiting } from "@/components/quotes/converted-spec";
import { QuoteCustomer } from "@/components/quotes/quote-customer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useCustomerCurrency } from "@/lib/customer-currency";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import { noteLiveChange } from "@/lib/live-queries";
import { openedLater } from "@/lib/preloadable";
import { mergeDeep, sameValue } from "@/lib/shared-edit";
import { cn } from "@/lib/utils";
import { quoteRequestsKey } from "@/rpc/quote-requests";
import {
  deleteQuoteMutation,
  duplicateQuoteMutation,
  quoteKeys,
  quotesKey,
  saveQuoteMutation,
} from "@/rpc/quotes";

import { lastSubmission, waitsForApprover } from "./approval";
import { ApprovalBar } from "./approval-bar";
import { useQuoteApprovers } from "./approvers";
import { AskedFor } from "./asked-for";
import { AwaitingConversion } from "./awaiting-conversion";
import { BoardCompareOff } from "./board-picker";
import { CustomerCopyFields } from "./copy-fields";
import { earlierPricesOf, requoteInHand } from "./earlier-prices";
import { ApprovalBadge, approvalBesideStatus, isExpired } from "./editor/badges";
import {
  type Breaks,
  hiddenQuantitiesOf,
  withBreakGp,
  withBreakValue,
  withoutBreak,
} from "./editor/breaks";
import { CostingTab } from "./editor/costing-tab";
import {
  changedNames,
  changesOf,
  changesPricing,
  draftOf,
  type QuoteDraft,
  repricedBy,
  withBreaks,
  withCustomer,
  withToolingTicks,
} from "./editor/draft";
import { ExchangeRatesField } from "./editor/exchange-rates";
import { ExtrasFields } from "./editor/extras-fields";
import { QuoteFacts } from "./editor/facts";
import { IncreaseBanner } from "./editor/increase-banner";
import { LeaveGuard } from "./editor/leave-guard";
import { type MoreSection, MoreSections } from "./editor/more-sections";
import { NewToolingFields } from "./editor/new-tooling-fields";
import { OneTimeFields } from "./editor/one-time-fields";
import { PalletPriceField } from "./editor/pallet-price";
import { PricePanel, type RememberedColumns } from "./editor/price-panel";
import { PriceStrip } from "./editor/price-strip";
import { Alternatives, NearBreaks, PanelWarnings } from "./editor/result-panels";
import { SameSizeItems } from "./editor/same-size-items";
import { TargetHourlyField } from "./editor/target-hourly";
import { useUnreadBoxes } from "./editor/unread-boxes";
import { QuoteVersions, SentLog } from "./editor/versions";
import { ZoneFreightFields } from "./editor/zone-freight-fields";
import { CustomerCurrency, QField, QuoteForm } from "./fields";
import { NotesEditor } from "./notes-editor";
import { OverLayouts } from "./over-layout";
import { QuoteAiConversion } from "./quote-ai-conversion";
import { printedText } from "./quote-copy";
import { JobSection, type QuoteHeaderValue } from "./quote-header";
import { QuoteSamples } from "./quote-samples";
import { QuoteSetPanel } from "./quote-set";
import {
  convertLabel,
  mayConvert,
  type QuoteStatusAction,
  QuoteStatusMenu,
  useUndoDecision,
} from "./quote-status-menu";
import { QuoteTimeline } from "./quote-timeline";
import { RebuildNotice } from "./rebuild-apply";
import { forgetQuote, RecentQuotes } from "./recent-quotes";
import { QUOTE_TYPE_UI } from "./types";
import { FollowUpNote, WinRatingSelect } from "./win-rating";

const TakeBackDialog = openedLater(() =>
  import("./take-back-dialog").then((m) => m.TakeBackDialog),
);
const SubmitDialog = openedLater(() => import("./submit-dialog").then((m) => m.SubmitDialog));
const ChangeQuoteTypeDialog = openedLater(() =>
  import("./change-type-dialog").then((m) => m.ChangeQuoteTypeDialog),
);
const ConvertQuoteDialog = openedLater(() =>
  import("./convert-dialog").then((m) => m.ConvertQuoteDialog),
);
const DuplicateForOtherDialog = openedLater(() =>
  import("./duplicate-for-other-dialog").then((m) => m.DuplicateForOtherDialog),
);
const LostQuoteDialog = openedLater(() => import("./lost-dialog").then((m) => m.LostQuoteDialog));
const RequoteDialog = openedLater(() => import("./requote-dialog").then((m) => m.RequoteDialog));
const SendQuoteDialog = openedLater(() => import("./send-dialog").then((m) => m.SendQuoteDialog));
const WonQuoteDialog = openedLater(() => import("./won-dialog").then((m) => m.WonQuoteDialog));

/**
 * The quote editor (docs/quoting.md, "Web"; rl-erp quotes.js `renderTplDetail`). It keeps a
 * local draft of the header, inputs, manual prices and notes, runs the engine on every change
 * for the live prices, and saves only what changed. Under the header and any banners are the
 * quote's tabs (`RecordTabs`): Quote has the inputs on the left, in the quote type's own
 * sections, and "Quantities and prices" always in view on the right. The draft lives here,
 * above the tabs, so moving between them keeps unsaved changes. Staff who can't save quotes see it read-only; the price
 * panels need `prices.view`, the engine's cost workings `costs.view` and margins `margins.view`.
 */
export function QuoteEditor({
  quote,
  ctx: setupCtx,
  viewer,
  opens,
}: {
  /** The saved quote, as the server last returned it. */
  readonly quote: Quote;
  /** Setup's context: the editor prices at the quote's own exchange rates over it. */
  readonly ctx: QuotingContext;
  /** The signed-in staff member: whether they wrote the quote or approve quotes. */
  readonly viewer?: { readonly id: string; readonly email: string } | undefined;
  /** A dialog to start with, for whoever may use it (`?do=` on the page). */
  readonly opens?: "requote" | "won" | "convert" | undefined;
}) {
  const navigate = useNavigate();
  const access = useAccess();
  const quoteNo = quote.quoteNo;

  // The saved quote this draft is based on, and the draft itself.
  const [saved, setSaved] = useState(quote);
  const baseline = useMemo(() => draftOf(saved, setupCtx), [saved, setupCtx]);
  const [draft, setDraft] = useState<QuoteDraft>(baseline);
  // Everything below prices at the quote's own exchange rates (docs/quoting.md, "A quote's own
  // exchange rates"), buying board from the suppliers preferred for its customer.
  const { customerCode } = draft.header;
  const currency = useCustomerCurrency(customerCode, draft.rates.usdSell, saved);
  const ctx = useMemo(
    () => withQuoteRates(forCustomer(setupCtx, customerCode), draft.rates),
    [setupCtx, customerCode, draft.rates],
  );
  /** The saved quote's rates when they are not Setup's: a requote or copy may keep them. */
  const ownRates =
    baseline.rates.fxUSDCAD !== setupCtx.settings.fxUSDCAD ||
    baseline.rates.usdSell !== setupCtx.settings.usdSell
      ? baseline.rates
      : null;
  /** A newer version someone else saved while this one had unsaved changes. */
  const [conflict, setConflict] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | "won"
    | "lost"
    | "convert"
    | "delete"
    | "send"
    | "requote"
    | "submit"
    | "type"
    | "takeBack"
    | "copy"
    | null
  >(() => {
    if (opens === "requote") {
      return access.canCall("requoteQuote") &&
        quote.status !== "draft" &&
        !quote.replacedBy &&
        !requoteInHand(quote)
        ? opens
        : null;
    }
    if (opens === "won") {
      return access.canCall("setQuoteStatus") &&
        (quote.status === "draft" || quote.status === "sent") &&
        !quote.replacedBy
        ? opens
        : null;
    }
    return opens === "convert" && mayConvert(access, quote) ? opens : null;
  });

  const changes = useMemo(() => changesOf(draft, baseline), [draft, baseline]);
  const dirty = Object.keys(changes).length > 0;
  const unread = useUnreadBoxes();
  const unsaved = dirty || unread.any;
  useReportEditing(unsaved);

  const engine = quoteEngine(saved.quoteType);
  const { Form, Pricing, Shipping, StockSheets } = QUOTE_TYPE_UI[saved.quoteType];
  const canEdit = access.canCall("saveQuote");
  const seePrices = access.can("prices.view");
  const seeCosts = access.can("costs.view");
  const seeMargins = seePrices && access.can("margins.view");
  const lockedForApproval = waitsForApprover(saved);
  // Once sent, a quote stays as the customer got it (a change is a requote); only the internal
  // notes and the requirements page can still change.
  const readOnly = !canEdit || saved.status !== "draft" || lockedForApproval;
  const notesReadOnly = lockedForApproval;
  const viewerMayWithdraw =
    viewer !== undefined &&
    (saved.createdBy === viewer.id ||
      saved.pricedBy === viewer.id ||
      lastSubmission(saved.events)?.createdBy === viewer.id);
  const approvers = useQuoteApprovers(ctx.settings.approval.approvers);
  const isViewer = (email: string) =>
    viewer !== undefined && email.trim().toLowerCase() === viewer.email.trim().toLowerCase();
  const viewerIsApprover =
    ctx.settings.approval.approvers.some(isViewer) ||
    (approvers?.anyone === true && approvers.able.some((person) => isViewer(person.email)));

  // The live calculation: cheap, so on every change.
  const run = useMemo(
    () => runQuote(saved.quoteType, draft.inputs, ctx),
    [saved.quoteType, draft.inputs, ctx],
  );
  // Prices the quote at a few more quantities, so it waits for a pause in the typing.
  const settledRun = useDeferredValue(run);
  const cheaper = useMemo(
    () => cheaperForQuote(saved.quoteType, settledRun, ctx),
    [saved.quoteType, settledRun, ctx],
  );
  const columns: ColumnsInput = draft.inputs.columns ?? run.inputs.columns;
  // The prices are the saved ones until something that sets them is changed: the list and the
  // customer's copy show those, whatever costs have done since.
  const repricing = repricedBy(changes);
  const moved = useMemo(() => {
    const today = runQuote(
      saved.quoteType,
      baseline.inputs,
      withQuoteRates(forCustomer(setupCtx, baseline.header.customerCode), baseline.rates),
    );
    return movedPrices(saved.breaks, today.result, baseline.priceOverrides);
  }, [saved, baseline, setupCtx]);
  const result = useMemo(() => {
    if (repricing) return run.result;
    const shown = moved.length === 0 ? run.result : resultAsSaved(run.result, saved.breaks);
    const other = storedOtherPrice(saved.results);
    return other === null || !shown.otherPrice ? shown : withOtherPrice(shown, other);
  }, [repricing, moved, run.result, saved.breaks, saved.results]);
  // Refs read by callbacks that outlive a render (keyboard, leave guard, async saves).
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const unreadRef = useRef(unread);
  unreadRef.current = unread;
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
        setDraft(draftOf(q, setupCtx));
      }
    },
    [setupCtx],
  );

  // The server's copy changed (a refetch after any quote mutation).
  const lastProp = useRef(quote);
  useEffect(() => {
    if (quote === lastProp.current) return;
    lastProp.current = quote;
    const theirs = quote.updatedAt.getTime();
    const ours = saved.updatedAt.getTime();
    if (theirs < ours) return;
    // Something else about the quote moved (its status, a follow-up): nothing here to ask about.
    const sameDraft =
      quote.quoteType === saved.quoteType &&
      sameValue(draftOf(quote, setupCtx), draftOf(saved, setupCtx));
    if (theirs === ours || !dirtyRef.current || sameDraft) {
      setSaved(quote);
      setConflict(null);
      if (!dirtyRef.current) setDraft(draftOf(quote, setupCtx));
    } else {
      setConflict(quote);
    }
  }, [quote, saved, setupCtx]);

  const edit = (fn: (d: QuoteDraft) => QuoteDraft) => {
    if (!readOnly) setDraft(fn);
  };
  /** Internal notes and the requirements page, editable after sending. */
  const editNotes = (fn: (d: QuoteDraft) => QuoteDraft) => {
    if (!notesReadOnly) setDraft(fn);
  };
  const { quoteType } = saved;
  const setInputs = (inputs: BaseInputs) =>
    edit((d) => withToolingTicks(d, withBreaks(d, quoteType, ctx, { inputs }), quoteType, ctx));
  const setColumns = (next: ColumnsInput) =>
    edit((d) => withBreaks(d, quoteType, ctx, { inputs: { ...d.inputs, columns: next } }));
  const addQuantity = (v: number) =>
    setColumns({ ...columns, values: [...columns.values, v].sort((a, b) => a - b) });
  const setBreaks = (change: (b: Breaks, columns: ColumnsInput) => Breaks) =>
    edit((d) =>
      withBreaks(
        d,
        quoteType,
        ctx,
        change(
          { inputs: d.inputs, unsent: d.unsent, overrides: d.priceOverrides },
          d.inputs.columns ?? columns,
        ),
      ),
    );
  const setOverride = (d: QuoteDraft, column: CalcColumn, price: number | null): QuoteDraft => ({
    ...d,
    priceOverrides: withTypedPrice(d.priceOverrides, column, price),
  });

  /* -------------------------------------------------------------------------------------- */
  /* Mutations                                                                              */

  const saveQuote = useAtomSet(saveQuoteMutation, { mode: "promiseExit" });
  const duplicateQuote = useAtomSet(duplicateQuoteMutation, { mode: "promiseExit" });
  const deleteQuote = useAtomSet(deleteQuoteMutation, { mode: "promiseExit" });

  const changesRef = useRef(changes);
  changesRef.current = changes;
  const hiddenNowRef = useRef<ReadonlyArray<number> | null>(null);
  hiddenNowRef.current =
    readOnly || draft.unsent.length === 0 ? null : hiddenQuantitiesOf(result.columns, draft.unsent);
  const inFlightSaveRef = useRef<Promise<Quote | null> | null>(null);

  /**
   * Saves what changed. Resolves the saved quote, or null when it failed (toasted) or a box holds
   * something that can't be saved (said, and entered).
   */
  const save = useCallback(async (): Promise<Quote | null> => {
    if (unreadRef.current.stop()) return null;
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
      const changes = changesRef.current;
      // The server prices the quote again as it saves, and a sq ft bracket's quantity can come
      // out different under today's rates: the breaks not sent go by where they stand now.
      const hiddenQuantities = hiddenNowRef.current;
      const exit = await saveQuote({
        payload: {
          quoteNo,
          seenUpdatedAt: savedRef.current.updatedAt,
          ...changes,
          // The inputs are this type's: someone else may have moved the quote to another since.
          ...(changes.inputs === undefined ? {} : { quoteType: savedRef.current.quoteType }),
          ...(hiddenQuantities === null ? {} : { copy: { ...changes.copy, hiddenQuantities } }),
        },
        reactivityKeys: quoteKeys(quoteNo),
      });
      busyRef.current = null;
      setBusy(null);
      if (Exit.isSuccess(exit)) {
        accept(exit.value, { sentDraft });
        return exit.value;
      }
      // Someone may have just saved it: fetched again, theirs is offered above the quote.
      noteLiveChange();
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
          (dirtyRef.current || unreadRef.current.now()) &&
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

  /** What the other person saved with what is typed here on top; null when it can't be merged. */
  const merged = useMemo(
    () =>
      conflict === null || conflict.quoteType !== saved.quoteType
        ? null
        : mergeDeep(baseline, draft, draftOf(conflict, setupCtx)),
    [conflict, saved.quoteType, baseline, draft, setupCtx],
  );

  /** Prices the quote again as it stands, at today's costs, and saves that. */
  const priceToday = async () => {
    if (busyRef.current !== null) return;
    setBusy("save");
    const exit = await saveQuote({
      payload: {
        quoteNo,
        seenUpdatedAt: savedRef.current.updatedAt,
        inputs: draftRef.current.inputs,
        quoteType: savedRef.current.quoteType,
      },
      reactivityKeys: quoteKeys(quoteNo),
    });
    setBusy(null);
    if (Exit.isSuccess(exit)) {
      accept(exit.value);
      toast.success(`Quote ${exit.value.reference} priced at today's costs`);
      return;
    }
    noteLiveChange();
    toast.error("Couldn't price the quote", { description: describeExit(exit) });
  };

  /** Saves first when there are changes; null when the save failed. */
  const ensureSaved = async () =>
    dirtyRef.current || unreadRef.current.now() || inFlightSaveRef.current ? save() : saved;

  const [requoteWithIncrease, setRequoteWithIncrease] = useState(false);
  const openDialog = async (
    which:
      | "won"
      | "lost"
      | "convert"
      | "send"
      | "requote"
      | "submit"
      | "type"
      | "takeBack"
      | "copy",
    withIncrease = false,
  ) => {
    setRequoteWithIncrease(withIncrease);
    if (await ensureSaved()) setDialog(which);
  };

  const { undo, pending: undoing } = useUndoDecision((q) => accept(q));
  /** A change picked from the status in the header. Approving has its own panel under it. */
  const onStatus = (action: QuoteStatusAction, q: Quote) => {
    if (action === "undo") void undo(q);
    else if (action !== "approve") void openDialog(action);
  };

  const duplicate = async (
    keepRates: boolean,
    requestNo?: number,
    forCustomer?: CustomerCode,
  ): Promise<void> => {
    if (!(await ensureSaved())) return;
    setBusy("duplicate");
    const exit = await duplicateQuote({
      payload: {
        quoteNo,
        ...(keepRates ? { keepRates } : {}),
        ...(requestNo === undefined ? {} : { requestNo }),
        ...(forCustomer === undefined ? {} : { customerCode: forCustomer }),
      },
      reactivityKeys: requestNo === undefined ? [quotesKey] : [quotesKey, quoteRequestsKey],
    });
    setBusy(null);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `Copied to quote ${exit.value.reference}`,
        saved.breaks.some((b) => b.priceOverride)
          ? { description: "Its prices are worked out afresh, not the typed ones." }
          : undefined,
      );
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
      if (viewer) forgetQuote(viewer.id, quoteNo);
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

  const onConverted = (r: Pick<ConvertQuoteResult, "quote">) => {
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

  const openTab = useOpenRecordTab();
  const [openMore, setOpenMore] = useState<ReadonlySet<string>>(new Set());
  const toggleMore = (key: string) => {
    // Closing it would lose what is typed there and can't be read.
    const part = openMore.has(key) ? document.querySelector(`[data-more="${key}"]`) : null;
    if (part && unread.stop(part)) return;
    setOpenMore((open) => {
      const next = new Set(open);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };
  /** Opens a part of the More row and goes to it. */
  const showMore = (key: string) => {
    setOpenMore((open) => new Set(open).add(key));
    requestAnimationFrame(() =>
      document.querySelector(`[data-more="${key}"]`)?.scrollIntoView({ block: "nearest" }),
    );
  };
  const remembered = useRef<RememberedColumns>({});
  // "Quantities and prices" sticks under the header, whose height changes as it wraps.
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  useEffect(() => {
    if (!header) return;
    const observer = new ResizeObserver(() => setHeaderHeight(header.offsetHeight));
    observer.observe(header);
    return () => observer.disconnect();
  }, [header]);
  const minMarginPct = ctx.settings.approval.minMarginPct;
  // A quote the rules let through (an approver's own) can go to the approvers all the same.
  const maySubmitAnyway =
    access.canCall("submitQuote") &&
    saved.status === "draft" &&
    saved.approvalStatus === "none" &&
    !saved.needsApproval &&
    !saved.aiUnreviewed &&
    ctx.settings.approval.required === "all" &&
    ctx.settings.approval.approvers.length > 0;
  const expired = isExpired(saved);
  const gateTitle = saved.aiUnreviewed
    ? "Converted by AI: check it and mark it checked first"
    : saved.needsApproval
      ? "Needs approval first"
      : undefined;
  // Supplier prices are costs: the Board prices panel needs both, and replaces the board
  // picker's own "Compare suppliers" table where there is one.
  const boardPrices = seePrices && seeCosts && quoteBoards(saved.quoteType, run.inputs).length > 0;

  const priced = result.columns.filter((c) => c.qty > 0);
  const sending = priced.filter((c) => !draft.unsent.includes(c.key)).length;
  const form = {
    inputs: draft.inputs,
    onChange: setInputs,
    ctx,
    result,
    readOnly,
    customerCode: draft.header.customerCode,
  };
  const setHeaderFields = (patch: Partial<QuoteHeaderValue>) =>
    edit((d) => withCustomer(d, baseline, patch));
  const setCopy = (patch: Partial<QuoteDraft["copy"]>) =>
    edit((d) => ({ ...d, copy: { ...d.copy, ...patch } }));
  const noteIds = { customer: useId(), internal: useId() };

  // A copy leaves the original's typed prices behind: said until something is done with it.
  const copiedAfresh =
    saved.status === "draft" && saved.events.length === 1 && !dirty
      ? saved.events.find((e) => e.action === "duplicated" && /worked out afresh/.test(e.note))
      : undefined;

  const [fresh, setFresh] = useState(0);
  /** Draws the boxes again when one holds text the draft never had, which would stay in it. */
  const dropUnread = () => {
    if (unread.now()) setFresh((n) => n + 1);
  };
  const discard = () => {
    setDraft(baseline);
    dropUnread();
    toast.success("Changes discarded");
  };

  const noteCount = [draft.customerNotes, draft.internalNotes].filter((t) => t.trim()).length;
  const copyFilled = [
    draft.copy.ourRef,
    draft.copy.join,
    draft.copy.printed,
    draft.copy.attention,
    draft.copy.approvedBy,
    draft.copy.note,
    draft.copy.specialInstructions,
    draft.ownTerms ?? "",
    draft.ordering.reorderFrequency,
  ].some((t) => t.trim() !== "");
  const extraCharges = draft.inputs.oneTimeCharges?.length ?? 0;
  const paidTooling = result.oneTime.filter((c) => c.paidOnOrder !== undefined);
  const billedAgain = result.oneTime.some((c) => c.toConfirm || c.amount > 0)
    ? draft.inputs.toolingBilledAgain
    : undefined;
  // All on one row at 1440 px wide: what a button says is kept to what the prices beside it don't.
  const more: ReadonlyArray<MoreSection> = [
    ...(Shipping
      ? [
          {
            key: "shipping",
            title: "Pallets and freight",
            // Typed on a type that lays no pallet out; the prices beside it show the others'.
            says: run.inputs.piecesPerPallet
              ? `${formatInteger(run.inputs.piecesPerPallet)} a pallet`
              : undefined,
            content: (
              <>
                <Shipping {...form} />
                {seePrices && (
                  <ZoneFreightFields
                    inputs={draft.inputs}
                    onChange={setInputs}
                    result={result}
                    customerCode={draft.header.customerCode}
                    shipToAddressId={draft.copy.shipToAddressId}
                    readOnly={readOnly}
                  />
                )}
              </>
            ),
          },
        ]
      : []),
    // A custom quote has its tooling charges in its own form; every quote has the ticks.
    {
      key: "tooling",
      title: "Tooling",
      says:
        [
          draft.tooling.newDie ? "new die" : "",
          draft.tooling.newPlates ? "new plates" : "",
          quoteType !== "custom" && extraCharges > 0 ? String(extraCharges) : "",
        ]
          .filter((s) => s !== "")
          .join(", ") || undefined,
      filled:
        (quoteType !== "custom" && extraCharges > 0) ||
        draft.tooling.newDie ||
        draft.tooling.newPlates,
      content: (
        <>
          <NewToolingFields
            value={draft.tooling}
            onChange={(tooling) => editNotes((d) => ({ ...d, tooling }))}
            charges={result.oneTime}
            readOnly={notesReadOnly || !canEdit}
          />
          {quoteType !== "custom" && (
            <OneTimeFields
              quoteType={quoteType}
              inputs={draft.inputs}
              currency={currency}
              onChange={setInputs}
              readOnly={readOnly}
            />
          )}
        </>
      ),
    },
    {
      key: "copy",
      title: "Customer's copy",
      says: `${draft.header.validDays} days`,
      filled: copyFilled,
      content: (
        <CustomerCopyFields
          header={draft.header}
          onHeaderChange={setHeaderFields}
          value={draft.copy}
          onChange={setCopy}
          hasFreight={result.columns.some(
            (c) => typeof c.values.freightPc === "number" && c.values.freightPc > 0,
          )}
          twoPrices={result.otherPrice ?? null}
          printedDefault={printedText(run.description)}
          joinDefault={run.description.join ?? ""}
          approvalLine={ctx.settings.printApprovalLine}
          ordering={draft.ordering}
          onOrderingChange={(ordering) => edit((d) => ({ ...d, ordering }))}
          ownTerms={draft.ownTerms}
          onOwnTermsChange={(ownTerms) => edit((d) => ({ ...d, ownTerms }))}
          setupTerms={ctx.settings.terms}
          sentTerms={saved.sentTerms}
          readOnly={readOnly}
        />
      ),
    },
    {
      key: "notes",
      title: "Notes",
      says: noteCount > 0 ? String(noteCount) : undefined,
      filled: noteCount > 0,
      content: (
        <div className="grid gap-3 pb-2.5 md:grid-cols-2">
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
        </div>
      ),
    },
  ];

  // The inputs on the left in labelled rows, the prices beside them; one under the other where
  // the page is narrow (by its own width, so the open sidebar counts).
  const quoteTab = (
    <div
      key={fresh}
      className="grid min-w-0 gap-x-6 gap-y-4 @4xl/quote:grid-cols-[minmax(0,1fr)_30.5rem] compact:@4xl/quote:gap-x-5"
    >
      <div className="min-w-0">
        <QuoteForm readOnly={readOnly}>
          <JobSection
            value={draft.header}
            onChange={setHeaderFields}
            customerName={saved.customerName}
            readOnly={readOnly}
            yourRef={draft.copy.yourRef}
            onYourRefChange={(yourRef) => setCopy({ yourRef })}
            shipToAddressId={draft.copy.shipToAddressId}
            onShipToChange={(shipToAddressId) => setCopy({ shipToAddressId })}
          />
        </QuoteForm>
        <div className="border-t pt-2 compact:pt-1">
          <BoardCompareOff off={boardPrices}>
            <CustomerCurrency value={currency}>
              <AskedFor asked={saved.asked} board={run.description.boardLabel} />
              <OverLayouts value={run.result.overLayout ?? []}>
                <Form {...form} />
              </OverLayouts>
            </CustomerCurrency>
          </BoardCompareOff>
        </div>
        <div className="border-t pt-2 compact:pt-1">
          <ExtrasFields
            quoteType={quoteType}
            inputs={draft.inputs}
            onChange={setInputs}
            ctx={ctx}
            readOnly={readOnly}
          />
        </div>
        <MoreSections sections={more} open={openMore} onToggle={toggleMore} />
      </div>
      <PricePanel
        className="scroll-mt-40 self-start @4xl/quote:sticky @4xl/quote:top-(--quote-panel-top) @4xl/quote:max-h-[calc(100svh-var(--quote-panel-top)-1rem)] @4xl/quote:overflow-y-auto @4xl/quote:[scrollbar-width:thin]"
        columns={columns}
        gpByCol={draft.inputs.gpByCol}
        result={result}
        overrides={draft.priceOverrides}
        earlier={earlierPricesOf(saved)}
        unsent={draft.unsent}
        modes={engine.columnModes}
        unit={engine.unit}
        minMarginPct={minMarginPct}
        readOnly={readOnly}
        showPrices={seePrices}
        showCosts={seeCosts}
        showMargins={seeMargins}
        currency={currency}
        remembered={remembered}
        startAt={(mode) => startingColumns(mode, DEFAULT_QTY_COLUMNS, ctx).values}
        onColumnsChange={setColumns}
        onValueChange={(place, value, own) =>
          setBreaks((b, cols) => withBreakValue(b, cols, place, value, own))
        }
        onRemove={(place) => setBreaks((b, cols) => withoutBreak(b, cols, place))}
        onGpChange={(column, gpPct) =>
          // Margin and price set the same thing: a typed margin takes back a typed price.
          edit((d) => ({
            ...setOverride(d, column, null),
            inputs: withBreakGp(d.inputs, d.inputs.columns ?? columns, column.key, gpPct),
          }))
        }
        restorePoint={() => {
          const { inputs, unsent, priceOverrides } = draft;
          return () => edit((d) => ({ ...d, inputs, unsent, priceOverrides }));
        }}
        onPriceChange={(column, price) => edit((d) => setOverride(d, column, price))}
        onPricesKept={(stale) =>
          edit((d) => ({ ...d, priceOverrides: stale.reduce(withPriceKept, d.priceOverrides) }))
        }
        onSentChange={(column, sent) =>
          edit((d) =>
            withBreaks(d, quoteType, ctx, {
              unsent: sent ? d.unsent.filter((k) => k !== column.key) : [...d.unsent, column.key],
            }),
          )
        }
        cheaper={cheaper}
        onAddQuantity={addQuantity}
        pricing={
          <>
            <Pricing {...form} />
            {seePrices && seeCosts && (
              <TargetHourlyField inputs={draft.inputs} onChange={setInputs} result={result} />
            )}
            {seePrices && (
              <PalletPriceField
                options={ctx.settings.palletPrices}
                currency={currency}
                value={draft.copy}
                onChange={setCopy}
              />
            )}
            {seePrices && (
              <ExchangeRatesField
                value={draft.rates}
                setup={setupRates(setupCtx.settings)}
                readOnly={readOnly}
                onChange={(patch) => edit((d) => ({ ...d, rates: { ...d.rates, ...patch } }))}
              />
            )}
          </>
        }
      >
        <div className="space-y-2.5 px-3 py-2 compact:space-y-2">
          <PanelWarnings warnings={result.warnings} />
          {!readOnly && saved.specNo === null && access.canCall("searchSpecsBySize") && (
            <SameSizeItems dims={run.description.dims} customerCode={draft.header.customerCode} />
          )}
          <QuoteFacts
            result={result}
            overrides={draft.priceOverrides}
            showPrices={seePrices}
            showCosts={seeCosts}
            quoteDate={draft.header.quoteDate}
            validDays={draft.header.validDays}
            palletPrice={draft.copy.palletPrice}
            palletSize={draft.copy.palletSize}
            priceLists={ctx.board.books.map((b) => b.name)}
            onCompareBoard={boardPrices ? () => openTab("costing") : undefined}
            onEditShipping={Shipping ? () => showMore("shipping") : undefined}
            onEditTerms={() => showMore("copy")}
          />
          {seePrices && result.nearBreaks.length > 0 && (
            <NearBreaks
              // One already offered under its break is not offered twice.
              nearBreaks={result.nearBreaks.filter(
                (nb) => !cheaper.some((c) => c.columnKey === nb.columnKey && c.qty === nb.qty),
              )}
              columns={columns}
              result={result}
              readOnly={readOnly}
              onAdd={addQuantity}
            />
          )}
          {seePrices && result.alternatives.length > 0 && (
            <section aria-label="Alternatives" className="space-y-1">
              <h3 className="text-xs font-semibold">Another way to make it</h3>
              <Alternatives
                alternatives={result.alternatives}
                columns={result.columns}
                readOnly={readOnly}
                onUse={(a: Alternative) =>
                  setInputs({ ...draft.inputs, ...(a.patch as Partial<BaseInputs>) })
                }
              />
            </section>
          )}
        </div>
      </PricePanel>
    </div>
  );

  const notes = (
    <NotesEditor
      value={draft.notesDoc}
      onChange={(notesDoc) => editNotes((d) => ({ ...d, notesDoc }))}
      readOnly={notesReadOnly}
    />
  );
  // What has been written down: the headings and dividers of the template don't count.
  const requirements = draft.notesDoc.filter(
    (b) => b.text.trim() !== "" && !["h1", "h2", "h3", "divider"].includes(b.type),
  ).length;
  const replacement = saved.replacedBy
    ? saved.versions.find((v) => v.reference === saved.replacedBy)
    : undefined;
  const inHand = requoteInHand(saved);
  const history = (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
      <Panel title="What happened">
        <QuoteTimeline events={saved.events} />
      </Panel>
      <div className="grid min-w-0 gap-4">
        <PriceHistoryPanel of={saved} />
        <Panel title="Sent log" description="Who each send went to, with the prices sent">
          <SentLog quote={saved} />
        </Panel>
        {saved.versions.length > 1 && (
          <Panel title="Versions" description="This quote and its requotes">
            <QuoteVersions quote={saved} />
          </Panel>
        )}
      </div>
    </div>
  );

  return (
    <div
      ref={unread.ref}
      // A form without a `<form>`, for Enter (`lib/long-form.ts`). What is typed while it saves is kept
      // (`accept`), so the save holds no box.
      data-form=""
      data-next-at-once=""
      className="@container/quote flex min-w-0 flex-col gap-3 compact:gap-1.5 [&_[data-slot=tabs]]:gap-4 compact:[&_[data-slot=tabs]]:gap-2"
      style={
        {
          "--quote-panel-top": `calc(var(--app-header-h) + ${headerHeight + 8}px)`,
        } as CSSProperties
      }
    >
      <LeaveGuard
        withinPage
        shouldBlock={() => (dirtyRef.current || unreadRef.current.now()) && !leavingRef.current}
        onSave={unread.any ? undefined : async () => (await saveRef.current()) !== null}
        description={
          unread.any
            ? "Something typed in a box here can't be used, so the quote can't be saved until it is put right. Leaving now throws away every change that is not saved."
            : undefined
        }
      />

      <header
        ref={setHeader}
        className="bg-background/95 supports-[backdrop-filter]:bg-background/80 sticky top-(--app-header-h) z-20 -mx-4 -mt-4 flex lg:-mt-6 compact:-mt-2 flex-col gap-2 border-b px-4 py-2 backdrop-blur-md compact:-mx-4 compact:py-1.5 compact:px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8"
      >
        <div className="flex flex-col gap-2 @3xl/quote:flex-row @3xl/quote:items-center @3xl/quote:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Button asChild variant="ghost" size="icon-sm" className="-ml-2">
                <Link to="/quotes" aria-label="All quotes" title="All quotes">
                  <ArrowLeftIcon />
                </Link>
              </Button>
              <h1 className="text-foreground text-lg font-semibold tracking-[-0.02em]">
                <span className="inline-flex items-baseline gap-1.5">
                  Quote <Code className="text-lg">{saved.reference}</Code>
                </span>
              </h1>
              <RecordNav list="pageQuotes" current={String(quoteNo)} />
              {viewer && <RecentQuotes quote={saved} userId={viewer.id} iconOnly />}
              <QuoteStatusMenu
                quote={saved}
                full={saved}
                disabled={busy !== null || undoing}
                onPick={onStatus}
              />
              {approvalBesideStatus(saved) && <ApprovalBadge quote={saved} />}
              {expired && (
                <span className="text-warning-ink text-xs font-medium">
                  Expired {formatDate(saved.validUntil)}
                </span>
              )}
              {(saved.status === "draft" || saved.status === "sent") &&
                saved.replacedBy === null &&
                access.canCall("rateQuote") && <WinRatingSelect quote={saved} onRated={accept} />}
            </div>
            <p className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs leading-4">
              {/* On this line, so the header keeps its height when the first change is typed. */}
              {unsaved && (
                <span
                  className="bg-warning-soft text-warning-ink shrink-0 rounded-full px-2 font-medium"
                  role="status"
                >
                  Unsaved changes
                </span>
              )}
              <span className="truncate">
                {engine.title}
                {run.description.title && run.description.title !== engine.title
                  ? ` · ${run.description.title}`
                  : ""}
                {saved.customerName && (
                  <>
                    {" · "}
                    <QuoteCustomer quote={saved} />
                  </>
                )}
                {saved.quoteRequestNo !== null && access.canCall("getQuoteRequest") && (
                  <>
                    {" · "}
                    <Link
                      to="/quote-requests/$requestNo"
                      params={{ requestNo: String(saved.quoteRequestNo) }}
                      className="underline-offset-4 hover:underline"
                    >
                      Quote request {saved.quoteRequestNo}
                    </Link>
                  </>
                )}
              </span>
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <EditorActions
              quote={saved}
              dirty={unsaved}
              sending={sending}
              readOnly={notesReadOnly}
              busy={busy}
              gateTitle={gateTitle}
              onSave={onSaveClick}
              onDiscard={discard}
              onSend={() => openDialog("send")}
              onRequote={() => openDialog("requote")}
              onConvert={() => openDialog("convert")}
              onSubmit={maySubmitAnyway ? () => void openDialog("submit") : undefined}
              onPrint={print}
              onDuplicate={duplicate}
              onDuplicateForOther={() => void openDialog("copy")}
              onChangeType={() => openDialog("type")}
              ownRates={ownRates}
              onDelete={() => setDialog("delete")}
            />
          </div>
        </div>
        {seePrices && (
          <PriceStrip
            className="@4xl/quote:hidden"
            result={result}
            overrides={draft.priceOverrides}
            minMarginPct={minMarginPct}
            unit={engine.unit}
            showMargins={seeMargins}
            onOpen={() => {
              openTab(undefined);
              requestAnimationFrame(() =>
                document
                  .querySelector('[data-slot="price-panel"]')
                  ?.scrollIntoView({ block: "start" }),
              );
            }}
          />
        )}
      </header>

      <QuoteAiConversion quote={saved} onChanged={(q) => accept(q)} />

      <ApprovalBar
        quote={saved}
        onChanged={(q) => accept(q)}
        beforeSubmit={ensureSaved}
        beforeApprove={ensureSaved}
        viewerMayWithdraw={viewerMayWithdraw}
        viewerIsApprover={viewerIsApprover}
      />

      {copiedAfresh !== undefined && <Banner tone="info">{copiedAfresh.note}.</Banner>}
      {seePrices && saved.status === "draft" && paidTooling.length > 0 && (
        <Banner tone="info">
          <span className="flex-1">
            Tooling already paid on order <OrderLink orderNo={draft.inputs.toolingPaidOn ?? 0} />:{" "}
            {paidTooling.map((c) => c.label.toLowerCase()).join(", ")}. It isn't billed again. If
            this job needs a new one, set its status back to New beside its cost.
          </span>
        </Banner>
      )}
      {seePrices && saved.specNo === null && saved.status !== "lost" && billedAgain && (
        <Banner tone="warning">
          <span className="flex-1">
            Order <OrderLink orderNo={billedAgain.orderNo} />{" "}
            {billedAgain.cancelled ? "was cancelled" : "no longer charges for it"}, so the tooling
            is billed here
            {saved.status === "draft"
              ? "."
              : ". The copy the customer was sent says it is already paid: tell them."}
          </span>
        </Banner>
      )}
      {conflict && merged && (
        <Banner tone="warning">
          <span className="flex-1">
            Someone else saved this quote while you were editing: they changed the{" "}
            {changedNames(merged.theirs)}. What you typed is still here.
            {merged.clashes.length > 0 &&
              ` You both changed the ${changedNames(merged.clashes)}: yours is kept.`}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSaved(conflict);
              setDraft(merged.values);
              setConflict(null);
            }}
          >
            Add their changes to mine
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSaved(conflict);
              setDraft(draftOf(conflict, setupCtx));
              dropUnread();
              setConflict(null);
            }}
          >
            Drop mine and load theirs
          </Button>
        </Banner>
      )}
      {conflict && !merged && (
        <Banner tone="warning">
          <span className="flex-1">
            Someone else moved this quote to another type while you were editing, so your changes
            can't be saved on it. Note what you typed, then load it.
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSaved(conflict);
              setDraft(draftOf(conflict, setupCtx));
              dropUnread();
              setConflict(null);
            }}
          >
            Load it
          </Button>
        </Banner>
      )}
      {seePrices && moved.length > 0 && (
        <Banner tone="info">
          <span className="flex-1">
            {repricing
              ? "Costs have changed since this quote was saved, and saving prices it at today's: "
              : "These are the prices as saved. At today's costs "}
            {moved
              .slice(0, 3)
              .map(
                (m) =>
                  `${formatInteger(m.quantity)} ${repricing ? "goes from" : "would be"} ${
                    repricing
                      ? `${unitPriceText(m.saved)} to ${unitPriceText(m.now)}`
                      : `${unitPriceText(m.now)}, not ${unitPriceText(m.saved)}`
                  }`,
              )
              .join("; ")}
            {moved.length > 3 && `; and ${moved.length - 3} more`}
            {repricing ? ", before what you changed." : "."}
          </span>
          {!readOnly && !unsaved && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => void priceToday()}
            >
              Price at today's costs
            </Button>
          )}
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
      {inHand && (
        <Banner tone="info">
          <span className="flex-1">
            Quote{" "}
            <Link
              to="/quotes/$quoteNo"
              params={{ quoteNo: String(inHand.quoteNo) }}
              className="font-medium underline"
            >
              {inHand.reference}
            </Link>{" "}
            is being made from this one.
            {saved.status === "sent" &&
              " Until it is sent, the customer has this version: it can still be won, lost or converted."}
            {saved.status === "won" &&
              saved.specNo === null &&
              " This version was won: it can still be converted."}
          </span>
        </Banner>
      )}
      {saved.set !== null && saved.set.parts.length > 1 && (
        <Banner tone="info">
          <span className="flex-1">
            Part {partLetter(saved.set.parts.find((p) => p.quoteNo === quoteNo)?.seq ?? 1)} of a
            multi-part quote{saved.set.name && ` (${saved.set.name})`}, sent and printed with{" "}
            {saved.set.parts
              .filter((p) => p.quoteNo !== quoteNo)
              .map((p, i) => (
                <span key={p.quoteNo}>
                  {i > 0 && ", "}
                  <Link
                    to="/quotes/$quoteNo"
                    params={{ quoteNo: String(p.quoteNo) }}
                    className="font-medium underline"
                  >
                    {partLetter(p.seq)}: {p.reference}
                  </Link>
                </span>
              ))}
            .
          </span>
        </Banner>
      )}
      {saved.status !== "lost" &&
        saysChipboardButCorrugated(draft.header.title, saved.quoteType, draft.inputs) && (
          <Banner tone="warning">
            <span className="flex-1">{CHIPBOARD_DOUBT}</span>
          </Banner>
        )}
      <IncreaseBanner
        quote={saved}
        canRequote={access.canCall("requoteQuote") && !inHand}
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
      {awaitsConversion(saved) && (
        <Banner tone="success">
          <AwaitingConversion quote={saved} onChanged={(q) => accept(q)} />
        </Banner>
      )}
      {(saved.status === "won" || saved.status === "lost") &&
        !awaitsConversion(saved) &&
        saved.specNo === null &&
        !replacement && (
          <Banner tone="neutral">
            This quote is {saved.status}
            {saved.status === "lost" && (saved.lostReason || saved.lostNote)
              ? ` (${[saved.lostReason, saved.lostNote].filter(Boolean).join(": ")})`
              : ""}
            . Requote it to quote the customer again
            {saved.status === "lost" ? ", or undo it from its status above" : ""}.
          </Banner>
        )}
      {saved.approvalStatus === "approved" && !viewerIsApprover && changesPricing(changes) && (
        <Banner tone="warning">
          Saving these price or input changes sends the quote back for approval.
        </Banner>
      )}
      {saved.rebuild !== null && saved.specNo === null && !replacement && (
        <RebuildNotice
          quoteNo={saved.quoteNo}
          rebuild={saved.rebuild}
          applying={dialog === "convert"}
        />
      )}
      {(saved.specNo !== null || saved.salesOrderNo !== null) && (
        <Banner tone="success">
          <span>
            {saved.rebuild === null ? "Converted" : "Applied"}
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

      <RecordTabs
        kind="quote"
        recordKey={saved.quoteNo}
        tabs={[
          { value: "quote", label: "Quote", content: quoteTab, keep: unread.inTab("quote") },
          {
            value: "costing",
            label: "Board and costing",
            keep: unread.inTab("costing"),
            content: (
              <CostingTab
                key={fresh}
                quote={saved}
                run={run}
                ctx={ctx}
                overrides={draft.priceOverrides}
                unsent={draft.unsent}
                unit={engine.unit}
                showPrices={seePrices}
                showCosts={seeCosts}
                showMargins={seeMargins}
                showBoardPrices={boardPrices}
                readOnly={readOnly}
                stockSheets={StockSheets && <StockSheets {...form} />}
                rollNeeds={
                  saved.status === "won" &&
                  cutsFromRoll(saved.quoteType, draft.inputs) &&
                  access.canCall("rollNeeds") && (
                    <RollNeedsPanel source={{ quoteNo: saved.quoteNo }} />
                  )
                }
                onBoardChange={(key, board) => {
                  const mine = quoteBoards(saved.quoteType, draft.inputs);
                  const next = mine.find((b) => b.key === key)?.withBoard(board);
                  if (next) setInputs(next);
                }}
              />
            ),
          },
          {
            value: "parts",
            label: "Parts",
            count: saved.set?.parts.length ?? 0,
            content: <QuoteSetPanel quote={saved} picked={draft.header.customerCode !== null} />,
          },
          ...(access.canCall("listSpecSamples")
            ? [
                {
                  value: "samples",
                  label: "Samples",
                  afterDocuments: true,
                  content: <QuoteSamples quote={saved} />,
                },
              ]
            : []),
          {
            value: "requirements",
            label: "Customer requirements",
            count: requirements,
            afterDocuments: true,
            content: (
              <Panel
                title="Customer requirements"
                description="What the customer needs, for whoever approves and makes it"
                className="w-full max-w-3xl"
              >
                {notes}
              </Panel>
            ),
          },
        ]}
        documents={
          <OriginalQuoteFiles
            kind="quote"
            recordKey={String(saved.quoteNo)}
            conversion={saved.aiConversion}
          />
        }
        history={history}
      />

      <WonQuoteDialog
        quote={saved}
        open={dialog === "won"}
        onOpenChange={(o) => setDialog(o ? "won" : null)}
        onDone={(q) => {
          accept(q);
          setDialog(null);
        }}
      />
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
        onChanged={accept}
        onRequoted={(q) => void onRequoted(q)}
      />
      <SubmitDialog
        quote={saved}
        open={dialog === "submit"}
        onOpenChange={(o) => setDialog(o ? "submit" : null)}
        onChanged={accept}
        beforeSubmit={ensureSaved}
      />
      <RequoteDialog
        quote={saved}
        open={dialog === "requote"}
        withIncrease={requoteWithIncrease}
        rates={ownRates}
        onOpenChange={(o) => setDialog(o ? "requote" : null)}
        onDone={(q) => void onRequoted(q)}
      />
      <TakeBackDialog
        quote={saved}
        open={dialog === "takeBack"}
        onOpenChange={(o) => setDialog(o ? "takeBack" : null)}
        onChanged={(q) => accept(q)}
      />
      <ConvertQuoteDialog
        quote={saved}
        open={dialog === "convert"}
        onOpenChange={(o) => setDialog(o ? "convert" : null)}
        onConverted={onConverted}
        onChanged={accept}
        onRequoted={(q) => void onRequoted(q)}
      />
      <ChangeQuoteTypeDialog
        quotes={[saved]}
        open={dialog === "type"}
        onOpenChange={(o) => setDialog(o ? "type" : null)}
        onDone={(q) => q && accept(q)}
      />
      <DuplicateForOtherDialog
        open={dialog === "copy"}
        onOpenChange={(o) => setDialog(o ? "copy" : null)}
        quote={saved}
        onPick={async (code) => {
          await duplicate(false, undefined, code);
          setDialog(null);
        }}
      />
      <Dialog open={dialog === "delete"} onOpenChange={(o) => setDialog(o ? "delete" : null)}>
        <DialogContent>
          <DialogHead title={<>Delete quote {saved.reference}?</>}>
            The draft and its notes are removed for good. This cannot be undone.
          </DialogHead>
          <DialogButtons
            className="gap-2"
            quiet
            onCancel={() => setDialog(null)}
            cancel="Keep it"
            save={busy === "delete" ? "Deleting…" : "Delete quote"}
            destructive
            disabled={busy === "delete"}
            onSave={remove}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Actions                                                                                    */
/* ------------------------------------------------------------------------------------------ */

/**
 * Save (and Discard while there are changes), the steps the quote can take next, print, and
 * the rarer actions in a menu; each only when the user may call its RPC, and printing the
 * customer's copy needs `prices.view`. Converting the quote to a spec (and order) is what
 * finishes it. Won, lost and the rest are picked from the quote's status (`QuoteStatusMenu`). A
 * sent quote is never edited back: Requote makes the next version.
 */
function EditorActions({
  quote,
  dirty,
  sending,
  readOnly,
  busy,
  gateTitle,
  onSave,
  onDiscard,
  onSend,
  onRequote,
  onConvert,
  onSubmit,
  onPrint,
  onDuplicate,
  onDuplicateForOther,
  onChangeType,
  ownRates,
  onDelete,
}: {
  readonly quote: Quote;
  readonly dirty: boolean;
  /** How many quantities are ticked to send. */
  readonly sending: number;
  readonly readOnly: boolean;
  readonly busy: string | null;
  /** Why sending, printing and converting are blocked (AI conversion, approval), if they are. */
  readonly gateTitle: string | undefined;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly onSend: () => void;
  readonly onRequote: () => void;
  readonly onConvert: () => void;
  /** Submits for approval a quote that needs none; undefined when that is not offered. */
  readonly onSubmit: (() => void) | undefined;
  readonly onPrint: () => void;
  /**
   * Copies the quote: at Setup's exchange rates, or keeping its own; and as another answer to
   * the quote request named.
   */
  readonly onDuplicate: (keepRates: boolean, requestNo?: number) => void;
  /** Asks which other customer a copy is for. */
  readonly onDuplicateForOther: () => void;
  /** Moves a Custom quote to the type it really is. */
  readonly onChangeType: () => void;
  /** The saved quote's exchange rates when they are not Setup's; null when they are. */
  readonly ownRates: QuoteRates | null;
  readonly onDelete: () => void;
}) {
  const access = useAccess();
  const s = quote.status;
  const gated = gateTitle !== undefined;
  const locked = waitsForApprover(quote);
  const canSend = access.canCall("sendQuote");
  const canRequote = access.canCall("requoteQuote");
  const canConvert = mayConvert(access, quote);
  // Its item may keep its own prices, so applying it waits for no approval.
  const rebuild = quote.rebuild !== null;
  const canDelete =
    access.canCall("deleteQuote") &&
    s === "draft" &&
    quote.sentAt === null &&
    quote.specNo === null;
  const canDuplicate = access.canCall("duplicateQuote");
  const canAsk = access.canCall("createSupplierRequest");
  // Only a Custom quote can be another type's work written the long way.
  const canChangeType =
    access.canCall("changeQuoteType") && s === "draft" && quote.quoteType === "custom";
  const canPrint = access.can("prices.view");
  const working = busy !== null;
  return (
    <>
      {!readOnly && (
        <Button
          size="sm"
          data-save={dirty ? "" : undefined}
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
          disabled={working || gated || locked || sending === 0}
          title={gateTitle ?? (sending === 0 ? "Tick a quantity to send" : undefined)}
          onClick={onSend}
        >
          Send {sending} {sending === 1 ? "price" : "prices"}
        </ActionButton>
      )}
      {canConvert && (
        <ActionButton
          icon={<FileOutputIcon />}
          // The next step for a quote with nothing left to save or approve.
          primary={!dirty && (rebuild || (!gated && !locked))}
          disabled={working || (!rebuild && (gated || locked))}
          title={rebuild ? undefined : gateTitle}
          onClick={onConvert}
        >
          {quote.rebuild ? `Apply to item ${quote.rebuild.specNo}` : convertLabel(access)}
        </ActionButton>
      )}
      {canRequote && s !== "draft" && quote.replacedBy === null && !requoteInHand(quote) && (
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
      {(canDuplicate ||
        canChangeType ||
        canAsk ||
        onSubmit ||
        (canSend && s === "sent") ||
        canDelete) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label="More actions" disabled={working}>
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canDuplicate && (
              <DropdownMenuItem onSelect={() => onDuplicate(false)}>
                <CopyIcon />
                Duplicate
              </DropdownMenuItem>
            )}
            {canDuplicate && quote.customerCode !== null && (
              <DropdownMenuItem onSelect={onDuplicateForOther}>
                <CopyIcon />
                Duplicate for another customer
              </DropdownMenuItem>
            )}
            {canDuplicate && quote.quoteRequestNo !== null && (
              <DropdownMenuItem
                onSelect={() => onDuplicate(false, quote.quoteRequestNo ?? undefined)}
              >
                <CopyIcon />
                Duplicate for quote request {quote.quoteRequestNo}
              </DropdownMenuItem>
            )}
            {canDuplicate && ownRates !== null && (
              <DropdownMenuItem onSelect={() => onDuplicate(true)}>
                <CopyIcon />
                Duplicate at this quote's exchange rates
              </DropdownMenuItem>
            )}
            {canChangeType && (
              <DropdownMenuItem disabled={locked} onSelect={onChangeType}>
                <ShapesIcon />
                Change quote type
              </DropdownMenuItem>
            )}
            {canSend && s === "sent" && (
              <DropdownMenuItem onSelect={onSend}>
                <SendIcon />
                Log another send
              </DropdownMenuItem>
            )}
            {onSubmit && (
              <DropdownMenuItem onSelect={onSubmit}>
                <ClipboardCheckIcon />
                Submit for approval
              </DropdownMenuItem>
            )}
            {canAsk && (
              <DropdownMenuItem asChild>
                <Link
                  to="/purchasing/supplier-requests"
                  search={{ quote: quote.quoteNo, ask: true }}
                >
                  <TruckIcon />
                  Ask a supplier for prices
                </Link>
              </DropdownMenuItem>
            )}
            {canDelete && (
              <>
                {(canDuplicate || canChangeType || canAsk || onSubmit) && <DropdownMenuSeparator />}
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
  primary = false,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly disabled?: boolean | undefined;
  readonly title?: string | undefined;
  readonly primary?: boolean;
  readonly onClick: () => void;
}) {
  return (
    // A wrapper keeps the tooltip title on a disabled button.
    <span title={title} className="inline-flex">
      <Button
        size="sm"
        variant={primary ? "default" : "outline"}
        disabled={disabled}
        onClick={onClick}
      >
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
        "flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm compact:rounded-lg compact:px-3 compact:py-1.5 compact:text-[13px]",
        bannerTone[tone],
      )}
    >
      {tone === "success" && <CheckIcon className="size-4 shrink-0" />}
      {children}
    </div>
  );
}
