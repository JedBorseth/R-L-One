import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  FLOOR_PROBLEM_TYPE_HINTS,
  FLOOR_PROBLEM_TYPE_LABELS,
  type FloorProblemMachine,
  type FloorProblemRecipients,
  OUTSIDE_ROLES,
  ROLE_DEFINITIONS,
  ROLES,
  type Role,
  type FloorProblemSettings as Settings,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { Section } from "@/components/page";
import { describeFailure } from "@/components/production/status";
import { QueryView } from "@/components/query-view";
import { StaffInput } from "@/components/staff-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { staffDirectoryAtom } from "@/rpc/access";
import {
  floorProblemKeys,
  floorProblemSettingsAtom,
  setFloorProblemRecipientsAtom,
  setFloorProblemsOnAtom,
} from "@/rpc/floor-problems";

/**
 * Problems from the shop floor (docs/floor-problems.md): which machines' tablets show the
 * Problem button, off everywhere until a manager turns a planning line on, and who each kind of
 * problem alerts: people, roles, or both. With nobody set for a kind, the Admin,
 * Manager and Production roles are alerted.
 */
export function FloorProblemSettings() {
  const { canCall } = useAccess();
  if (!canCall("floorProblemSettings")) return null;
  return (
    <Section
      title="Problems from the shop floor"
      description="Turn on a machine to give its tablet the Problem button. Each kind of problem alerts the people set below, on the bell."
    >
      <QueryView atom={floorProblemSettingsAtom}>
        {(settings) => (
          <div className="space-y-6">
            <Lines rows={settings.machines} canEdit={canCall("setFloorProblemsOn")} />
            <Recipients settings={settings} canEdit={canCall("setFloorProblemRecipients")} />
          </div>
        )}
      </QueryView>
    </Section>
  );
}

function Lines({
  rows,
  canEdit,
}: {
  readonly rows: ReadonlyArray<FloorProblemMachine>;
  readonly canEdit: boolean;
}) {
  const set = useAtomSet(setFloorProblemsOnAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (rows.length === 0) return <p className="text-muted-foreground text-sm">No machines yet.</p>;
  return (
    <div className="space-y-2">
      {error && (
        <p role="alert" className="text-critical-ink text-sm">
          {error}
        </p>
      )}
      <ul
        aria-label="Machines that take problem reports"
        className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3"
      >
        {rows.map((m) => {
          const id = `floor-problems-${m.machineCode}`;
          return (
            <li key={m.machineCode} className="flex items-center gap-3 py-1.5 text-sm">
              <Switch
                id={id}
                checked={m.on}
                disabled={!canEdit || busy !== null}
                onCheckedChange={async (on) => {
                  setBusy(m.machineCode);
                  setError(null);
                  const exit = await set({
                    payload: { machineCode: m.machineCode, on },
                    reactivityKeys: floorProblemKeys,
                  });
                  setBusy(null);
                  if (!Exit.isSuccess(exit)) setError(describeFailure(exit));
                }}
              />
              <label htmlFor={id} className="min-w-0 flex-1">
                <span className="font-mono">{m.machineCode}</span>{" "}
                <span className="text-muted-foreground">{m.description}</span>
                {m.on && m.turnedOnAt && (
                  <span className="text-muted-foreground block text-xs">
                    On since {formatDate(m.turnedOnAt)}
                    {m.turnedOnByName && <> · {m.turnedOnByName}</>}
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** "ZZ Buyer, Purchasing / Stores (role)"; "Managers (nobody set)". */
const whoText = (r: FloorProblemRecipients) => {
  const names = [
    ...r.people.map((p) => p.name),
    ...r.roles.map((role) => `${ROLE_DEFINITIONS[role].label} (role)`),
  ];
  return names.length === 0 ? "Managers (nobody set)" : names.join(", ");
};

function Recipients({
  settings,
  canEdit,
}: {
  readonly settings: Settings;
  readonly canEdit: boolean;
}) {
  const [editing, setEditing] = useState<FloorProblemRecipients | null>(null);
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">Who is alerted</h3>
      <Table aria-label="Who each kind of problem alerts">
        <TableHeader>
          <TableRow>
            <TableHead>Problem</TableHead>
            <TableHead>For example</TableHead>
            <TableHead>Who is alerted</TableHead>
            {canEdit && <TableHead className="w-24" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {settings.recipients.map((r) => (
            <TableRow key={r.type}>
              <TableCell className="font-medium">{FLOOR_PROBLEM_TYPE_LABELS[r.type]}</TableCell>
              <TableCell className="text-muted-foreground">
                {FLOOR_PROBLEM_TYPE_HINTS[r.type]}
              </TableCell>
              <TableCell>{whoText(r)}</TableCell>
              {canEdit && (
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Change who ${FLOOR_PROBLEM_TYPE_LABELS[r.type]} alerts`}
                    onClick={() => setEditing(r)}
                  >
                    Change
                  </Button>
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          {editing && (
            <RecipientsForm
              key={editing.type}
              recipients={editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RecipientsForm({
  recipients,
  onDone,
}: {
  readonly recipients: FloorProblemRecipients;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setFloorProblemRecipientsAtom, { mode: "promiseExit" });
  const staff = AsyncResult.getOrElse(useAtomValue(staffDirectoryAtom), () => []);
  const [people, setPeople] = useState(recipients.people.map((p) => p.email));
  const [roles, setRoles] = useState<ReadonlyArray<Role>>(recipients.roles);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = FLOOR_PROBLEM_TYPE_LABELS[recipients.type];
  const nameOf = (email: string) =>
    staff.find((s) => s.email.toLowerCase() === email)?.name ||
    recipients.people.find((p) => p.email.toLowerCase() === email)?.name ||
    email;

  const add = () => {
    const email = typed.trim().toLowerCase();
    if (email === "" || people.includes(email)) return setTyped("");
    setPeople([...people, email]);
    setTyped("");
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    const pending = typed.trim().toLowerCase();
    const emails = pending && !people.includes(pending) ? [...people, pending] : people;
    const exit = await save({
      payload: { type: recipients.type, emails, roles },
      reactivityKeys: floorProblemKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) onDone();
    else setError(describeFailure(exit));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{label} problems</DialogTitle>
        <DialogDescription>
          Who is alerted when a tablet reports a {label.toLowerCase()} problem. With nobody set,
          everyone with the Admin, Manager or Production / Planning role is.
        </DialogDescription>
      </DialogHeader>
      {error && (
        <p role="alert" className="text-critical-ink text-sm">
          {error}
        </p>
      )}
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">People</legend>
        {people.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="People alerted">
            {people.map((email) => (
              <li
                key={email}
                className="bg-muted flex items-center gap-1 rounded-full py-0.5 pr-1 pl-3 text-sm"
              >
                {nameOf(email)}
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6 rounded-full"
                  aria-label={`Remove ${nameOf(email)}`}
                  onClick={() => setPeople(people.filter((p) => p !== email))}
                >
                  <XIcon className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <StaffInput
            fill="email"
            aria-label="Add a person"
            placeholder="Name or email"
            value={typed}
            exclude={people}
            onChange={setTyped}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
          />
          <Button variant="outline" onClick={add} disabled={typed.trim() === ""}>
            Add
          </Button>
        </div>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Everyone with the role</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ROLES.filter(
            (role) => role !== "driver" && role !== "readonly" && !OUTSIDE_ROLES.includes(role),
          ).map((role) => {
            const id = `problem-role-${role}`;
            return (
              <div key={role} className="flex items-center gap-2">
                <Checkbox
                  id={id}
                  checked={roles.includes(role)}
                  onCheckedChange={(checked) =>
                    setRoles(checked ? [...roles, role] : roles.filter((r) => r !== role))
                  }
                />
                <Label htmlFor={id} className="font-normal">
                  {ROLE_DEFINITIONS[role].label}
                </Label>
              </div>
            );
          })}
        </div>
      </fieldset>
      <DialogFooter>
        <Button variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={busy}>
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
