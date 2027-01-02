import { type SpecSample, sampleSubject } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { MoreHorizontalIcon } from "lucide-react";
import type { Column } from "@/components/data-table";
import { JobLink, SpecLink, WhenOpen } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { date } from "@/lib/format";
import { RecordReplyButton } from "./sample-dialogs";
import {
  MakeSampleButton,
  SampleMakingBadge,
  sampleMakingLabel,
  sampleProgress,
} from "./sample-job";

/** The columns the samples list and an item's Samples tab share: one fact in each. */

type SampleColumn = Column<SpecSample>;

const statusLabel = { pending: "Pending", approved: "Approved", rejected: "Rejected" } as const;

/** What it is a sample of: the item, or the quote that is no item yet. */
export const sampleOfColumn: SampleColumn = {
  header: "Item",
  cell: (s) =>
    s.specNo !== null && s.versionNo !== null ? (
      <SpecLink specNo={s.specNo} versionNo={s.versionNo} />
    ) : s.quoteNo !== null ? (
      <WhenOpen
        to="/quotes/$quoteNo"
        otherwise={<span className="whitespace-nowrap">Quote {s.quoteReference}</span>}
      >
        <Link
          to="/quotes/$quoteNo"
          params={{ quoteNo: String(s.quoteNo) }}
          className="whitespace-nowrap underline-offset-4 hover:underline"
        >
          Quote {s.quoteReference}
        </Link>
      </WhenOpen>
    ) : (
      "—"
    ),
  sort: (s) => sampleSubject(s),
};

/** The customer's answer. */
export const sampleStatusColumn: SampleColumn = {
  header: "Status",
  cell: (s) => <StatusBadge status={s.status} />,
  sort: (s) => statusLabel[s.status],
};

/** Where its making is: `priority` is how readily that is left out, before its job and progress. */
export const sampleMakingColumns = (priority: 0 | 1): ReadonlyArray<SampleColumn> => {
  return [
    {
      header: "Making",
      priority,
      cell: (s) => (s.making === null ? "—" : <SampleMakingBadge making={s.making} />),
      sort: (s) => (s.making === null ? null : sampleMakingLabel[s.making]),
    },
    {
      header: "Job",
      priority: 1,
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

const sentColumns: ReadonlyArray<SampleColumn> = [
  {
    header: "Sent",
    priority: 2,
    cell: (s) => date(s.sentOn),
    sort: (s) => s.sentOn,
  },
  {
    header: "Sent by",
    priority: 3,
    cell: (s) => (
      <OneLine className="max-w-48">
        {[s.sentVia, s.sentReference].filter(Boolean).join(" · ")}
      </OneLine>
    ),
    sort: (s) => s.sentVia,
    csv: [
      { header: "Sent by", value: (s) => s.sentVia },
      { header: "Tracking number", value: (s) => s.sentReference },
    ],
  },
];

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

/** What the user may do with the samples listed: each left out when they may not. */
export interface SampleActionsFor {
  readonly onEdit: ((sample: SpecSample) => void) | undefined;
  readonly onReply: ((sample: SpecSample) => void) | undefined;
  readonly onSend: ((sample: SpecSample) => void) | undefined;
  /** The user may raise the job that makes a sample. */
  readonly canMake: boolean;
}

const smallButton = "h-7 compact:h-6 compact:px-2 compact:text-xs";

/** Nobody has raised its job yet, and this user may not: the row says who does. */
const waitsForOffice = (s: SpecSample, canMake: boolean) =>
  !canMake && s.making === "to_make" && s.specNo !== null && s.status === "pending";

/** One waiting for a reply, unless its job is still making it; it need not be made on a job. */
const canBeSent = (s: SpecSample) =>
  s.sentOn === null && s.making !== "being_made" && s.status === "pending";

/**
 * What there is to do with it next, side by side: make it or send it, and record the reply. The
 * less used are in the menu after them (Mark sent while it is still to make, Change, Correct
 * sending), so that its quantity and due date fit beside them on a laptop; on a phone the buttons
 * stack, so none is off the edge. Each shows only when the user may.
 */
function SampleActions({
  sample,
  onEdit,
  onReply,
  onSend,
  canMake,
}: SampleActionsFor & { readonly sample: SpecSample }) {
  const name = `sample ${sample.sampleNo} of ${sampleSubject(sample)}`;
  const pending = sample.status === "pending";
  const mayChange = pending && onEdit !== undefined;
  const mayCorrect = sample.sentOn !== null && onSend !== undefined;
  const mayMake = sample.making === "to_make" && sample.specNo !== null && canMake;
  const maySend = onSend !== undefined && canBeSent(sample);
  return (
    <div className="flex items-center justify-end gap-1 max-md:flex-col max-md:items-end">
      {mayMake && <MakeSampleButton sample={sample} />}
      {waitsForOffice(sample, canMake) && (
        <span
          className="text-muted-foreground text-xs whitespace-nowrap"
          title="Whoever may ask for samples (Sales, Estimating) presses Make sample; the job then shows in Production"
        >
          Sales raises its job
        </span>
      )}
      {maySend && !mayMake && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={smallButton}
          onClick={() => onSend(sample)}
          aria-label={`Mark ${name} as sent`}
        >
          Mark sent
        </Button>
      )}
      {sample.sentOn !== null && (
        <Button asChild variant="outline" size="sm" className={smallButton}>
          <Link
            to="/samples/$id/packing-slip"
            params={{ id: String(sample.id) }}
            aria-label={`Packing slip for ${name}`}
          >
            Packing slip
          </Link>
        </Button>
      )}
      {pending && onReply && <RecordReplyButton sample={sample} onClick={onReply} />}
      {(mayChange || mayCorrect || (maySend && mayMake)) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground size-7 compact:size-6"
              aria-label={`More for ${name}`}
            >
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {maySend && mayMake && (
              <DropdownMenuItem onSelect={() => onSend(sample)}>Mark sent</DropdownMenuItem>
            )}
            {mayChange && (
              <DropdownMenuItem onSelect={() => onEdit(sample)}>Change</DropdownMenuItem>
            )}
            {mayCorrect && (
              <DropdownMenuItem onSelect={() => onSend(sample)}>Correct sending</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/**
 * The last columns: when each was sent and the customer's reply, once any sample listed has
 * one, and the buttons while any has something to do. They come last so that the sorted column
 * keeps its place when they appear.
 */
export const sampleReplyColumns = (
  rows: ReadonlyArray<SpecSample>,
  actions: SampleActionsFor,
): ReadonlyArray<SampleColumn> => [
  ...(rows.some((s) => s.sentOn !== null) ? sentColumns : []),
  ...(rows.some((s) => s.status !== "pending") ? repliedColumns : []),
  ...(rows.some(
    (s) =>
      s.sentOn !== null ||
      (actions.onSend && canBeSent(s)) ||
      waitsForOffice(s, actions.canMake) ||
      ((actions.onEdit || actions.onReply || actions.canMake) && s.status === "pending"),
  )
    ? [
        {
          header: <span className="sr-only">Actions</span>,
          cell: (s: SpecSample) => <SampleActions sample={s} {...actions} />,
          className: "w-0 text-right",
        },
      ]
    : []),
];
