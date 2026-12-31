import type { QuoteEvent, QuoteEventAction } from "@rl-one/domain";
import {
  CheckCircle2Icon,
  CopyIcon,
  FileCheck2Icon,
  FilePlus2Icon,
  PencilIcon,
  ReceiptIcon,
  RotateCcwIcon,
  RulerIcon,
  SendIcon,
  ShapesIcon,
  SparklesIcon,
  ThumbsDownIcon,
  TrophyIcon,
  Undo2Icon,
  XCircleIcon,
} from "lucide-react";
import type { ComponentType } from "react";
import type { Tone } from "@/components/app/page";
import { dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Who did what to a quote, newest first. OWNER: quote workflow web agent. */
export interface QuoteTimelineProps {
  readonly events: ReadonlyArray<QuoteEvent>;
}

interface ActionLook {
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
  readonly tone: Tone;
}

export const QUOTE_EVENT_LABELS: Record<QuoteEventAction, ActionLook> = {
  created: { label: "Created", icon: FilePlus2Icon, tone: "neutral" },
  submitted: { label: "Submitted for approval", icon: SendIcon, tone: "info" },
  withdrawn: { label: "Withdrawn from approval", icon: Undo2Icon, tone: "neutral" },
  approved: { label: "Approved", icon: CheckCircle2Icon, tone: "success" },
  changes: { label: "Sent back with comments", icon: Undo2Icon, tone: "warning" },
  rejected: { label: "Rejected", icon: XCircleIcon, tone: "critical" },
  approval_taken_back: { label: "Approval taken back", icon: Undo2Icon, tone: "warning" },
  edited_after_approval: { label: "Changed after approval", icon: PencilIcon, tone: "warning" },
  sent: { label: "Sent", icon: SendIcon, tone: "info" },
  won: { label: "Won", icon: TrophyIcon, tone: "success" },
  lost: { label: "Lost", icon: ThumbsDownIcon, tone: "critical" },
  reopened: { label: "Back to draft", icon: RotateCcwIcon, tone: "neutral" },
  converted: { label: "Converted to an item", icon: FileCheck2Icon, tone: "success" },
  duplicated: { label: "Copied", icon: CopyIcon, tone: "neutral" },
  requoted: { label: "Requoted", icon: CopyIcon, tone: "info" },
  ai_reviewed: { label: "AI conversion checked", icon: SparklesIcon, tone: "success" },
  sheet_size: { label: "Sheet size changed", icon: RulerIcon, tone: "warning" },
  type_changed: { label: "Quote type changed", icon: ShapesIcon, tone: "info" },
  tooling_paid: { label: "Tooling already paid", icon: ReceiptIcon, tone: "info" },
  tooling_billed_again: { label: "Tooling billed again", icon: ReceiptIcon, tone: "warning" },
};

const toneDot: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-info-soft text-info-ink",
  success: "bg-success-soft text-success-ink",
  warning: "bg-warning-soft text-warning-ink",
  serious: "bg-serious-soft text-serious-ink",
  critical: "bg-critical-soft text-critical-ink",
  brand: "bg-brand-soft text-foreground",
};

export function QuoteTimeline({ events }: QuoteTimelineProps) {
  if (events.length === 0) {
    return <p className="text-muted-foreground text-sm">Nothing has happened to this quote yet.</p>;
  }
  const sorted = [...events].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
  );
  return (
    <ol className="relative space-y-4">
      {sorted.map((e, i) => {
        const look = QUOTE_EVENT_LABELS[e.action];
        const who = e.createdByName ?? e.createdBy ?? "RL One";
        return (
          <li key={e.id} className="relative flex gap-3">
            {i < sorted.length - 1 && (
              <span
                aria-hidden
                className="bg-border absolute top-8 bottom-[-1rem] left-[13px] w-px"
              />
            )}
            <span
              className={cn(
                "relative flex size-7 shrink-0 items-center justify-center rounded-full",
                toneDot[look.tone],
              )}
            >
              <look.icon className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-medium">{look.label}</span>
                <span className="text-muted-foreground">by {who}</span>
              </div>
              <time
                dateTime={e.createdAt.toISOString()}
                className="text-muted-foreground block text-xs"
              >
                {dateTime(e.createdAt)}
              </time>
              {e.note.trim() !== "" && (
                <p className="bg-muted mt-1.5 rounded-md px-3 py-2 text-sm whitespace-pre-wrap break-words">
                  {e.note}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
