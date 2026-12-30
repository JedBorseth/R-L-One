import { createFileRoute } from "@tanstack/react-router";
import { FloorProblemsTable } from "@/components/floor-problems/problems-table";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { literal, number, searchParams } from "@/lib/search-params";
import { floorProblemsQuery } from "@/rpc/floor-problems";

const problemsSearch = searchParams({
  /** Open problems (the default), or those fixed in the last 30 days. */
  show: literal(["open", "fixed"]),
  /** A problem to answer at once: where the bell's alert opens. */
  problem: number,
});

/**
 * Problems reported from the shop floor tablets (Trello card 118, docs/floor-problems.md): the
 * open ones, machines stopped first and then the longest waiting, with Answer to say Seen or
 * Fixed with a short reply the operator sees on the tablet.
 */
export const Route = createFileRoute("/_staff/floor-problems")({
  validateSearch: problemsSearch,
  component: FloorProblemsPage,
});

function FloorProblemsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const show = search.show ?? "open";
  return (
    <Page
      title="Shop floor problems"
      description="Problems operators report from the machine tablets. Answer each one: the operator sees Seen or Fixed and your reply on the tablet."
    >
      <Section
        title={show === "open" ? "Open problems" : "Fixed in the last 30 days"}
        actions={
          <Tabs
            value={show}
            onValueChange={(value) =>
              navigate({
                search: { ...(value === "fixed" ? { show: "fixed" as const } : {}) },
                replace: true,
              })
            }
          >
            <TabsList>
              <TabsTrigger value="open">Open</TabsTrigger>
              <TabsTrigger value="fixed">Fixed</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      >
        <QueryView atom={floorProblemsQuery(show)}>
          {(rows) => (
            <FloorProblemsTable
              rows={rows}
              exportAs="floor-problems"
              empty={show === "open" ? "No open problems." : "Nothing fixed in the last 30 days."}
              opened={search.problem ?? null}
              onOpened={() =>
                navigate({ search: (prev) => ({ ...prev, problem: undefined }), replace: true })
              }
            />
          )}
        </QueryView>
      </Section>
    </Page>
  );
}
