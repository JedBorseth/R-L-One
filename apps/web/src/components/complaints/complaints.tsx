import { useAtomValue } from "@effect/atom-react";
import { COMPLAINT_LINK_LABELS, type Complaint, type ComplaintLink } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { MessageSquareWarningIcon } from "lucide-react";
import { useState } from "react";

import { type Column, DataTable } from "@/components/data-table";
import {
  ComplaintLink as ComplaintNoLink,
  CustomerLink,
  CustomerReturnLink,
  DespatchLink,
  InvoiceLink,
  JobLink,
  OrderLink,
} from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { StatusBadge, statusText } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date } from "@/lib/format";
import { firstPageAtom } from "@/lib/paged-list";
import { openedLater } from "@/lib/preloadable";
import { queryIf } from "@/rpc/allowed";
import { type ComplaintFilter, complaintsList } from "@/rpc/complaints";

const ComplaintDialog = openedLater(() =>
  import("@/components/complaints/complaint-dialog").then((m) => m.ComplaintDialog),
);

/** The linked record's number, linked to its page. */
export function LinkedNo({ link }: { readonly link: ComplaintLink }) {
  switch (link.kind) {
    case "return":
      return <CustomerReturnLink returnNo={link.no} />;
    case "order":
      return <OrderLink orderNo={link.no} />;
    case "job":
      return <JobLink woNo={link.no} />;
    case "creditNote":
      return <InvoiceLink invoiceNo={link.no} />;
  }
}

/** Which badge a linked record's status takes. */
export function LinkedStatus({ link }: { readonly link: ComplaintLink }) {
  const kind = { return: undefined, order: "order", job: "job", creditNote: "invoice" } as const;
  return <StatusBadge kind={kind[link.kind]} status={link.status} />;
}

/** What was done about a complaint: the records it led to, then the words written. */
const doneAbout = (c: Complaint) =>
  [
    ...c.links.map((l) => `${COMPLAINT_LINK_LABELS[l.kind]} ${l.no}`),
    ...(c.outcome ? [c.outcome] : []),
  ].join(", ");

/** Complaints as a table: all of them, or a customer's or an order's. */
export function ComplaintList({
  complaints,
  showCustomer = false,
  empty,
  exportAs,
}: {
  readonly complaints: ReadonlyArray<Complaint>;
  readonly showCustomer?: boolean;
  readonly empty: string;
  /** Export CSV above the table, under this file name (`DataTable`). */
  readonly exportAs?: string | undefined;
}) {
  const columns: ReadonlyArray<Column<Complaint>> = [
    {
      header: "Complaint",
      sort: (c) => c.complaintNo,
      cell: (c) => <ComplaintNoLink complaintNo={c.complaintNo} />,
    },
    { header: "Raised", sort: (c) => c.raisedOn, cell: (c) => date(c.raisedOn) },
    ...(showCustomer
      ? ([
          {
            header: "Customer",
            sort: (c) => c.customerName,
            csv: [
              { header: "Customer code", value: (c) => c.customerCode },
              { header: "Customer", value: (c) => c.customerName },
            ],
            cell: (c) => (
              <OneLine text={c.customerName}>
                <CustomerLink code={c.customerCode} /> {c.customerName}
              </OneLine>
            ),
          },
        ] satisfies ReadonlyArray<Column<Complaint>>)
      : []),
    {
      header: "Order",
      priority: "phone",
      sort: (c) => c.orderNo,
      cell: (c) => (c.orderNo === null ? "—" : <OrderLink orderNo={c.orderNo} />),
    },
    {
      header: "BOL",
      priority: "phone",
      sort: (c) => c.despatchNo,
      cell: (c) => (c.despatchNo === null ? "—" : <DespatchLink despatchNo={c.despatchNo} />),
    },
    { header: "Reason", sort: (c) => c.reason, cell: (c) => c.reason },
    {
      header: "Notes",
      className: fillColumn,
      priority: 1,
      cell: (c) => <OneLine fill text={c.notes} />,
      csv: (c) => c.notes,
    },
    {
      header: "Done about it",
      cell: (c) => {
        const said = doneAbout(c);
        return said ? (
          <OneLine text={said} className="max-w-64" />
        ) : (
          <span className="text-muted-foreground">Nothing yet</span>
        );
      },
      csv: doneAbout,
    },
    {
      header: "Status",
      sort: (c) => c.status,
      csv: (c) => statusText(c.status, "complaint"),
      cell: (c) => <StatusBadge kind="complaint" status={c.status} />,
    },
  ];
  return (
    <DataTable
      rows={complaints}
      exportAs={exportAs}
      columns={columns}
      rowKey={(c) => c.complaintNo}
      empty={empty}
    />
  );
}

/** What a complaint raised from a record's page is about. */
export interface ComplaintAbout {
  readonly customerCode: string;
  readonly customerName: string;
  readonly orderNo?: number;
  readonly despatchNo?: number;
  readonly returnNo?: number;
  /** What is known already, to start the notes with. */
  readonly notes?: string;
}

/** Opens a new complaint about the record the page shows; nothing for staff who can't. */
export function RaiseComplaintButton({
  about,
  size,
}: {
  readonly about: ComplaintAbout;
  readonly size?: "sm";
}) {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall("createComplaint")) return null;
  return (
    <>
      <Button variant="outline" {...(size ? { size } : {})} onClick={() => setOpen(true)}>
        <MessageSquareWarningIcon />
        Raise complaint
      </Button>
      <ComplaintDialog about={about} open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * The complaints about an order, a BOL, a return or a customer, on its page. Left out while
 * there are none, unless `always` (a tab of its own).
 */
export function ComplaintsSection({
  filter,
  about,
  always = false,
}: {
  readonly filter: ComplaintFilter;
  /** What a complaint raised from here is about; left out where a button elsewhere raises it. */
  readonly about?: ComplaintAbout;
  readonly always?: boolean;
}) {
  const allowed = useAccess().canCall("pageComplaints");
  const list = complaintsList(filter);
  const first = useAtomValue(
    queryIf(allowed, () => firstPageAtom(list.tag, list.payload, list.options)),
  );
  const none = !AsyncResult.isSuccess(first) || !first.value?.rows.length;
  if (!allowed || (none && !always)) return null;
  return (
    <Section
      title="Complaints"
      description="What the customer was unhappy with, and what was done about it"
      actions={about && <RaiseComplaintButton about={about} size="sm" />}
    >
      <PagedView query={list} noun="complaints" auto={false}>
        {(rows) => <ComplaintList complaints={rows} empty="No complaints." />}
      </PagedView>
    </Section>
  );
}
