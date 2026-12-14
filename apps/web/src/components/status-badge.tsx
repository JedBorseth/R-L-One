import { Badge } from "@/components/ui/badge";
import { label } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Statuses across the contract, by how they read: done, in hand, waiting, stopped. */
const tones: Record<string, string> = {
  // done / good
  complete: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  live: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  posted: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  confirmed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  clear: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  completed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  // in hand
  open: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100",
  in_progress: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100",
  counting: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100",
  part_received: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100",
  printed: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100",
  issued: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100",
  // waiting
  pending: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  unapproved: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  refer: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  pro_forma: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  limit_exceeded: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  prospect: "bg-violet-100 text-violet-900 dark:bg-violet-900/40 dark:text-violet-100",
  // stopped
  cancelled: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  void: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  dead: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  rejected: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100",
  on_stop: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100",
  new_or_closed: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  inactive: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

/** A status value from the contract as a coloured badge ("in_progress" → "In progress"). */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge variant="secondary" className={cn("font-normal", tones[status], className)}>
      {label(status)}
    </Badge>
  );
}
