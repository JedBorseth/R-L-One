import { useAtomSet } from "@effect/atom-react";
import { COMPLAINT_LINK_LABELS, type Complaint, type ComplaintLink } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CheckIcon, LinkIcon, PencilIcon, RotateCcwIcon, UnlinkIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RecordTabs } from "@/components/app/record-tabs";
import {
  CloseComplaintDialog,
  ComplaintDialog,
  LinkComplaintDialog,
} from "@/components/complaints/complaint-dialog";
import { LinkedNo, LinkedStatus } from "@/components/complaints/complaints";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { CustomerLink, DespatchLink, OrderLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, dateTime, formatMoney, text } from "@/lib/format";
import { recordTab, searchParams } from "@/lib/search-params";
import {
  complaintAtom,
  complaintsKey,
  unlinkComplaintAtom,
  updateComplaintAtom,
} from "@/rpc/complaints";

export const Route = createFileRoute("/_staff/complaints/$complaintNo")({
  validateSearch: searchParams(recordTab),
  component: ComplaintPage,
});

function ComplaintPage() {
  const { complaintNo } = Route.useParams();
  const no = Number(complaintNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <Page title="Complaint">
        <ErrorMessage message={`"${complaintNo}" is not a complaint number.`} />
      </Page>
    );
  }
  return (
    <QueryView
      atom={complaintAtom(no)}
      loading={<DetailPageSkeleton title={`Complaint ${no}`} fields={6} />}
    >
      {(complaint) => <ComplaintView complaint={complaint} />}
    </QueryView>
  );
}

function ComplaintView({ complaint: c }: { readonly complaint: Complaint }) {
  const { canCall } = useAccess();
  const mayEdit = canCall("updateComplaint");
  const update = useAtomSet(updateComplaintAtom, { mode: "promiseExit" });
  const [dialog, setDialog] = useState<"edit" | "close" | null>(null);
  const dialogProps = (name: "edit" | "close") => ({
    open: dialog === name,
    onOpenChange: (open: boolean) => setDialog(open ? name : null),
  });
  const reopen = async () => {
    const exit = await update({
      payload: { complaintNo: c.complaintNo, status: "open" },
      reactivityKeys: [complaintsKey],
    });
    if (Exit.isSuccess(exit)) toast.success(`Complaint ${c.complaintNo} opened again`);
    else toast.error(describeExit(exit));
  };
  return (
    <Page
      title={
        <span className="flex flex-wrap items-center gap-2">
          Complaint {c.complaintNo}
          <StatusBadge kind="complaint" status={c.status} />
        </span>
      }
      description={`${c.reason}, ${c.customerName}`}
      actions={
        mayEdit && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setDialog("edit")}>
              <PencilIcon />
              Edit
            </Button>
            {c.status === "open" ? (
              <Button onClick={() => setDialog("close")}>
                <CheckIcon />
                Close complaint
              </Button>
            ) : (
              <Button variant="outline" onClick={reopen}>
                <RotateCcwIcon />
                Open again
              </Button>
            )}
          </div>
        )
      }
    >
      {mayEdit && <ComplaintDialog complaint={c} {...dialogProps("edit")} />}
      {mayEdit && dialog === "close" && (
        <CloseComplaintDialog complaint={c} {...dialogProps("close")} />
      )}
      <RecordTabs
        kind="complaint"
        recordKey={c.complaintNo}
        tabs={[
          {
            value: "details",
            label: "Details",
            content: (
              <>
                <Section title="Complaint">
                  <DetailList
                    items={[
                      [
                        "Customer",
                        <span key="c">
                          <CustomerLink code={c.customerCode} /> {c.customerName}
                        </span>,
                      ],
                      ["Reason", c.reason],
                      ["Raised on", date(c.raisedOn)],
                      ["Order", c.orderNo ? <OrderLink key="o" orderNo={c.orderNo} /> : "—"],
                      [
                        "BOL",
                        c.despatchNo ? <DespatchLink key="d" despatchNo={c.despatchNo} /> : "—",
                      ],
                      ["Notes", text(c.notes)],
                      ["What was done about it", text(c.outcome)],
                      [
                        "Entered",
                        `${dateTime(c.createdAt)}${c.createdByName ? ` by ${c.createdByName}` : ""}`,
                      ],
                      ...(c.closedAt
                        ? [
                            [
                              "Closed",
                              `${dateTime(c.closedAt)}${c.closedByName ? ` by ${c.closedByName}` : ""}`,
                            ] as const,
                          ]
                        : []),
                    ]}
                  />
                </Section>
                <LinkedRecords complaint={c} />
              </>
            ),
          },
        ]}
      />
    </Page>
  );
}

/** The return, redo and credit note that answered the complaint. */
function LinkedRecords({ complaint: c }: { readonly complaint: Complaint }) {
  const { can, canCall } = useAccess();
  const mayLink = canCall("linkComplaint");
  const unlink = useAtomSet(unlinkComplaintAtom, { mode: "promiseExit" });
  const [linking, setLinking] = useState(false);
  const remove = async (link: ComplaintLink) => {
    if (link.id === null) return;
    const exit = await unlink({
      payload: { complaintNo: c.complaintNo, linkId: link.id },
      reactivityKeys: [complaintsKey],
    });
    if (Exit.isSuccess(exit))
      toast.success(`${COMPLAINT_LINK_LABELS[link.kind]} ${link.no} unlinked`);
    else toast.error(describeExit(exit));
  };
  const columns: ReadonlyArray<Column<ComplaintLink>> = [
    { header: "What", cell: (l) => COMPLAINT_LINK_LABELS[l.kind] },
    { header: "Number", cell: (l) => <LinkedNo link={l} /> },
    { header: "Status", cell: (l) => <LinkedStatus link={l} /> },
    ...(can("costs.view")
      ? [
          {
            header: "Redo material",
            cell: (l: ComplaintLink) => (l.material === null ? "—" : formatMoney(l.material)),
          },
        ]
      : []),
    {
      header: <span className="sr-only">Actions</span>,
      className: "text-right",
      cell: (l) =>
        l.id === null ? (
          <span className="text-muted-foreground text-xs">From its return</span>
        ) : (
          mayLink && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Unlink ${COMPLAINT_LINK_LABELS[l.kind].toLowerCase()} ${l.no}`}
              onClick={() => void remove(l)}
            >
              <UnlinkIcon />
              Unlink
            </Button>
          )
        ),
    },
  ];
  return (
    <Section
      title="Done about it"
      description="The return, the redo order or job, and the credit note"
      actions={
        mayLink && (
          <Button variant="outline" size="sm" onClick={() => setLinking(true)}>
            <LinkIcon />
            Link
          </Button>
        )
      }
    >
      {mayLink && <LinkComplaintDialog complaint={c} open={linking} onOpenChange={setLinking} />}
      <DataTable
        rows={c.links}
        columns={columns}
        rowKey={(l) => `${l.kind}-${l.no}`}
        empty="Nothing linked yet."
      />
    </Section>
  );
}
