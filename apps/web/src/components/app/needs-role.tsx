import { type Permission, roleLabelsWith } from "@rl-one/domain";
import { LockIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** "Purchasing, Warehouse / Shipping, Manager or Admin": the roles that hold `permission`. */
export const whoCan = (permission: Permission): string => {
  const labels = roleLabelsWith(permission);
  return labels.length <= 1
    ? (labels[0] ?? "an admin")
    : `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
};

/**
 * Says who may do something, where its button would be for someone who may not, so a person
 * looking for it learns it exists and whom to ask: "Adjusting stock needs Purchasing or Admin."
 */
export function NeedsRole({
  what,
  permission,
  className,
}: {
  /** What needs the role, at the start of a sentence: "Adjusting stock". */
  readonly what: string;
  readonly permission: Permission;
  readonly className?: string;
}) {
  return (
    <p className={cn("text-muted-foreground flex items-center gap-1.5 text-sm", className)}>
      <LockIcon className="size-3.5 shrink-0" aria-hidden />
      <span>
        {what} needs {whoCan(permission)}.
      </span>
    </p>
  );
}
