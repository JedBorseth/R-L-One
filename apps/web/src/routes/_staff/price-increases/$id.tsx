import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { IsoDate, PriceIncrease } from "@rl-one/domain";
import {
  ClientOnly,
  createFileRoute,
  Link,
  useNavigate,
  useRouteContext,
} from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CircleAlertIcon,
  MailIcon,
  PencilIcon,
  PlayIcon,
  SaveIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Code, EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import {
  type IncreaseAction,
  IncreaseActionDialog,
} from "@/components/quotes/increases/apply-dialog";
import {
  type CustomerIncreaseDraft,
  CustomerIncreaseEditor,
  draftOf,
} from "@/components/quotes/increases/customer-increase-editor";
import { ImpactPanel } from "@/components/quotes/increases/impact-panel";
import { SupplierIncreaseDialog } from "@/components/quotes/increases/increase-dialogs";
import {
  IncreaseStatusBadge,
  kindLabel,
  needsReason,
  pctText,
} from "@/components/quotes/increases/increase-meta";
import { NoticeDialog } from "@/components/quotes/increases/notice-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate } from "@/lib/format";
import {
  priceBooksForIncreasesAtom,
  priceIncreasesAtom,
  priceIncreasesKey,
  savePriceIncreaseMutation,
} from "@/rpc/price-increases";

export const Route = createFileRoute("/_staff/price-increases/$id")({
  component: PriceIncreasePage,
});

function PriceIncreasePage() {
  const { id } = Route.useParams();
  return (
    <Page>
      <ClientOnly fallback={<LoadingState />}>
        <PriceIncreaseContent id={Number(id)} />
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
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the price increase"
          description="Check your connection and reload the page."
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
  return (
    <span>
      {increase.kind === "supplier" && increase.recordOnly ? "Recorded" : "Applied"}{" "}
      {dateTime(increase.appliedAt)}
      {increase.appliedBy ? ` by ${increase.appliedBy}` : ""}
    </span>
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
  const books = useAtomValue(priceBooksForIncreasesAtom);
  const book = AsyncResult.isSuccess(books)
    ? books.value.find((b) => b.code === increase.bookCode)
    : undefined;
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
        description={<AppliedNote increase={increase} />}
        actions={
          draft ? (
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
                {increase.recordOnly ? "Record increase" : "Apply increase"}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setAction("undo")}>
              <Undo2Icon />
              Undo
            </Button>
          )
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
          <Fact label="Note">{increase.notes || "—"}</Fact>
        </dl>
      </Panel>
      <ImpactPanel increase={increase} />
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
  const { user } = useRouteContext({ from: "/_staff" });
  const [draft, setDraft] = useState<CustomerIncreaseDraft>(() => draftOf(increase));
  const [action, setAction] = useState<IncreaseAction | null>(null);
  const [notices, setNotices] = useState(false);
  const [saving, setSaving] = useState(false);
  const save = useAtomSet(savePriceIncreaseMutation, { mode: "promiseExit" });
  const afterAction = useAfterAction();

  const applied = increase.status === "applied";
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(increase));
  const missing = draft.customers.filter((c) => needsReason(c, draft.defaultPct)).length;
  const canSave = dirty && missing === 0 && draft.name.trim() !== "" && draft.effectiveDate !== "";

  const onSave = async () => {
    setSaving(true);
    const exit = await save({
      payload: {
        id: increase.id,
        kind: "customer",
        name: draft.name.trim(),
        effectiveDate: draft.effectiveDate as IsoDate,
        defaultPct: draft.defaultPct,
        notes: draft.notes,
        customers: draft.customers.map((c) => ({
          customerCode: c.customerCode,
          pct: c.pct,
          reason: c.reason.trim(),
        })),
      },
      reactivityKeys: [priceIncreasesKey, `priceIncrease:${increase.id}`],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) toast.success("Draft saved");
    else toast.error(describeExit(exit) ?? "Couldn't save the draft");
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
          applied ? (
            <>
              <Button variant="outline" onClick={() => setNotices(true)}>
                <MailIcon />
                Customer notices
              </Button>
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
              <Button variant="outline" onClick={() => setNotices(true)} disabled={dirty}>
                <MailIcon />
                Notices
              </Button>
              {dirty && (
                <Button
                  variant="outline"
                  onClick={() => setDraft(draftOf(increase))}
                  disabled={saving}
                >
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
                Apply increase
              </Button>
            </>
          )
        }
      />
      <CustomerIncreaseEditor draft={draft} onChange={setDraft} readOnly={applied} />
      <ImpactPanel increase={increase} stale={dirty} />
      <IncreaseActionDialog
        increase={increase}
        action={action}
        onClose={() => setAction(null)}
        onDone={afterAction}
      />
      <NoticeDialog
        increase={increase}
        open={notices}
        onOpenChange={setNotices}
        signedBy={user.name}
      />
    </>
  );
}
