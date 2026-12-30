import type { SpecSample } from "@rl-one/domain";
import type { Column } from "@/components/data-table";
import { JobLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { StatusBadge } from "@/components/status-badge";
import { date } from "@/lib/format";
import { PendingSampleActions } from "./sample-dialogs";
import {
  MakeSampleButton,
  SampleMakingBadge,
  sampleMakingLabel,
  sampleProgress,
} from "./sample-job";

/** The columns the samples list and an item's Samples panel share: one fact in each. */

type SampleColumn = Column<SpecSample>;

const statusLabel = { pending: "Pending", approved: "Approved", rejected: "Rejected" } as const;

/** The customer's answer, whether it is made, and the job making it. */
export const sampleStatusColumn: SampleColumn = {
  header: "Status",
  cell: (s) => <StatusBadge status={s.status} />,
  sort: (s) => statusLabel[s.status],
};

export const sampleMakingColumns = (priority?: 1 | 2 | 3): ReadonlyArray<SampleColumn> => {
  const spare = priority === undefined ? {} : { priority };
  return [
    {
      header: "Making",
      ...spare,
      cell: (s) => (s.making === null ? "—" : <SampleMakingBadge making={s.making} />),
      sort: (s) => (s.making === null ? null : sampleMakingLabel[s.making]),
    },
    {
      header: "Job",
      ...spare,
      cell: (s) => (s.job === null ? "—" : <JobLink woNo={s.job.woNo} />),
      sort: (s) => s.job?.woNo,
    },
    {
      header: "Progress",
      priority: 1,
      cell: (s) =>
        s.job === null ? (
          "—"
        ) : (
          <span data-whole="" className="tabular">
            {sampleProgress(s.job)}
          </span>
        ),
      csv: (s) => (s.job === null ? null : sampleProgress(s.job)),
    },
  ];
};

// Who asked and who replied are blank for staff without contacts.view.
export const sampleRequestedColumns = (priority: 2 | 3): ReadonlyArray<SampleColumn> => [
  {
    header: "Requested",
    priority,
    cell: (s) => date(s.requestedOn),
    sort: (s) => s.requestedOn,
  },
  {
    header: "Requested by",
    priority,
    cell: (s) => <OneLine className="max-w-32">{s.requestedBy}</OneLine>,
    sort: (s) => s.requestedBy,
  },
];

export const sampleNotesColumn: SampleColumn = {
  header: "Notes",
  cell: (s) => <OneLine fill>{s.notes}</OneLine>,
  csv: (s) => s.notes,
  className: fillColumn,
};

const repliedColumns: ReadonlyArray<SampleColumn> = [
  {
    header: "Replied",
    priority: 2,
    cell: (s) => date(s.repliedOn),
    sort: (s) => s.repliedOn,
  },
  {
    header: "Replied by",
    priority: 2,
    cell: (s) => <OneLine className="max-w-32">{s.repliedBy}</OneLine>,
    sort: (s) => s.repliedBy,
  },
  {
    header: "Reply",
    priority: 1,
    cell: (s) =>
      s.status === "pending" ? (
        <span className="text-muted-foreground">Awaiting reply</span>
      ) : (
        <OneLine className="max-w-56">{s.replyNotes}</OneLine>
      ),
    csv: (s) => s.replyNotes,
  },
];

/** Make sample, Change and Record reply, side by side: each only when the user may. */
function SampleActions({
  sample,
  onEdit,
  onReply,
  canMake,
}: {
  readonly sample: SpecSample;
  readonly onEdit: ((sample: SpecSample) => void) | undefined;
  readonly onReply: ((sample: SpecSample) => void) | undefined;
  readonly canMake: boolean;
}) {
  return (
    <div className="flex justify-end gap-1">
      {sample.making !== null && sample.job === null && canMake && (
        <MakeSampleButton sample={sample} />
      )}
      {sample.status === "pending" && (
        <PendingSampleActions sample={sample} onEdit={onEdit} onReply={onReply} />
      )}
    </div>
  );
}

/**
 * The last columns: the customer's reply once any sample listed has one, and the buttons while
 * any is pending. They come last so that the sorted column keeps its place when they appear.
 */
export const sampleReplyColumns = (
  rows: ReadonlyArray<SpecSample>,
  /** Omitted for users who can't change requests or record replies. */
  onEdit: ((sample: SpecSample) => void) | undefined,
  onReply: ((sample: SpecSample) => void) | undefined,
  /** The user may raise the job that makes a sample. */
  canMake: boolean,
): ReadonlyArray<SampleColumn> => [
  ...(rows.some((s) => s.status !== "pending") ? repliedColumns : []),
  ...((onEdit || onReply || canMake) && rows.some((s) => s.status === "pending")
    ? [
        {
          header: <span className="sr-only">Actions</span>,
          cell: (s: SpecSample) => (
            <SampleActions sample={s} onEdit={onEdit} onReply={onReply} canMake={canMake} />
          ),
          className: "w-0 text-right",
        },
      ]
    : []),
];
