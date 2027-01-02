import type { CrmTask, StaffDirectoryEntry } from "@rl-one/domain";
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

/**
 * As the server picks them (`moveFollowUps`). `to` is null when no member of staff is the new rep.
 */
export const followUpsToMove = (input: {
  readonly tasks: ReadonlyArray<Pick<CrmTask, "assignedTo" | "completedAt" | "quoteNo">>;
  readonly staff: ReadonlyArray<StaffDirectoryEntry>;
  readonly oldRep: string | null;
  readonly newRep: string | null;
}): { readonly count: number; readonly to: string | null } => {
  const { tasks, staff, oldRep, newRep } = input;
  if (newRep === null || newRep === oldRep) return { count: 0, to: null };
  const rep = staff.find((s) => s.repCode === newRep);
  const email = (s: string | null | undefined) => s?.trim().toLowerCase() ?? "";
  const old = new Set(
    staff.filter((s) => oldRep !== null && s.repCode === oldRep).map((s) => email(s.email)),
  );
  const moving = tasks.filter(
    (t) =>
      t.completedAt === null &&
      (rep === undefined || email(t.assignedTo) !== email(rep.email)) &&
      (t.quoteNo !== null || old.has(email(t.assignedTo))),
  );
  return { count: moving.length, to: rep ? rep.name || rep.email : null };
};

export function MoveFollowUps({
  count,
  to,
  checked,
  onChange,
}: {
  readonly count: number;
  readonly to: string | null;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  if (count === 0) return null;
  const what = `${count} open follow-up${count === 1 ? "" : "s"}`;
  if (to === null) {
    return (
      <p className="text-muted-foreground text-xs">
        {what} on this account {count === 1 ? "stays" : "stay"} with whoever has{" "}
        {count === 1 ? "it" : "them"}: no member of staff is set as the new rep (Setup › Users and
        roles).
      </p>
    );
  }
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        className="mt-0.5"
      />
      <Label htmlFor={id} className="text-sm font-normal">
        Move {what} to {to}
      </Label>
    </div>
  );
}
