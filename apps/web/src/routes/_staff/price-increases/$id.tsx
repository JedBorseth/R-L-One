import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, PriceIncrease } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CircleAlertIcon,
  FileTextIcon,
  PencilIcon,
  PlayIcon,
  SaveIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { HistoryButton } from "@/components/history/history-sheet";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import type { IncreaseAction } from "@/components/quotes/increases/apply-dialog";
import { CustomerIncreaseEditor } from "@/components/quotes/increases/customer-increase-editor";
import { ImpactPanel } from "@/components/quotes/increases/impact-panel";
import { IncreaseLinesPanel } from "@/components/quotes/increases/increase-lines";
import {
  applyVerb,
  type CustomerIncreaseDraft,
  IncreaseStatusBadge,
  kindLabel,
  labelIn,
  needsReason,
  roundingOptions,
} from "@/components/quotes/increases/increase-meta";
import { pctText } from "@/components/quotes/increases/letter-wording";
import { WaitingLinesPanel } from "@/components/quotes/increases/waiting-lines";
import { MarginImpact } from "@/components/quotes/price-books/margin-impact";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { describeCause } from "@/lib/errors";
import { dateTime, formatDate } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { toastRefusal } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
import { queryIf } from "@/rpc/allowed";
import { priceBookImpactAtom } from "@/rpc/price-books";
import {
  priceBooksForIncreasesAtom,
  priceIncreasesAtom,
  priceIncreasesKey,
  savePriceIncreaseMutation,
  seenDraft,
} from "@/rpc/price-increases";

const IncreaseActionDialog = openedLater(() =>
  import("@/components/quotes/increases/apply-dialog").then((m) => m.IncreaseActionDialog),
);
const SupplierIncreaseDialog = openedLater(() =>
  import("@/components/quotes/increases/increase-dialogs").then((m) => m.SupplierIncreaseDialog),
);

export const Route = createFileRoute("/_staff/price-increases/$id")({
  component: PriceIncreasePage,
});

function PriceIncreasePage() {
  const { id } = Route.useParams();
  return (
    <Page>
      <ClientOnly fallback={<LoadingState />}>
        <PriceIncreaseContent id={recordNo(id)} />
      </ClientOnly>
    </Page>
  );
}

function LoadingState() {
  return (
    <>
      <Skeleton className="h-12 w-80 rounded-lg" />
      <Skeleton className="h-[200px] rounded-xl" />
      <Skeleton className="h-[320px] rounded-xl" />
    </>
  );
}

function PriceIncreaseContent({ id }: { readonly id: number }) {
  const result = useAtomValue(priceIncreasesAtom);
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingState />)
    .onFailure((cause) => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the price increase"
          description={describeCause(cause)}
        />
      </Panel>
    ))
    .onSuccess((rows) => {
      const increase = rows.find((r) => r.id === id);
      if (!increase) {
        return (
          <Panel>
            <EmptyMessage
              icon={CircleAlertIcon}
              title="Price increase not found"
              description="It may have been deleted."
              action={
                <Button asChild size="sm" variant="outline">
                  <Link to="/price-increases">All price increases</Link>
                </Button>
              }
            />
          </Panel>
        );
      }
      // Keyed on the saved record, so the editor starts again from it after every save.
      return increase.kind === "supplier" ? (
        <SupplierIncrease key={JSON.stringify(increase)} increase={increase} />
      ) : (
        <CustomerIncrease key={JSON.stringify(increase)} increase={increase} />
      );
    })
    .render();
}

function AppliedNote({ increase }: { readonly increase: PriceIncrease }) {
  const { status, appliedAt, appliedBy, kind, recordOnly, inEffect, bookPending } = increase;
  if (status !== "applied" || !appliedAt) return null;
  const customer = kind === "customer";
  const starts = formatDate(increase.effectiveDate);
  return (
    <span>
      {recordOnly ? "Recorded" : customer ? "Approved" : "Applied"} {dateTime(appliedAt)}
      {appliedBy ? ` by ${appliedBy}` : ""}
      {customer &&
        (recordOnly
          ? ` · counts from ${starts} in the increases since a quote or a last order`
          : inEffect
            ? ` · in effect since ${starts}`
            : ` · takes effect ${starts}; what ships before then bills the old prices`)}
      {bookPending && ` · the book keeps its prices until ${starts}`}
    </span>
  );
}

function IncreaseFrame({
  increase,
  description,
  letters,
  editButtons,
  busy = false,
  apply,
  children,
}: {
  readonly increase: PriceIncrease;
  readonly description: ReactNode;
  readonly letters?: ReactNode;
  readonly editButtons: ReactNode;
  readonly busy?: boolean;
  readonly apply?: Pick<ComponentProps<typeof Button>, "disabled" | "title">;
  readonly children: ReactNode;
}) {
  const navigate = useNavigate();
  const [action, setAction] = useState<IncreaseAction | null>(null);
  const canChange = useAccess().canCall("savePriceIncrease");
  const draft = increase.status === "draft";
  return (
    <>
      <PageHeader
        eyebrow={
          <span className="flex items-center gap-2">
            {kindLabel(increase.kind)} increase <IncreaseStatusBadge increase={increase} />
          </span>
        }
        title={increase.name}
        description={description}
        actions={
          <>
            <HistoryButton kind="priceIncrease" recordKey={increase.id} title={increase.name} />
            {canChange && draft && (
              <Button variant="ghost" onClick={() => setAction("delete")} disabled={busy}>
                <Trash2Icon />
                Delete
              </Button>
            )}
            {letters}
            {canChange && draft && editButtons}
            {canChange &&
              (draft ? (
                <Button onClick={() => setAction("apply")} {...apply}>
                  <PlayIcon />
                  {applyVerb(increase)} increase
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setAction("undo")}>
                  <Undo2Icon />
                  Undo
                </Button>
              ))}
          </>
        }
      />
      {children}
      <IncreaseActionDialog
        increase={increase}
        action={action}
        onClose={() => setAction(null)}
        onDone={(done) => {
          if (done === "delete") navigate({ to: "/price-increases" });
        }}
      />
    </>
  );
}

function SupplierIncrease({ increase }: { readonly increase: PriceIncrease }) {
  const [editing, setEditing] = useState(false);
  const { can, canCall } = useAccess();
  // Price books are supplier prices: users without `costs.view` see just the book's code.
  const books = useAtomValue(queryIf(canCall("listPriceBooks"), () => priceBooksForIncreasesAtom));
  const { bookCode, recordOnly, gradeIds } = increase;
  const book = AsyncResult.isSuccess(books)
    ? books.value?.find((b) => b.code === bookCode)
    : undefined;
  const facts: ReadonlyArray<readonly [label: string, value: ReactNode]> = [
    [
      "Price book",
      <>
        {book ? `${book.name} ` : ""}
        <Code>{bookCode}</Code>
        {book ? ` (${book.currency})` : ""}
      </>,
    ],
    ["Increase", pctText(increase.defaultPct)],
    ["Effective", formatDate(increase.effectiveDate)],
    ["How", recordOnly ? "Already in the price list (record only)" : "Raises the book's prices"],
    ["Set-up charges", recordOnly ? "—" : increase.includeSetup ? "Raised too" : "Not changed"],
    [
      "Grades",
      recordOnly
        ? "—"
        : gradeIds.length === 0
          ? "Every grade"
          : gradeIds
              .map((id) => book?.body.grades.find((g) => g.id === id)?.label ?? id)
              .join(", "),
    ],
    ["Rounding", recordOnly ? "—" : labelIn(roundingOptions, increase.rounding)],
    ["Note", increase.notes || "—"],
  ];
  return (
    <IncreaseFrame
      increase={increase}
      description={<AppliedNote increase={increase} />}
      editButtons={
        <Button variant="outline" onClick={() => setEditing(true)}>
          <PencilIcon />
          Edit
        </Button>
      }
    >
      <Panel title="Supplier increase">
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
              <dd className="mt-0.5">{value}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <ImpactPanel increase={increase} />
      {canCall("priceBookImpact") && can("prices.view") && bookCode !== null && !recordOnly && (
        <MarginImpact
          query={(target) =>
            priceBookImpactAtom({ code: bookCode, increaseId: increase.id, ...target })
          }
          description={
            increase.status === "draft" || increase.bookPending
              ? "Items and open quotes whose margin falls when this increase is in the book, at the prices they sell at now."
              : "Items and open quotes whose margin fell with this increase, at the prices they sell at now."
          }
        />
      )}
      <SupplierIncreaseDialog open={editing} onOpenChange={setEditing} increase={increase} />
    </IncreaseFrame>
  );
}

function LettersButton({
  increase,
  unsaved,
}: {
  readonly increase: PriceIncrease;
  readonly unsaved: boolean;
}) {
  if (increase.recordOnly) return null;
  return unsaved ? (
    <Button variant="outline" disabled title="Save the draft first">
      <FileTextIcon />
      Letters
    </Button>
  ) : (
    <Button variant="outline" asChild>
      <Link to="/price-increases/$id/letters" params={{ id: String(increase.id) }}>
        <FileTextIcon />
        Letters
      </Link>
    </Button>
  );
}

function CustomerIncrease({ increase }: { readonly increase: PriceIncrease }) {
  const [draft, setDraft] = useState<CustomerIncreaseDraft>(increase);
  // An untouched draft follows a newer increase; a touched one names the one it was typed over, so
  // the server can refuse to write it over a colleague's.
  const [opened, setOpened] = useState(increase);
  const follow = (to: PriceIncrease) => {
    setOpened(to);
    setDraft(to);
  };
  const save = useSave(
    savePriceIncreaseMutation,
    [priceIncreasesKey, `priceIncrease:${increase.id}`],
    toastRefusal("Couldn't save the draft"),
  );
  const canChange = useAccess().canCall("savePriceIncrease");

  const applied = increase.status === "applied";
  const dirty = JSON.stringify(draft) !== JSON.stringify(opened);
  const [read, setRead] = useState(increase);
  if (read !== increase) {
    setRead(increase);
    if (!dirty && !save.busy) follow(increase);
  }
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);
  const missing = draft.customers.some((c) => needsReason(c, draft.defaultPct));
  const nobody = increase.customers.length === 0;
  const canSave = dirty && !missing && draft.name.trim() !== "" && draft.effectiveDate !== "";

  const onSave = async () => {
    const saved = await save.run({
      id: increase.id,
      seen: seenDraft(opened),
      kind: "customer",
      name: draft.name.trim(),
      effectiveDate: draft.effectiveDate as IsoDate,
      defaultPct: draft.defaultPct,
      notes: draft.notes,
      styleNo: draft.styleNo,
      productType: draft.productType,
      specStatus: draft.specStatus,
      stockedOnly: draft.stockedOnly,
      raisedBefore: draft.raisedBefore as IsoDate | null,
      includeProspects: draft.includeProspects,
      recordOnly: draft.recordOnly,
      excludeItems: draft.excludeItems,
      excludeGrades: draft.excludeGrades,
      customers: draft.customers.map(({ customerCode, pct, reason }) => ({
        customerCode,
        pct,
        reason: reason.trim(),
      })),
    });
    if (!saved) return;
    follow(saved.value);
    toast.success("Draft saved");
  };

  return (
    <IncreaseFrame
      increase={increase}
      description={
        applied ? (
          <AppliedNote increase={increase} />
        ) : (
          `Effective ${formatDate(increase.effectiveDate)} · default ${pctText(increase.defaultPct)}`
        )
      }
      letters={<LettersButton increase={increase} unsaved={canChange && !applied && dirty} />}
      busy={save.busy}
      editButtons={
        <>
          {dirty && (
            <Button variant="outline" onClick={() => follow(increase)} disabled={save.busy}>
              Discard
            </Button>
          )}
          <Button variant="outline" onClick={onSave} disabled={!canSave || save.busy}>
            <SaveIcon />
            {save.busy ? "Saving…" : "Save draft"}
          </Button>
        </>
      }
      apply={{
        disabled: dirty || missing || nobody,
        title: dirty ? "Save the draft first" : nobody ? "Add the customers it covers" : undefined,
      }}
    >
      <LeaveGuard
        withinPage
        shouldBlock={() => dirty && !save.busy && !applied}
        description="This price increase has changes that are not saved. Leaving now throws them away."
      />
      <CustomerIncreaseEditor draft={draft} onChange={setDraft} readOnly={applied || !canChange} />
      <ImpactPanel increase={increase} stale={dirty} />
      {applied && !increase.recordOnly && (
        <>
          <WaitingLinesPanel increase={increase} />
          <IncreaseLinesPanel increase={increase} />
        </>
      )}
    </IncreaseFrame>
  );
}
