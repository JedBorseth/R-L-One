import { useAtomValue } from "@effect/atom-react";
import { type Quote, type QuotingSetup, seesQuoteWorkings } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link, useRouteContext } from "@tanstack/react-router";
import type * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, SearchXIcon } from "lucide-react";
import { useEffect } from "react";
import { EmptyMessage, Page, Panel } from "@/components/app/page";
import { RecordFiles } from "@/components/app/record-files";
import { QuoteEditor } from "@/components/quotes/editor";
import { QuoteOverview } from "@/components/quotes/quote-overview";
import { useQuotingContextFor, useQuotingSetup } from "@/components/quotes/use-quoting";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { recordNo } from "@/lib/record-no";
import { literal, recordTab, searchParams } from "@/lib/search-params";
import { quoteQuery } from "@/rpc/quotes";

export const Route = createFileRoute("/_staff/quotes/$quoteNo")({
  // `do` opens a dialog: a follow-up completed as won or to requote goes on to it.
  validateSearch: searchParams({ ...recordTab, do: literal(["requote", "won", "convert"]) }),
  component: QuotePage,
});

function QuotePage() {
  const { quoteNo } = Route.useParams();
  const parsed = recordNo(quoteNo);
  if (!Number.isInteger(parsed) || parsed <= 0) return <QuoteNotFound quoteNo={quoteNo} />;
  return (
    <ClientOnly fallback={<EditorSkeleton />}>
      <QuoteLoader key={parsed} quoteNo={parsed} />
    </ClientOnly>
  );
}

/**
 * The editor for staff who see the quoting workings (it prices live from the rate tables);
 * a read-only overview of the saved quote for everyone else, who get no rates to price with.
 */
function QuoteLoader({ quoteNo }: { readonly quoteNo: number }) {
  return seesQuoteWorkings(useAccess().can) ? (
    <EditorLoader quoteNo={quoteNo} />
  ) : (
    <OverviewLoader quoteNo={quoteNo} />
  );
}

function OverviewLoader({ quoteNo }: { readonly quoteNo: number }) {
  const { user } = useRouteContext({ from: "/_staff" });
  const quote = useAtomValue(quoteQuery(quoteNo));
  return AsyncResult.builder(quote)
    .onInitial(() => <EditorSkeleton />)
    .onErrorTag("NotFound", () => <QuoteNotFound quoteNo={String(quoteNo)} />)
    .onFailure((cause) => <LoadFailed cause={cause} what="this quote" />)
    .onSuccess((q) => (
      <Page>
        <QuoteOverview quote={q} userId={user.id} />
        <RecordFiles kind="quote" recordKey={String(q.quoteNo)} className="mt-6" />
      </Page>
    ))
    .render();
}

function EditorLoader({ quoteNo }: { readonly quoteNo: number }) {
  const quote = useAtomValue(quoteQuery(quoteNo));
  const setup = useQuotingSetup();
  return AsyncResult.builder(quote)
    .onInitial(() => <EditorSkeleton />)
    .onErrorTag("NotFound", () => <QuoteNotFound quoteNo={String(quoteNo)} />)
    .onFailure((cause) => <LoadFailed cause={cause} what="this quote" />)
    .onSuccess((q) =>
      AsyncResult.builder(setup)
        .onInitial(() => <EditorSkeleton />)
        .onFailure((cause) => <LoadFailed cause={cause} what="the quoting rates and price books" />)
        .onSuccess((s) => <LoadedEditor quote={q} setup={s} />)
        .render(),
    )
    .render();
}

function LoadedEditor({ quote, setup }: { readonly quote: Quote; readonly setup: QuotingSetup }) {
  const ctx = useQuotingContextFor(setup);
  const { user } = useRouteContext({ from: "/_staff" });
  const { do: opens } = Route.useSearch();
  const navigate = Route.useNavigate();
  // Once opened it is done: a reload, or Back, doesn't open it again.
  useEffect(() => {
    if (opens === undefined) return;
    void navigate({ search: ({ do: _, ...rest }) => rest, replace: true });
  }, [opens, navigate]);
  return (
    <Page>
      <QuoteEditor quote={quote} ctx={ctx} viewer={user} opens={opens} />
    </Page>
  );
}

function LoadFailed({
  what,
  cause,
}: {
  readonly what: string;
  readonly cause: Cause.Cause<unknown>;
}) {
  return (
    <Page>
      <Panel>
        <EmptyMessage
          icon={SearchXIcon}
          title={`Couldn't load ${what}`}
          description={describeCause(cause)}
        />
      </Panel>
    </Page>
  );
}

function QuoteNotFound({ quoteNo }: { readonly quoteNo: string }) {
  return (
    <Page>
      <Panel>
        <EmptyMessage
          icon={SearchXIcon}
          title={`Quote ${quoteNo} was not found`}
          description="It may have been deleted, or the number is wrong."
          action={
            <Button asChild variant="outline">
              <Link to="/quotes">
                <ArrowLeftIcon />
                All quotes
              </Link>
            </Button>
          }
        />
      </Panel>
    </Page>
  );
}

function EditorSkeleton() {
  return (
    <Page>
      <div role="status" aria-busy="true" aria-label="Loading" className="flex flex-col gap-6">
        <div className="space-y-2">
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-72" />
        </div>
        <Skeleton className="h-9 w-full max-w-2xl" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_29.5rem]">
          <Skeleton className="h-[34rem] rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
    </Page>
  );
}
