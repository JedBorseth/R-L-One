import {
  COMPLAINT_STATUS_LABELS,
  DELIVERY_OUTCOME_LABELS,
  DESIGN_REQUEST_STATUS_LABELS,
  QUOTE_REQUEST_STATUS_LABELS,
  TRIP_STATUS_LABELS,
} from "@rl-one/domain";
import { StatusBadge as Badge, type Tone } from "@/components/app/page";
import { accountTypeMeta, creditStatusMeta } from "@/components/customers/customer-meta";
import {
  despatchStatusLabels,
  despatchStatusTones,
  draftStatusLabels,
  draftStatusTones,
} from "@/components/despatch/model";
import { statusMeta as invoiceStatusMeta } from "@/components/invoices/invoice-meta";
import { orderStatusLabel, statusTone as orderStatusTone } from "@/components/orders/order-status";
import { worksOrderStatusLabel, worksOrderStatusTone } from "@/components/production/status";
import { lineStatus as poLineStatus } from "@/components/purchasing/po-meta";
import { quoteStatusLabel, quoteStatusTone } from "@/components/quotes/quote-status";
import { specStatusLabel, specStatusTone } from "@/components/specs/spec-format";
import { label } from "@/lib/format";
import { cn } from "@/lib/utils";

interface Meta {
  readonly label: string;
  readonly tone: Tone;
}

const fromLabels = <K extends string>(
  labels: Record<K, string>,
  tones: Record<K, Tone>,
): Record<K, Meta> =>
  Object.fromEntries(
    (Object.keys(labels) as Array<K>).map((k) => [k, { label: labels[k], tone: tones[k] }]),
  ) as Record<K, Meta>;

/**
 * The kinds of record whose statuses share words ("pending", "cancelled", "approved") but not
 * meaning. Each takes its words and tones from the metadata its own screens use, so a status
 * reads and looks the same everywhere.
 */
const kinds = {
  invoice: invoiceStatusMeta,
  despatch: fromLabels(despatchStatusLabels, despatchStatusTones),
  draftDespatch: fromLabels(draftStatusLabels, draftStatusTones),
  order: fromLabels(orderStatusLabel, orderStatusTone),
  purchaseOrderLine: poLineStatus,
  spec: fromLabels(specStatusLabel, specStatusTone),
  job: fromLabels(worksOrderStatusLabel, worksOrderStatusTone),
  quote: fromLabels(quoteStatusLabel, quoteStatusTone),
  customer: { ...creditStatusMeta, ...accountTypeMeta },
  delivery: fromLabels(DELIVERY_OUTCOME_LABELS, {
    delivered: "success",
    short: "warning",
    damaged: "warning",
    refused: "critical",
    not_delivered: "warning",
  }),
  complaint: fromLabels(COMPLAINT_STATUS_LABELS, { open: "warning", closed: "success" }),
  quoteRequest: fromLabels(QUOTE_REQUEST_STATUS_LABELS, {
    new: "warning",
    quoting: "info",
    quoted: "success",
    closed: "neutral",
  }),
  designRequest: fromLabels(DESIGN_REQUEST_STATUS_LABELS, {
    new: "warning",
    in_progress: "info",
    on_hold: "critical",
    review: "warning",
    done: "success",
    cancelled: "neutral",
  }),
  trip: fromLabels(TRIP_STATUS_LABELS, { planned: "warning", dispatched: "info", done: "success" }),
  customerRequest: {
    new: { label: "New", tone: "warning" },
    accepted: { label: "Accepted", tone: "success" },
    declined: { label: "Declined", tone: "neutral" },
  },
} satisfies Record<string, Record<string, Meta>>;

export type StatusKind = keyof typeof kinds;

/**
 * Statuses that mean one thing whatever record they belong to, plus the generic words the
 * setup tables pass ("live", "inactive"). By how they read: done, in hand, waiting, stopped.
 */
const generic: Record<string, Tone> = {
  complete: "success",
  completed: "success",
  approved: "success",
  live: "success",
  active: "success",
  posted: "success",
  confirmed: "success",
  clear: "success",
  open: "info",
  in_progress: "info",
  counting: "info",
  issued: "info",
  recorded: "info",
  printed: "info",
  part_received: "brand",
  prospect: "brand",
  pending: "warning",
  unapproved: "warning",
  refer: "warning",
  pro_forma: "warning",
  limit_exceeded: "warning",
  rejected: "critical",
  on_stop: "critical",
  cancelled: "neutral",
  void: "neutral",
  dead: "neutral",
  disabled: "neutral",
  inactive: "neutral",
  new_or_closed: "neutral",
  good: "success",
  worn: "warning",
  damaged: "critical",
  retired: "neutral",
};

const metaFor = (status: string, kind: StatusKind | undefined): Meta => {
  const byKind = kind ? (kinds[kind] as Record<string, Meta>)[status] : undefined;
  return byKind ?? { label: label(status), tone: generic[status] ?? "neutral" };
};

/** The badge's words alone, for a CSV file. */
export const statusText = (status: string, kind?: StatusKind) => metaFor(status, kind).label;

/**
 * A status value from the contract as the dot-plus-label badge ("in_progress" → "In
 * progress"). Pass `kind` when the word alone is ambiguous (an invoice's "pending" is "To
 * issue"; a spec's "approved" is not yet live).
 */
export function StatusBadge({
  status,
  kind,
  className,
}: {
  status: string;
  kind?: StatusKind | undefined;
  className?: string;
}) {
  const meta = metaFor(status, kind);
  return (
    <Badge tone={meta.tone} className={cn(className)}>
      {meta.label}
    </Badge>
  );
}
