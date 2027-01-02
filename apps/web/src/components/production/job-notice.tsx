import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

const tones = {
  info: "bg-info-soft text-info-ink",
  warning: "bg-warning-soft text-warning-ink",
  critical: "bg-critical-soft text-critical-ink",
  muted: "bg-muted text-muted-foreground",
};

/** A coloured line at the top of a job's page: an icon, what it says, and its button. */
export function JobNotice({
  tone = "info",
  icon: Icon,
  wrap = true,
  action,
  children,
  ...div
}: {
  readonly tone?: keyof typeof tones;
  readonly icon: LucideIcon;
  readonly wrap?: boolean;
  readonly action?: ReactNode;
} & Omit<ComponentProps<"div">, "className">) {
  return (
    <div
      role="status"
      className={cn(
        tones[tone],
        wrap ? "flex flex-wrap" : "flex",
        "items-center gap-3 rounded-xl px-4 py-3 text-sm",
      )}
      {...div}
    >
      <Icon className="size-4 shrink-0" />
      <span className="flex-1">{children}</span>
      {action}
    </div>
  );
}
