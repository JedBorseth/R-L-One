import {
  DESIGN_REQUEST_STATUS_LABELS,
  DESIGN_REQUEST_STATUSES,
  type DesignRequestStatus,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { DesignRequestTable } from "@/components/design-requests/request-list";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { openedLater } from "@/lib/preloadable";
import { literal, searchParams, string } from "@/lib/search-params";
import { designRequestsList } from "@/rpc/design-requests";

const DesignRequestDialog = openedLater(() =>
  import("@/components/design-requests/request-dialog").then((m) => m.DesignRequestDialog),
);

const requestsSearch = searchParams({
  /** Requests still open unless it says otherwise. */
  status: literal(["new", "in_progress", "on_hold", "review", "done", "cancelled", "all"] as const),
  search: string,
});

/** What we asked the outside designer to draw: their whole view of RL One. */
export const Route = createFileRoute("/_staff/design-requests/")({
  validateSearch: requestsSearch,
  component: DesignRequestsPage,
});

const STATUSES: ReadonlyArray<readonly [DesignRequestStatus | "all", string]> = [
  ...DESIGN_REQUEST_STATUSES.map((s) => [s, DESIGN_REQUEST_STATUS_LABELS[s]] as const),
  ["all", "Every request"],
];

function DesignRequestsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { canCall } = useAccess();
  const mayAdd = canCall("createDesignRequest");
  const [adding, setAdding] = useState(false);
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const list = designRequestsList({
    ...(search.status === "all" ? {} : { status: search.status ?? "open" }),
    ...(search.search ? { search: search.search } : {}),
  });
  return (
    <Page
      title="Design requests"
      description={
        mayAdd
          ? "Drawings we ask the outside designer for. It is all they see of RL One: the request, its files and its comments."
          : "What R&L Packaging has asked you to draw, the most urgent first."
      }
      actions={
        mayAdd && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon />
            New request
          </Button>
        )
      }
    >
      {mayAdd && <DesignRequestDialog open={adding} onOpenChange={setAdding} />}
      <Section title="Requests">
        <div className="space-y-4">
          <FilterBar stackOnPhone>
            <SearchFilter
              label="Search"
              value={search.search ?? ""}
              onChange={(value) => setSearch({ search: value.trim() || undefined })}
            />
            <SelectFilter
              label="Status"
              value={search.status}
              options={STATUSES}
              allLabel="Open"
              onChange={(status) => setSearch({ status })}
            />
          </FilterBar>
          <PagedView query={list} noun="requests">
            {(rows) => <DesignRequestTable requests={rows} empty="No design requests match." />}
          </PagedView>
        </div>
      </Section>
    </Page>
  );
}
