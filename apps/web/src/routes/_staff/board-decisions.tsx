import { useAtomValue } from "@effect/atom-react";
import type { BoardDecision } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, LayersIcon } from "lucide-react";
import { useState } from "react";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { BoardDecisionCard, DecideDialog } from "@/components/purchasing/board-decisions";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAccess } from "@/lib/access";
import { literal, searchParams } from "@/lib/search-params";
import { boardDecisionsAtom, openBoardDecisionsAtom } from "@/rpc/board-decisions";

const VIEWS = ["decide", "process", "returned", "recent"] as const;
type View = (typeof VIEWS)[number];

export const Route = createFileRoute("/_staff/board-decisions")({
  validateSearch: searchParams({ view: literal(VIEWS) }),
  component: BoardDecisionsPage,
});

const views: Record<
  View,
  {
    readonly label: string;
    readonly status: BoardDecision["status"] | "recent";
    readonly empty: string;
  }
> = {
  decide: {
    label: "Awaiting decision",
    status: "awaiting_decision",
    empty: "No job is waiting for a board decision.",
  },
  process: {
    label: "Ready to process",
    status: "decided",
    empty: "No board decision is waiting to be processed.",
  },
  returned: {
    label: "Sent back",
    status: "returned",
    empty: "No board decision has been sent back to the office.",
  },
  recent: {
    label: "All",
    status: "recent",
    empty: "No job has been sent for a board decision yet.",
  },
};

/**
 * Board decisions: the jobs the office sent to whoever decides where their board comes from.
 * The decider works "Awaiting decision"; the office works "Ready to process" (raise the board
 * PO, or print the job sheet with the stock sheet) and "Sent back".
 */
function BoardDecisionsPage() {
  const { canCall } = useAccess();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const fallback: View = canCall("decideBoardSourcing")
    ? "decide"
    : canCall("processBoardDecision")
      ? "process"
      : "returned";
  const view = search.view ?? fallback;
  return (
    <Page>
      <PageHeader
        title="Board decisions"
        description="Jobs the office sent for a board decision: stock sheets on hand, or board ordered from a supplier. Once decided, the office raises the board PO or prints the job sheet with the stock sheet."
      />
      <ClientOnly fallback={<Skeleton className="h-64 rounded-xl" />}>
        <Tabs
          value={view}
          onValueChange={(v) => void navigate({ search: { view: v as View }, replace: true })}
          className="gap-4"
        >
          <TabsList className="max-w-full flex-wrap justify-start group-data-[orientation=horizontal]/tabs:h-auto">
            {VIEWS.map((v) => (
              <TabsTrigger key={v} value={v}>
                {views[v].label}
                {v !== "recent" && <OpenCount view={v} />}
              </TabsTrigger>
            ))}
          </TabsList>
          {VIEWS.map((v) => (
            <TabsContent key={v} value={v}>
              {view === v && <DecisionList view={v} />}
            </TabsContent>
          ))}
        </Tabs>
      </ClientOnly>
    </Page>
  );
}

/** How many open decisions wait in a tab. */
function OpenCount({ view }: { readonly view: Exclude<View, "recent"> }) {
  const result = useAtomValue(openBoardDecisionsAtom);
  if (!AsyncResult.isSuccess(result)) return null;
  const n = result.value.filter((d) => d.status === views[view].status).length;
  return <span className="bg-muted-foreground/15 ml-1.5 rounded px-1.5 text-xs tabular">{n}</span>;
}

function DecisionList({ view }: { readonly view: View }) {
  const [deciding, setDeciding] = useState<BoardDecision | null>(null);
  return (
    <>
      <Decisions view={view} setDeciding={setDeciding} />
      {deciding !== null && (
        <DecideDialog
          key={deciding.id}
          decisionId={deciding.id}
          woNo={deciding.woNo}
          onClose={() => setDeciding(null)}
        />
      )}
    </>
  );
}

function Decisions({
  view,
  setDeciding,
}: {
  readonly view: View;
  readonly setDeciding: (decision: BoardDecision) => void;
}) {
  const result = useAtomValue(boardDecisionsAtom(views[view].status));
  return AsyncResult.builder(result)
    .onInitial(() => <Skeleton className="h-48 rounded-xl" />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage
          icon={CircleAlertIcon}
          title="Couldn't load the board decisions"
          description="Check your connection and reload the page."
        />
      </Panel>
    ))
    .onSuccess((decisions) =>
      decisions.length === 0 ? (
        <Panel>
          <EmptyMessage icon={LayersIcon} title="Nothing here" description={views[view].empty} />
        </Panel>
      ) : (
        <ul className="grid gap-4" aria-label={views[view].label}>
          {decisions.map((d) => (
            <li key={d.id}>
              <Panel>
                <BoardDecisionCard decision={d} onDecide={() => setDeciding(d)} />
              </Panel>
            </li>
          ))}
        </ul>
      ),
    )
    .render();
}
