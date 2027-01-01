import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PriceBook, ScheduledPriceBook } from "@rl-one/domain";
import {
  BOARD_STALE_DAYS,
  boardAgeDays,
  unknownFlutes,
  unknownFlutesText,
} from "@rl-one/domain/quoting";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ClipboardPasteIcon, CopyIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge } from "@/components/app/page";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { formatDate } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { flutesAtom } from "@/rpc/estimating";
import { priceBookImpactAtom, priceBookKeys, upsertPriceBookAtom } from "@/rpc/price-books";
import { suppliersAtom } from "@/rpc/suppliers";
import { AddersTable } from "./adders-table";
import { AddGradeDialog, SaveDialog } from "./dialogs";
import {
  ageText,
  type DraftBody,
  type DraftBook,
  type DraftGrade,
  gridText,
  toDraft,
  toUpsert,
  waitingDraft,
} from "./draft";
import { GradeLimits } from "./grade-limits";
import { HistoryPanel } from "./history";
import { MarginImpact } from "./margin-impact";
import { PasteDialog } from "./paste-dialog";
import { PriceGrid } from "./price-grid";
import { RulesEditor } from "./rules";
import { useUnreadCells } from "./unread-cells";
import { WaitingPrices } from "./waiting-prices";

export type EditorTab = "grid" | "limits" | "adders" | "rules" | "history" | "margins";

/** A friendly sentence for a failed save. */
export const saveFailure = (cause: Cause.Cause<unknown>) => {
  const e = Option.getOrUndefined(Cause.findErrorOption(cause)) as
    | { readonly _tag: string; readonly message?: string; readonly value?: string }
    | undefined;
  if (e?._tag === "InvalidState") {
    return `${e.message ?? "Someone else saved this price book"}. Your prices are still here: note them, press Discard to see the book as it is now, and type them again.`;
  }
  if (e?._tag === "ValidationFailed") return e.message ?? "The book is not valid.";
  if (e?._tag === "UnknownReference") return `Supplier ${e.value ?? ""} isn't set up.`;
  return "The price book could not be saved. Try again.";
};

function Labelled({
  label,
  children,
}: {
  readonly label: string;
  readonly children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-muted-foreground text-xs font-medium">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

const selectClass =
  "border-input bg-background focus-visible:ring-ring/50 h-9 w-full rounded-md border px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]";

/**
 * One book: header, base grid, adders, rules and history. Edits go to a draft; Save writes
 * the whole book with a reason (the previous version is kept in the history).
 */
export function BookEditor({
  book,
  books,
  today,
  fx,
  tab,
  onTab,
  readOnly = false,
  markedGrade,
}: {
  readonly book: PriceBook;
  readonly books: ReadonlyArray<PriceBook>;
  readonly today: string;
  readonly fx: number;
  readonly tab: EditorTab;
  readonly onTab: (tab: EditorTab) => void;
  /**
   * For staff who can't change price books: every field disabled and the buttons that
   * change the book (add, remove, paste, restore, activate) hidden.
   */
  readonly readOnly?: boolean;
  /** A grade's id: its row is marked and scrolled to. */
  readonly markedGrade?: string;
}) {
  const [draft, setDraft] = useState<DraftBook>(() => toDraft(book));
  // The saved book the draft was started from. An untouched draft follows a newer one (a restore,
  // another screen); a touched one stays with the book it was typed over, which its save names,
  // so the server can refuse to write it over a colleague's.
  const [base, setBase] = useState(book);
  // Prices waiting for their day, opened in place of today's.
  const [waiting, setWaiting] = useState<ScheduledPriceBook | null>(null);
  const baseJson = useMemo(
    () => JSON.stringify(waiting === null ? toDraft(base) : waitingDraft(base, waiting)),
    [base, waiting],
  );
  const follow = useCallback((to: PriceBook) => {
    setBase(to);
    setWaiting(null);
    setDraft(toDraft(to));
  }, []);
  const openWaiting = (prices: ScheduledPriceBook) => {
    setBase(book);
    setWaiting(prices);
    setDraft(waitingDraft(book, prices));
  };
  // One object while the rate stands, so the grid's rows don't draw again on every keystroke.
  const twin = useMemo(
    () => cadTwin({ currencyCode: draft.currency, exchangeRate: fx }),
    [draft.currency, fx],
  );
  const dirty = useMemo(() => JSON.stringify(draft) !== baseJson, [draft, baseJson]);
  const unread = useUnreadCells();
  const unsaved = dirty || unread.any;
  useReportEditing(unsaved && !readOnly);
  const newer = waiting === null && book.updatedAt.getTime() > base.updatedAt.getTime();
  useEffect(() => {
    if (newer && !unsaved) follow(book);
  }, [newer, unsaved, book, follow]);
  const [fresh, setFresh] = useState(0);
  /** Back to the book as saved; a cell holding text the draft never had is drawn again. */
  const discard = (to: () => void) => {
    to();
    if (unread.any) setFresh((n) => n + 1);
  };
  const [dialog, setDialog] = useState<null | "save" | "paste" | "grade" | "active">(null);
  const [saving, setSaving] = useState(false);
  const upsert = useAtomSet(upsertPriceBookAtom, { mode: "promiseExit" });
  const suppliers = useAtomValue(suppliersAtom);
  const access = useAccess();
  const canSeeMargins = access.canCall("priceBookImpact") && access.can("prices.view");

  const edit = useCallback(
    (fn: (body: DraftBody) => void) =>
      setDraft((d) => {
        const body = JSON.parse(JSON.stringify(d.body)) as DraftBody;
        fn(body);
        return { ...d, body };
      }),
    [],
  );
  // Structural update for the base grid so typing in one price cell only re-renders that row.
  const editGrade = useCallback(
    (index: number, fn: (grade: DraftGrade) => DraftGrade) =>
      setDraft((d) => {
        const g = d.body.grades[index];
        if (!g) return d;
        const grades = [...d.body.grades];
        grades[index] = fn(g);
        return { ...d, body: { ...d.body, grades } };
      }),
    [],
  );
  const removeGrade = useCallback(
    (index: number) =>
      setDraft((d) => ({
        ...d,
        body: { ...d.body, grades: d.body.grades.filter((_, j) => j !== index) },
      })),
    [],
  );
  const setHead = (patch: Partial<DraftBook>) => setDraft((d) => ({ ...d, ...patch }));

  /** These prices wait for their date; the ones quotes use now stay until then. */
  const waits = (next: DraftBook) =>
    next.effectiveDate > today &&
    base.startsOn == null &&
    (waiting !== null || next.effectiveDate !== base.effectiveDate);

  const save = async (next: DraftBook, reason: string, done: string) => {
    if (!next.name.trim()) {
      toast.error("Give the supplier a name.");
      return;
    }
    setSaving(true);
    const exit = await upsert({
      payload: toUpsert(next, reason, (waiting ?? base).updatedAt, waiting?.id),
      reactivityKeys: priceBookKeys(next.code),
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        waits(next) ? `${next.name} prices wait for ${formatDate(next.effectiveDate)}` : done,
      );
      setDialog(null);
      follow(exit.value);
    } else toast.error(saveFailure(exit.cause));
  };

  const age = boardAgeDays(draft.effectiveDate, today);
  const stale = age != null && age > BOARD_STALE_DAYS;
  const gradeKeys = useMemo(
    () => [
      ...new Set(books.flatMap((b) => b.body.grades.flatMap((g) => [g.key, ...(g.also ?? [])]))),
    ],
    [books],
  );
  // Each flute a book names is a button on everyone's quotes: a slip is said before it is saved.
  const flutes = useAtomValue(flutesAtom);
  const strangeFlutes = useMemo(
    () =>
      AsyncResult.isSuccess(flutes)
        ? unknownFlutesText(unknownFlutes(draft.body, flutes.value, base.body))
        : null,
    [flutes, draft.body, base.body],
  );
  const supplierOptions = AsyncResult.isSuccess(suppliers) ? suppliers.value : [];

  return (
    <div className="flex flex-col gap-6">
      {waiting !== null && (
        <div
          role="status"
          className="border-border bg-muted flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 text-sm"
        >
          <span>
            You are looking at the prices that start on{" "}
            <strong>{formatDate(waiting.effectiveDate)}</strong>. Quotes use the current ones until
            then.
          </span>
          <span className="flex-1" />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => discard(() => follow(book))}
          >
            {unsaved ? "Discard and show current prices" : "Show current prices"}
          </Button>
        </div>
      )}
      {waiting === null && (
        <WaitingPrices
          code={book.code}
          readOnly={readOnly}
          onOpen={openWaiting}
          openDisabled={unsaved}
        />
      )}
      <LeaveGuard
        shouldBlock={() => unsaved && !readOnly}
        description={`The prices you changed in ${draft.name || book.name} are not saved. Leaving now throws them away.`}
      />
      {unsaved && !readOnly && (
        <div
          role="status"
          className="bg-foreground text-background sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl px-4 py-2.5 shadow-lg"
        >
          <strong className="text-sm">
            {newer
              ? `Someone else saved ${draft.name || book.name} while you were editing it. Note your prices, then Discard to see theirs.`
              : `Unsaved changes to ${draft.name || book.name}`}
          </strong>
          <span className="flex-1" />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-background hover:bg-background/10 hover:text-background"
            onClick={() => discard(() => (waiting === null ? follow(book) : openWaiting(waiting)))}
          >
            Discard
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => unread.stop() || setDialog("save")}
          >
            Save prices
          </Button>
        </div>
      )}

      {strangeFlutes !== null && (
        <div
          role="alert"
          className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2.5 text-sm font-medium"
        >
          {strangeFlutes}
        </div>
      )}

      <Panel>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-muted-foreground text-xs">Prices effective</span>
          <span className="text-2xl font-semibold tracking-[-0.02em]">
            {draft.effectiveDate ? formatDate(draft.effectiveDate) : "No date"}
          </span>
          <StatusBadge tone={stale ? "critical" : "success"}>
            {ageText(draft.effectiveDate, today)}
          </StatusBadge>
          {base.startsOn != null ? (
            <StatusBadge tone="info">Starts {formatDate(base.startsOn)}</StatusBadge>
          ) : (
            !draft.active && <StatusBadge tone="neutral">Inactive</StatusBadge>
          )}
          <span className="text-muted-foreground text-xs">
            {draft.currency === "USD"
              ? `Priced in US dollars — converted at ${fx} (Quoting rates)`
              : "Priced in Canadian dollars"}
          </span>
        </div>
        {draft.body.effectiveNote && (
          <p className="text-muted-foreground mt-1 text-xs">{draft.body.effectiveNote}</p>
        )}
        {stale && (
          <p className="border-critical bg-critical-soft mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm font-medium">
            <TriangleAlertIcon className="text-critical mt-0.5 size-4 shrink-0" aria-hidden />
            These prices are {age} days old. Ask {draft.name} for a current list, then use “Paste
            new prices”.
          </p>
        )}
        <details className="mt-4" open>
          <summary className="min-h-8 cursor-pointer text-sm font-semibold">
            Supplier details and notes
          </summary>
          <fieldset disabled={readOnly} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Labelled label="Supplier name">
              {(id) => (
                <Input
                  id={id}
                  value={draft.name}
                  onChange={(e) => setHead({ name: e.target.value })}
                />
              )}
            </Labelled>
            <Labelled label="Currency">
              {(id) => (
                <select
                  id={id}
                  className={selectClass}
                  value={draft.currency}
                  onChange={(e) => {
                    const currency = e.target.value as "CAD" | "USD";
                    if (currency !== draft.currency)
                      toast(`Currency changed — prices are now read as ${currency}.`);
                    setHead({ currency });
                  }}
                >
                  <option value="CAD">CAD</option>
                  <option value="USD">USD</option>
                </select>
              )}
            </Labelled>
            <Labelled label="Effective date">
              {(id) => (
                <Input
                  id={id}
                  type="date"
                  value={draft.effectiveDate}
                  onChange={(e) => setHead({ effectiveDate: e.target.value })}
                />
              )}
            </Labelled>
            <Labelled label="Linked supplier (for POs)">
              {(id) => (
                <select
                  id={id}
                  className={selectClass}
                  value={draft.supplierCode ?? ""}
                  onChange={(e) => setHead({ supplierCode: e.target.value || null })}
                >
                  <option value="">— not linked —</option>
                  {supplierOptions.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                  {draft.supplierCode &&
                    !supplierOptions.some((s) => s.code === draft.supplierCode) && (
                      <option value={draft.supplierCode}>{draft.supplierCode}</option>
                    )}
                </select>
              )}
            </Labelled>
            <div className="sm:col-span-2 lg:col-span-4">
              <Labelled label="Notes from the price list">
                {(id) => (
                  <Textarea
                    id={id}
                    rows={4}
                    value={draft.body.notes ?? ""}
                    onChange={(e) =>
                      edit((b) => {
                        if (e.target.value === "") delete b.notes;
                        else b.notes = e.target.value;
                      })
                    }
                  />
                )}
              </Labelled>
            </div>
          </fieldset>
          <p className="text-muted-foreground mt-2 text-xs">
            Code <span className="font-mono">{draft.code}</span> · Source:{" "}
            {draft.body.source || "entered by hand"}
          </p>
        </details>
        <div className="mt-4 flex flex-wrap gap-2">
          {!readOnly && (
            <>
              <Button type="button" onClick={() => setDialog("paste")}>
                <ClipboardPasteIcon />
                Paste new prices
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => unread.stop() || setDialog("grade")}
              >
                <PlusIcon />
                Add grade
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              navigator.clipboard
                .writeText(gridText(draft.body))
                .then(() => toast.success("Grid copied — paste it into Excel"))
                .catch(() => toast.error("Couldn't copy the grid"))
            }
          >
            <CopyIcon />
            Copy grid
          </Button>
          <span className="flex-1" />
          {!readOnly && waiting === null && (
            <Button
              type="button"
              variant="ghost"
              disabled={unsaved}
              title={unsaved ? "Save or discard your changes first" : undefined}
              onClick={() => setDialog("active")}
            >
              {draft.active ? "Deactivate" : "Activate"}
            </Button>
          )}
        </div>
      </Panel>

      <Tabs
        key={fresh}
        ref={unread.ref}
        value={tab}
        // Another tab would lose what is typed in a cell and can't be read: it goes there instead.
        onValueChange={(v) => unread.stop() || onTab(v as EditorTab)}
      >
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger value="grid">Base prices</TabsTrigger>
          <TabsTrigger value="limits">Sheet limits</TabsTrigger>
          <TabsTrigger value="adders">Adders ({draft.body.adders.length})</TabsTrigger>
          <TabsTrigger value="rules">Tiers & rules</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
          {canSeeMargins && <TabsTrigger value="margins">Margins</TabsTrigger>}
        </TabsList>
        <TabsContent value="grid">
          <Panel
            title="Base prices"
            description={`${draft.currency} per MSF · blank = price on request`}
          >
            <ReadOnlyArea readOnly={readOnly}>
              <PriceGrid
                body={draft.body}
                currency={draft.currency}
                twin={twin}
                onEditGrade={editGrade}
                onRemoveGrade={removeGrade}
                markedGrade={markedGrade}
              />
            </ReadOnlyArea>
          </Panel>
        </TabsContent>
        <TabsContent value="limits">
          <Panel
            title="Sheet limits"
            description="Per grade, what the supplier can run · blank = no limit · quotes warn when a sheet is under a minimum"
          >
            <ReadOnlyArea readOnly={readOnly}>
              <GradeLimits body={draft.body} onEditGrade={editGrade} />
            </ReadOnlyArea>
          </Panel>
        </TabsContent>
        <TabsContent value="adders">
          <Panel
            title="Adders and upgrades"
            description={`${draft.currency} per MSF unless marked`}
          >
            <ReadOnlyArea readOnly={readOnly}>
              <AddersTable body={draft.body} currency={draft.currency} twin={twin} edit={edit} />
            </ReadOnlyArea>
          </Panel>
        </TabsContent>
        <TabsContent value="rules">
          <Panel title="Tiers, surcharges and set-up">
            <ReadOnlyArea readOnly={readOnly}>
              <RulesEditor body={draft.body} currency={draft.currency} twin={twin} edit={edit} />
            </ReadOnlyArea>
          </Panel>
        </TabsContent>
        <TabsContent value="history">
          <Panel title="History" description="Every save keeps the version it replaced.">
            <HistoryPanel book={book} onRestored={follow} readOnly={readOnly} />
          </Panel>
        </TabsContent>
        {canSeeMargins && (
          <TabsContent value="margins">
            <MarginImpact
              query={(target) =>
                priceBookImpactAtom({
                  code: book.code,
                  ...(waiting === null ? {} : { scheduledId: waiting.id }),
                  ...target,
                })
              }
              description={
                waiting === null
                  ? "Items and open quotes whose margin fell when this book's prices last changed, at the prices they sell at now."
                  : `Items and open quotes whose margin falls when these prices start on ${formatDate(waiting.effectiveDate)}, at the prices they sell at now.`
              }
            />
          </TabsContent>
        )}
      </Tabs>

      <SaveDialog
        open={dialog === "save"}
        onOpenChange={(o) => setDialog(o ? "save" : null)}
        title={`Save ${draft.name}`}
        description={
          waits(draft)
            ? `These prices wait until ${formatDate(draft.effectiveDate)}. Quotes use the current prices until then, and the new ones from that day.`
            : "Quotes priced from now on use the new prices. The current version is kept in the history."
        }
        defaultReason="Price update"
        confirm="Save prices"
        saving={saving}
        onSave={(reason) => save(draft, reason, `Saved ${draft.name} prices`)}
      />
      <SaveDialog
        open={dialog === "active"}
        onOpenChange={(o) => setDialog(o ? "active" : null)}
        title={draft.active ? `Deactivate ${draft.name}?` : `Activate ${draft.name}?`}
        description={
          draft.active
            ? "Auto (cheapest) stops using this book and it leaves the picker's supplier list. Quotes already saved keep the price they have. Price at today's costs on one that named it takes its board from the cheapest other list, and shows the old price beside the new one first."
            : "The book is offered in the board picker again and Auto (cheapest) can use it."
        }
        defaultReason={draft.active ? "Deactivated" : "Activated"}
        confirm={draft.active ? "Deactivate" : "Activate"}
        saving={saving}
        onSave={(reason) =>
          save(
            { ...draft, active: !draft.active },
            reason,
            `${draft.name} ${draft.active ? "deactivated" : "activated"}`,
          )
        }
      />
      <PasteDialog
        open={dialog === "paste"}
        onOpenChange={(o) => setDialog(o ? "paste" : null)}
        book={draft}
        today={today}
        saving={saving}
        onApply={(next, summary) => save(next, summary, `${summary} · ${next.name} saved`)}
      />
      <AddGradeDialog
        open={dialog === "grade"}
        onOpenChange={(o) => setDialog(o ? "grade" : null)}
        book={draft}
        gradeKeys={gradeKeys}
        onAdd={(fn) => {
          edit(fn);
          toast("Grade added — enter its prices, then save");
          onTab("grid");
        }}
      />
    </div>
  );
}

/** Read-only: every field inside disabled, and its add and remove buttons hidden. */
function ReadOnlyArea({
  readOnly,
  children,
}: {
  readonly readOnly: boolean;
  readonly children: ReactNode;
}) {
  if (!readOnly) return <>{children}</>;
  return (
    <fieldset disabled className="min-w-0 [&_button]:hidden">
      {children}
    </fieldset>
  );
}
