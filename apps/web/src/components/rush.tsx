import { StatusBadge } from "@/components/app/page";

/** Marks a rush job or order line (docs/sales.md, "Rush"); nothing on every other one. */
export function RushBadge({ rush }: { readonly rush: boolean | undefined }) {
  return rush ? <StatusBadge tone="critical">Rush</StatusBadge> : null;
}

/** The same on a planning or delivery card, whose lines are too small for a badge. */
export function RushTag({ rush }: { readonly rush: boolean | undefined }) {
  return rush ? (
    <span
      data-rush=""
      className="bg-critical shrink-0 rounded px-1 text-[10px] font-bold tracking-wide text-white uppercase"
    >
      Rush
    </span>
  ) : null;
}
