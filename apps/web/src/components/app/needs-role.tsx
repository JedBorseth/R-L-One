import type { Permission } from "@rl-one/domain";
import { LockIcon } from "lucide-react";
import { whoCan } from "@/lib/who-can";

/**
 * Says which roles can do something, where its button would be for someone who can't: "Adjusting
 * stock needs Purchasing, Warehouse / Shipping, Manager or Admin."
 */
export function NeedsRole({
  what,
  permission,
}: {
  readonly what: string;
  readonly permission: Permission;
}) {
  return (
    <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
      <LockIcon className="size-3.5 shrink-0" aria-hidden />
      {what} needs {whoCan(permission)}.
    </p>
  );
}
