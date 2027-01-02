import { useAtomValue } from "@effect/atom-react";
import {
  FLOOR_PROBLEM_TYPE_HINTS,
  FLOOR_PROBLEM_TYPE_LABELS,
  type FloorProblemRecipients,
  OUTSIDE_ROLES,
  ROLE_DEFINITIONS,
  ROLES,
  type Role,
  type FloorProblemSettings as Settings,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import { Section } from "@/components/page";
import { describeFailure } from "@/components/production/status";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { MachineSwitches } from "@/components/setup/machine-switches";
import { StaffInput } from "@/components/staff-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { useSave } from "@/lib/use-save";
import { staffDirectoryAtom } from "@/rpc/access";
import {
  floorProblemKeys,
  floorProblemSettingsAtom,
  setFloorProblemRecipientsAtom,
  setFloorProblemsOnAtom,
} from "@/rpc/floor-problems";

/**
 * Which tablets show the Problem button, and who each kind of problem alerts (docs/floor-
 * problems.md).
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
            <MachineSwitches
              rows={settings.machines}
              canEdit={canCall("setFloorProblemsOn")}
              atom={setFloorProblemsOnAtom}
              refetch={floorProblemKeys}
              label="Machines that take problem reports"
              idPrefix="floor-problems"
            />
            <Recipients settings={settings} canEdit={canCall("setFloorProblemRecipients")} />
          </div>
        )}
      </QueryView>
    </Section>
  );
}

/** "ZZ Buyer, Purchasing (role)"; "Managers (nobody set)". */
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
  const close = () => setEditing(null);
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">Who is alerted</h3>
      <Table data-own-order="" aria-label="Who each kind of problem alerts">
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
      <DialogFor on={editing} onClose={close} className="sm:max-w-lg">
        {(recipients) => <RecipientsForm recipients={recipients} onDone={close} />}
      </DialogFor>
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
  const save = useSave(setFloorProblemRecipientsAtom, floorProblemKeys, describeFailure);
  const staff = AsyncResult.getOrElse(useAtomValue(staffDirectoryAtom), () => []);
  const [people, setPeople] = useState(recipients.people.map((p) => p.email));
  const [roles, setRoles] = useState<ReadonlyArray<Role>>(recipients.roles);
  const [typed, setTyped] = useState("");
  const label = FLOOR_PROBLEM_TYPE_LABELS[recipients.type];
  const nameOf = (email: string) =>
    staff.find((s) => s.email.toLowerCase() === email)?.name ||
    recipients.people.find((p) => p.email.toLowerCase() === email)?.name ||
    email;

  const pending = typed.trim().toLowerCase();
  const withTyped = pending && !people.includes(pending) ? [...people, pending] : people;
  const add = () => {
    setPeople(withTyped);
    setTyped("");
  };

  const submit = async () => {
    if (await save.run({ type: recipients.type, emails: withTyped, roles })) onDone();
  };

  return (
    <>
      <DialogHead title={<>{label} problems</>}>
        Who is alerted when a tablet reports a {label.toLowerCase()} problem. With nobody set,
        everyone with the Admin, Manager or Production / Planning role is.
      </DialogHead>
      <Refusal message={save.error} plain />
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
      <DialogButtons
        onCancel={onDone}
        locked={save.busy}
        save="Save"
        disabled={save.busy}
        onSave={submit}
      />
    </>
  );
}
