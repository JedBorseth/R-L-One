import { useAtomSet } from "@effect/atom-react";
import { intakeLines, type QuoteRequest } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CheckIcon, PencilIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RecordTabs } from "@/components/app/record-tabs";
import { DetailList } from "@/components/detail-list";
import { Page, Section } from "@/components/page";
import { isLate, RequestQuotes } from "@/components/quote-requests/request-list";
import { forWhom, longText, RequestPage, whenBy } from "@/components/quote-requests/request-parts";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, text, todayIso } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordTab, searchParams } from "@/lib/search-params";
import { quoteRequestAtom, quoteRequestsKey, updateQuoteRequestAtom } from "@/rpc/quote-requests";

const QuoteRequestDialog = openedLater(() =>
  import("@/components/quote-requests/request-dialog").then((m) => m.QuoteRequestDialog),
);
const CloseQuoteRequestDialog = openedLater(() =>
  import("@/components/quote-requests/request-dialog").then((m) => m.CloseQuoteRequestDialog),
);

export const Route = createFileRoute("/_staff/quote-requests/$requestNo")({
  validateSearch: searchParams(recordTab),
  component: QuoteRequestPage,
});

function QuoteRequestPage() {
  const { requestNo } = Route.useParams();
  return (
    <RequestPage noun="quote request" requestNo={requestNo} atom={quoteRequestAtom}>
      {(request) => <RequestView request={request} />}
    </RequestPage>
  );
}

function RequestView({ request: r }: { readonly request: QuoteRequest }) {
  const { canCall } = useAccess();
  const mayEdit = canCall("updateQuoteRequest");
  const update = useAtomSet(updateQuoteRequestAtom, { mode: "promiseExit" });
  const [dialog, setDialog] = useState<"edit" | "close" | null>(null);
  const dialogProps = (name: "edit" | "close") => ({
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
  });
  const closed = r.status === "closed";
  const reopen = async () => {
    const exit = await update({
      payload: { requestNo: r.requestNo, closed: false },
      reactivityKeys: [quoteRequestsKey],
    });
    if (Exit.isSuccess(exit)) toast.success(`Quote request ${r.requestNo} opened again`);
    else toast.error(describeExit(exit));
  };
  return (
    <Page
      title={
        <span className="flex flex-wrap items-center gap-2">
          Quote request {r.requestNo}
          <StatusBadge kind="quoteRequest" status={r.status} />
        </span>
      }
      description={`${r.title}, ${r.company}`}
      actions={
        <div className="flex flex-wrap gap-2">
          {mayEdit && !closed && (
            <>
              <Button variant="outline" onClick={() => setDialog("edit")}>
                <PencilIcon />
                Edit
              </Button>
              <Button variant="outline" onClick={() => setDialog("close")}>
                <CheckIcon />
                Close request
              </Button>
            </>
          )}
          {mayEdit && closed && (
            <Button variant="outline" onClick={reopen}>
              <RotateCcwIcon />
              Open again
            </Button>
          )}
          {!closed && canCall("createQuote") && (
            <Button asChild>
              <Link to="/quotes/new" search={{ request: r.requestNo }}>
                <PlusIcon />
                {r.quotes.length === 0 ? "Start quote" : "Start another quote"}
              </Link>
            </Button>
          )}
        </div>
      }
    >
      {mayEdit && <QuoteRequestDialog request={r} {...dialogProps("edit")} />}
      {mayEdit && dialog === "close" && (
        <CloseQuoteRequestDialog request={r} {...dialogProps("close")} />
      )}
      <RecordTabs
        kind="quoteRequest"
        recordKey={r.requestNo}
        tabs={[
          {
            value: "details",
            label: "Details",
            content: (
              <Section title="Request">
                <DetailList
                  items={[
                    ["Customer", forWhom(r, `${r.company} (not on file)`)],
                    [
                      "Asked for by",
                      text(
                        [r.contactName, r.contactEmail, r.contactPhone]
                          .filter((part) => part !== "")
                          .join(", "),
                      ),
                    ],
                    ["What is wanted", r.title],
                    ["Details", longText(r.details)],
                    ...intakeLines(r.intake).map(({ label, text }) => [label, text] as const),
                    [
                      "Price due by",
                      isLate(r, todayIso()) ? (
                        <span key="due" className="text-critical-ink font-medium">
                          {date(r.dueOn)} (late)
                        </span>
                      ) : (
                        date(r.dueOn)
                      ),
                    ],
                    ["Assigned to", r.assignedToName ?? r.assignedTo ?? "Nobody"],
                    ["Quotes", <RequestQuotes key="q" request={r} />],
                    ["Entered", whenBy(r.createdAt, r.createdByName)],
                    ...(r.closedAt
                      ? [
                          [
                            "Closed",
                            `${whenBy(r.closedAt, r.closedByName)}${r.closeNote ? `: ${r.closeNote}` : ""}`,
                          ] as const,
                        ]
                      : []),
                  ]}
                />
              </Section>
            ),
          },
        ]}
      />
    </Page>
  );
}
