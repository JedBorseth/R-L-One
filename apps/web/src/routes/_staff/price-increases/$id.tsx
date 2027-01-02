import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, PriceIncrease } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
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
import { useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { HistoryButton } from "@/components/history/history-sheet";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import type { IncreaseAction } from "@/components/quotes/increases/apply-dialog";
import {
  type CustomerIncreaseDraft,
  CustomerIncreaseEditor,
  draftOf,
} from "@/components/quotes/increases/customer-increase-editor";
import { ImpactPanel } from "@/components/quotes/increases/impact-panel";

import { IncreaseLinesPanel } from "@/components/quotes/increases/increase-lines";
import {
  applyLabel,
  IncreaseStatusBadge,
  kindLabel,
  needsReason,
  pctText,
  roundingOptions,
} from "@/components/quotes/increases/increase-meta";
import { WaitingLinesPanel } from "@/components/quotes/increases/waiting-lines";
import { MarginImpact } from "@/components/quotes/price-books/margin-impact";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { describeCause, describeExit } from "@/lib/errors";
import { dateTime, formatDate } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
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
  if (increase.status !== "applied" || !increase.appliedAt) return null;
  const verb = increase.recordOnly
    ? "Recorded"
    : increase.kind === "customer"
      ? "Approved"
      : "Applied";
  return (
    <span>
      {verb} {dateTime(increase.appliedAt)}
      {increase.appliedBy ? ` by ${increase.appliedBy}` : ""}
      {increase.kind === "customer" && increase.recordOnly
        ? ` · counts from ${formatDate(increase.effectiveDate)} in the increases since a quote or a last order`
        : increase.kind === "customer" &&
          (increase.inEffect
            ? ` · in effect since ${formatDate(increase.effectiveDate)}`
            : ` · takes effect ${formatDate(increase.effectiveDate)}; what ships before then bills the old prices`)}
      {increase.bookPending &&
        ` · the book keeps its prices until ${formatDate(increase.effectiveDate)}`}
    </span>
  );
}

function LettersButton({
  increase,
  disabled,
}: {
  readonly increase: PriceIncrease;
  readonly disabled?: boolean;
}) {
  // A record-only increase changes no price, so there is no letter to send.
  if (increase.recordOnly) return null;
  return disabled ? (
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

function useAfterAction() {
  const navigate = useNavigate();
  return (action: IncreaseAction) => {
    if (action === "delete") navigate({ to: "/price-increases" });
  };
}

function SupplierIncrease({ increase }: { readonly increase: PriceIncrease }) {
  const [action, setAction] = useState<IncreaseAction | null>(null);
  const [editing, setEditing] = useState(false);
  const afterAction = useAfterAction();
  const { can, canCall } = useAccess();
  // Price books are supplier prices: users without `costs.view` see just the book's code.
  const books = useAtomValue(queryIf(canCall("listPriceBooks"), () => priceBooksForIncreasesAtom));
  const book = AsyncResult.isSuccess(books)
    ? books.value?.find((b) => b.code === increase.bookCode)
    : undefined;
  const draft = increase.status === "draft";
  const canChange = canCall("savePriceIncrease");
  const impactOf = increase.bookCode;
  return (
    <>
      <PageHeader
        eyebrow={
          <span className="flex items-center gap-2">
            {kindLabel(increase.kind)} increase <IncreaseStatusBadge increase={increase} />
          </span>
        }
        title={increase.name}
        description={<AppliedNote increase={increase} />}
        actions={
          <>
            <HistoryButton kind="priceIncrease" recordKey={increase.id} title={increase.name} />
            {!canChange ? undefined : draft ? (
              <>
                <Button variant="ghost" onClick={() => setAction("delete")}>
                  <Trash2Icon />
                  Delete
                </Button>
                <Button variant="outline" onClick={() => setEditing(true)}>
                  <PencilIcon />
                  Edit
                </Button>
                <Button onClick={() => setAction("apply")}>
                  <PlayIcon />
                  {applyLabel(increase)}
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setAction("undo")}>
                <Undo2Icon />
                Undo
              </Button>
            )}
          </>
        }
      />
      <Panel title="Supplier increase">
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-3">
          <Fact label="Price book">
            {book ? `${book.name} ` : ""}
            <Code>{increase.bookCode}</Code>
            {book ? ` (${book.currency})` : ""}
          </Fact>
          <Fact label="Increase">{pctText(increase.defaultPct)}</Fact>
          <Fact label="Effective">{formatDate(increase.effectiveDate)}</Fact>
          <Fact label="How">
            {increase.recordOnly
              ? "Already in the price list (record only)"
              : "Raises the book's prices"}
          </Fact>
          <Fact label="Set-up charges">
            {increase.recordOnly ? "—" : increase.includeSetup ? "Raised too" : "Not changed"}
          </Fact>
          <Fact label="Grades">
            {increase.recordOnly
              ? "—"
              : increase.gradeIds.length === 0
                ? "Every grade"
                : increase.gradeIds
                    .map((id) => book?.body.grades.find((g) => g.id === id)?.label ?? id)
                    .join(", ")}
          </Fact>
          <Fact label="Rounding">
            {increase.recordOnly
              ? "—"
              : (roundingOptions.find((o) => o.value === increase.rounding)?.label ?? "None")}
          </Fact>
          <Fact label="Note">{increase.notes || "—"}</Fact>
        </dl>
      </Panel>
      <ImpactPanel increase={increase} />
      {canCall("priceBookImpact") &&
        can("prices.view") &&
        impactOf !== null &&
        !increase.recordOnly && (
          <MarginImpact
            query={(target) =>
              priceBookImpactAtom({ code: impactOf, increaseId: increase.id, ...target })
            }
            description={
              draft || increase.bookPending
                ? "Items and open quotes whose margin falls when this increase is in the book, at the prices they sell at now."
                : "Items and open quotes whose margin fell with this increase, at the prices they sell at now."
            }
          />
        )}
      <SupplierIncreaseDialog open={editing} onOpenChange={setEditing} increase={increase} />
      <IncreaseActionDialog
        increase={increase}
        action={action}
        onClose={() => setAction(null)}
        onDone={afterAction}
      />
    </>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  );
}

function CustomerIncrease({ increase }: { readonly increase: PriceIncrease }) {
  const [draft, setDraft] = useState<CustomerIncreaseDraft>(() => draftOf(increase));
  // The saved increase the draft was started from. An untouched draft follows a newer one; a
  // touched one keeps it, so the server can refuse to write it over a colleague's.
  const [opened, setOpened] = useState(increase);
  const follow = (to: PriceIncrease) => {
    setOpened(to);
    setDraft(draftOf(to));
  };
  const [action, setAction] = useState<IncreaseAction | null>(null);
  const [saving, setSaving] = useState(false);
  const save = useAtomSet(savePriceIncreaseMutation, { mode: "promiseExit" });
  const afterAction = useAfterAction();
  const canChange = useAccess().canCall("savePriceIncrease");

  const applied = increase.status === "applied";
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(opened));
  const [read, setRead] = useState(increase);
  if (read !== increase) {
    setRead(increase);
    if (!dirty && !saving) follow(increase);
  }
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);
  const missing = draft.customers.filter((c) => needsReason(c, draft.defaultPct)).length;
  const canSave = dirty && missing === 0 && draft.name.trim() !== "" && draft.effectiveDate !== "";

  const onSave = async () => {
    setSaving(true);
    const exit = await save({
      payload: {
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
        excludeItems: [...draft.excludeItems],
        excludeGrades: [...draft.excludeGrades],
        customers: draft.customers.map((c) => ({
          customerCode: c.customerCode,
          pct: c.pct,
          reason: c.reason.trim(),
        })),
      },
      reactivityKeys: [priceIncreasesKey, `priceIncrease:${increase.id}`],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      follow(exit.value);
      toast.success("Draft saved");
    } else toast.error(describeExit(exit) ?? "Couldn't save the draft");
  };

  return (
    <>
      <PageHeader
        eyebrow={
          <span className="flex items-center gap-2">
            {kindLabel(increase.kind)} increase <IncreaseStatusBadge increase={increase} />
          </span>
        }
        title={increase.name}
        description={
          applied ? (
            <AppliedNote increase={increase} />
          ) : (
            `Effective ${formatDate(increase.effectiveDate)} · default ${pctText(increase.defaultPct)}`
          )
        }
        actions={
          <>
            <HistoryButton kind="priceIncrease" recordKey={increase.id} title={increase.name} />
            {!canChange ? (
              <LettersButton increase={increase} />
            ) : applied ? (
              <>
                <LettersButton increase={increase} />
                <Button variant="outline" onClick={() => setAction("undo")}>
                  <Undo2Icon />
                  Undo
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={() => setAction("delete")} disabled={saving}>
                  <Trash2Icon />
                  Delete
                </Button>
                <LettersButton increase={increase} disabled={dirty} />
                {dirty && (
                  <Button variant="outline" onClick={() => follow(increase)} disabled={saving}>
                    Discard
                  </Button>
                )}
                <Button variant="outline" onClick={onSave} disabled={!canSave || saving}>
                  <SaveIcon />
                  {saving ? "Saving…" : "Save draft"}
                </Button>
                <Button
                  onClick={() => setAction("apply")}
                  disabled={dirty || missing > 0 || increase.customers.length === 0}
                  title={
                    dirty
                      ? "Save the draft first"
                      : increase.customers.length === 0
                        ? "Add the customers it covers"
                        : undefined
                  }
                >
                  <PlayIcon />
                  {applyLabel(increase)}
                </Button>
              </>
            )}
          </>
        }
      />
      <LeaveGuard
        withinPage
        shouldBlock={() => dirty && !saving && !applied}
        description="This price increase has changes that are not saved. Leaving now throws them away."
      />
      <CustomerIncreaseEditor draft={draft} onChange={setDraft} readOnly={applied || !canChange} />
      <ImpactPanel increase={increase} stale={dirty} />
      {applied && !increase.recordOnly && <WaitingLinesPanel increase={increase} />}
      {applied && !increase.recordOnly && <IncreaseLinesPanel increase={increase} />}
      <IncreaseActionDialog
        increase={increase}
        action={action}
        onClose={() => setAction(null)}
        onDone={afterAction}
      />
    </>
  );
}
