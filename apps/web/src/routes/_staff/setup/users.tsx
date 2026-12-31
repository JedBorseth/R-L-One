import { useAtomSet } from "@effect/atom-react";
import {
  type AccessAuditEntry,
  areOutsideRoles,
  type ExpectedStaff,
  isStaffEmail,
  OUTSIDE_ROLES,
  PERMISSION_LABELS,
  permissionsFor,
  ROLE_DEFINITIONS,
  ROLES,
  type Role,
  SignInEmail,
  STAFF_EMAIL_DOMAIN,
  type StaffMember,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, EyeIcon, HourglassIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { MoreRowsToCome } from "@/components/data-table/growing";
import { FilterBar, SearchFilter } from "@/components/filters";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StaffPreferencesDialog } from "@/components/setup/staff-preferences-dialog";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { setPreviewRole, useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import {
  accessAuditAtom,
  expectedStaffAtom,
  setExpectedStaffRolesMutation,
  setStaffDisabledMutation,
  setStaffRolesMutation,
  staffKey,
  staffMembersAtom,
} from "@/rpc/access";

export const Route = createFileRoute("/_staff/setup/users")({ component: UsersPage });

const roleLabel = (role: Role) => ROLE_DEFINITIONS[role].label;

/** The roles by name, as a list sorts them. */
const rolesText = (roles: ReadonlyArray<Role>) => roles.map(roleLabel).join(", ");

const RoleBadges = ({ roles }: { readonly roles: ReadonlyArray<Role> }) => (
  <OneLine fill className="min-w-24" text={rolesText(roles)}>
    {roles.map((role) => (
      <Badge key={role} variant="secondary" className="mr-1 font-normal">
        {roleLabel(role)}
      </Badge>
    ))}
  </OneLine>
);

const ErrorNote = ({ message }: { readonly message: string | null }) =>
  message && (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );

function UsersPage() {
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [toggling, setToggling] = useState<StaffMember | null>(null);
  const [preferring, setPreferring] = useState<StaffMember | null>(null);
  // `null`: closed; "new": adding someone; else the person being changed.
  const [expecting, setExpecting] = useState<ExpectedStaff | "new" | null>(null);
  const [search, setSearch] = useState("");
  const { user } = useAccess();

  return (
    <Page
      title="Users and roles"
      history="users"
      description="Everyone who has signed in with their Microsoft 365 account. A new user can't open anything until they have a role; their roles' permissions add up."
    >
      <RolesDialog member={editing} onClose={() => setEditing(null)} />
      <DisableDialog member={toggling} onClose={() => setToggling(null)} />
      <StaffPreferencesDialog
        member={preferring}
        isSelf={preferring?.id === user.id}
        onClose={() => setPreferring(null)}
      />
      <ExpectedStaffDialog person={expecting} onClose={() => setExpecting(null)} />
      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="roles">Roles</TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        <TabsContent value="users" className="mt-4 space-y-4">
          <Section
            title="Add someone new"
            description={`Nobody is made an account here: each person signs in to RL One with their own work Microsoft account (@${STAFF_EMAIL_DOMAIN}). Do either of these first.`}
            actions={
              <Button size="sm" onClick={() => setExpecting("new")}>
                <PlusIcon /> Add someone
              </Button>
            }
          >
            <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
              <li>
                Press Add someone and give them their roles now. They get in the first time they
                sign in.
              </li>
              <li>
                Or ask them to sign in. They show in the list below, waiting: press Give a role.
              </li>
            </ul>
          </Section>
          <FilterBar frozen={false}>
            <SearchFilter
              label="Search"
              placeholder="Name, email or role"
              value={search}
              onChange={setSearch}
            />
          </FilterBar>
          <QueryView atom={staffMembersAtom}>
            {(members) => (
              <UsersTable
                members={members}
                search={search}
                onEdit={setEditing}
                onToggle={setToggling}
                onPreferences={setPreferring}
              />
            )}
          </QueryView>
          <ExpectedStaffSection search={search} onEdit={setExpecting} />
        </TabsContent>
        <TabsContent value="roles" className="mt-4">
          <RolesReference />
        </TabsContent>
        <TabsContent value="activity" className="mt-4">
          <Section
            title="Activity"
            description="Every role given or taken away, and every account disabled or enabled."
          >
            <QueryView atom={accessAuditAtom}>
              {(entries) => <AuditTable entries={entries} />}
            </QueryView>
          </Section>
        </TabsContent>
      </Tabs>
    </Page>
  );
}

/** Whether a person's name, email or roles hold every word searched for. */
const matches = (
  search: string,
  person: { readonly name?: string; readonly email: string; readonly roles: ReadonlyArray<Role> },
) => {
  const text = `${person.name ?? ""} ${person.email} ${rolesText(person.roles)}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
};

function UsersTable({
  members,
  search,
  onEdit,
  onToggle,
  onPreferences,
}: {
  readonly members: ReadonlyArray<StaffMember>;
  readonly search: string;
  readonly onEdit: (member: StaffMember) => void;
  readonly onToggle: (member: StaffMember) => void;
  readonly onPreferences: (member: StaffMember) => void;
}) {
  const { user } = useAccess();
  const pending = members.filter((m) => m.status === "pending").length;

  const columns: ReadonlyArray<Column<StaffMember>> = [
    {
      header: "Name",
      cell: (m) => (
        <span className="inline-flex items-center gap-2 font-medium">
          <OneLine className="max-w-40">{m.name}</OneLine>
          {m.id === user.id && (
            <Badge variant="outline" className="font-normal">
              You
            </Badge>
          )}
        </span>
      ),
      sort: (m) => m.name,
    },
    {
      header: "Email",
      cell: (m) => <OneLine className="max-w-52">{m.email}</OneLine>,
      sort: (m) => m.email,
    },
    {
      header: "Roles",
      className: fillColumn,
      cell: (m) =>
        m.roles.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <RoleBadges roles={m.roles} />
        ),
      sort: (m) => rolesText(m.roles),
    },
    {
      header: "Status",
      cell: (m) => <StatusBadge status={m.status === "active" ? "live" : m.status} />,
      sort: (m) => (m.status === "active" ? "live" : m.status),
    },
    {
      header: "Last seen",
      cell: (m) => (
        <span className="text-muted-foreground whitespace-nowrap">
          {m.lastSeenAt === null ? "Never" : dateTime(m.lastSeenAt)}
        </span>
      ),
      sort: (m) => m.lastSeenAt?.getTime(),
      priority: 3,
    },
    {
      header: "",
      className: "text-right",
      cell: (m) => (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onEdit(m)}
            aria-label={`Edit roles for ${m.email}`}
          >
            {m.status === "pending" ? "Give a role" : "Edit roles"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onPreferences(m)}
            aria-label={`Preferences for ${m.email}`}
          >
            Preferences
          </Button>
          {m.id !== user.id && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onToggle(m)}
              aria-label={`${m.status === "disabled" ? "Enable" : "Disable"} ${m.email}`}
            >
              {m.status === "disabled" ? "Enable" : "Disable"}
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {pending > 0 && (
        <div className="bg-warning-soft text-warning-ink flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm">
          <HourglassIcon className="size-4 shrink-0" />
          {pending === 1
            ? "1 person has signed in and is waiting for a role."
            : `${pending} people have signed in and are waiting for a role.`}
        </div>
      )}
      <Section title="Users">
        <DataTable
          rows={members.filter((m) => matches(search, m))}
          columns={columns}
          rowKey={(m) => m.id}
          onRowClick={onEdit}
          empty={
            members.length === 0
              ? "Nobody has signed in yet."
              : "Nobody who has signed in matches the search."
          }
        />
      </Section>
    </div>
  );
}

const sameRoles = (a: ReadonlyArray<Role>, b: ReadonlyArray<Role>) =>
  a.length === b.length && a.every((r) => b.includes(r));

function RolesDialog({
  member,
  onClose,
}: {
  readonly member: StaffMember | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={member !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-xl">
        {member && <RolesForm key={member.id} member={member} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function RolesForm({
  member,
  onDone,
}: {
  readonly member: StaffMember;
  readonly onDone: () => void;
}) {
  const setRoles = useAtomSet(setStaffRolesMutation, { mode: "promiseExit" });
  const [opened] = useState(member.roles);
  const [roles, setRolesState] = useState<ReadonlyArray<Role>>(opened);
  useDirtyDialog(!sameRoles(roles, opened));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setPending(true);
    setError(null);
    const exit = await setRoles({
      payload: { userId: member.id, roles, seen: opened },
      reactivityKeys: [staffKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Saved roles for ${member.name || member.email}`);
      onDone();
      return;
    }
    setError(describeExit(exit));
  };

  return (
    <div>
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Roles for {member.name || member.email}</DialogTitle>
        <DialogDescription>
          Tick every role they need. With none, they're back to waiting for access.
        </DialogDescription>
      </DialogHeader>
      <div className="relative grid max-h-[60vh] gap-5 overflow-y-auto px-6 py-5">
        <RolePicker roles={roles} onChange={setRolesState} outside={!isStaffEmail(member.email)} />
        <ErrorNote message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" onClick={save} disabled={pending}>
          Save roles
        </Button>
      </DialogFooter>
    </div>
  );
}

/**
 * Tick boxes for every role, and what the ticked ones allow in plain English. Someone
 * `outside` the company (an address that is not the company's) is offered the outside roles
 * only: the server refuses them any other.
 */
function RolePicker({
  roles,
  onChange,
  outside = false,
}: {
  readonly roles: ReadonlyArray<Role>;
  readonly onChange: (roles: ReadonlyArray<Role>) => void;
  readonly outside?: boolean;
}) {
  const granted = permissionsFor(roles);
  const toggle = (role: Role, on: boolean) =>
    onChange(ROLES.filter((r) => (r === role ? on : roles.includes(r))));
  const offered = outside ? ROLES.filter((r) => OUTSIDE_ROLES.includes(r)) : ROLES;
  return (
    <>
      {outside && (
        <p className="text-muted-foreground text-sm">
          This is not an @{STAFF_EMAIL_DOMAIN} address, so it can only be given a role meant for
          someone outside the company.
        </p>
      )}
      <fieldset className="grid gap-3">
        <legend className="sr-only">Roles</legend>
        {offered.map((role) => (
          <div key={role} className="flex items-start gap-3">
            <Checkbox
              id={`role-${role}`}
              className="mt-0.5"
              checked={roles.includes(role)}
              onCheckedChange={(checked) => toggle(role, checked === true)}
            />
            <label htmlFor={`role-${role}`} className="grid cursor-pointer gap-0.5">
              <span className="text-sm font-medium">{roleLabel(role)}</span>
              <span className="text-muted-foreground text-xs">
                {ROLE_DEFINITIONS[role].description}
              </span>
            </label>
          </div>
        ))}
      </fieldset>
      <div className="grid gap-2">
        <div className="text-sm font-medium">They will be able to</div>
        {granted.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing: they'll wait for access.</p>
        ) : (
          <ul
            className="text-muted-foreground grid gap-1 text-sm sm:grid-cols-2"
            data-testid="granted-permissions"
          >
            {granted.map((p) => (
              <li key={p}>{PERMISSION_LABELS[p]}</li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function ExpectedStaffDialog({
  person,
  onClose,
}: {
  /** `null`: closed; "new": adding someone; else the person being changed. */
  readonly person: ExpectedStaff | "new" | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={person !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 p-0 sm:max-w-xl">
        {person && <ExpectedStaffForm person={person === "new" ? null : person} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

/** People given roles before they first sign in, with a way to change and remove them. */
function ExpectedStaffSection({
  search,
  onEdit,
}: {
  readonly search: string;
  readonly onEdit: (person: ExpectedStaff) => void;
}) {
  const columns: ReadonlyArray<Column<ExpectedStaff>> = [
    {
      header: "Email",
      cell: (e) => <span className="font-medium">{e.email}</span>,
      sort: (e) => e.email,
    },
    {
      header: "Roles",
      className: fillColumn,
      cell: (e) => <RoleBadges roles={e.roles} />,
      sort: (e) => rolesText(e.roles),
    },
    {
      header: "",
      className: "text-right",
      cell: (e) => (
        <Button
          variant="outline"
          size="sm"
          onClick={() => onEdit(e)}
          aria-label={`Edit roles for ${e.email}`}
        >
          Edit roles
        </Button>
      ),
    },
  ];
  return (
    <Section
      title="Not signed in yet"
      description="They get these roles the first time they sign in, with no wait for access."
    >
      <QueryView atom={expectedStaffAtom}>
        {(people) => (
          <DataTable
            rows={people.filter((e) => matches(search, e))}
            columns={columns}
            rowKey={(e) => e.email}
            onRowClick={onEdit}
            empty={
              people.length === 0
                ? "Nobody is waiting to sign in for the first time."
                : "Nobody still to sign in matches the search."
            }
          />
        )}
      </QueryView>
    </Section>
  );
}

function ExpectedStaffForm({
  person,
  onDone,
}: {
  readonly person: ExpectedStaff | null;
  readonly onDone: () => void;
}) {
  const setExpectedRoles = useAtomSet(setExpectedStaffRolesMutation, { mode: "promiseExit" });
  const [email, setEmail] = useState(person?.email ?? "");
  const [opened] = useState<ReadonlyArray<Role>>(person?.roles ?? []);
  const [roles, setRoles] = useState(opened);
  useDirtyDialog(!sameRoles(roles, opened));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (wanted: ReadonlyArray<Role>) => {
    const address = email.trim().toLowerCase();
    if (!Schema.is(SignInEmail)(address)) {
      setError(`Enter the email they sign in with, such as name@${STAFF_EMAIL_DOMAIN}.`);
      return;
    }
    if (!isStaffEmail(address) && !areOutsideRoles(wanted)) {
      setError(
        `${address} is not an @${STAFF_EMAIL_DOMAIN} address, so it can only be given: ${OUTSIDE_ROLES.map(roleLabel).join(", ")}.`,
      );
      return;
    }
    if (person === null && wanted.length === 0) {
      setError("Tick at least one role.");
      return;
    }
    setPending(true);
    setError(null);
    const exit = await setExpectedRoles({
      payload: { email: address, roles: wanted, seen: opened },
      reactivityKeys: [staffKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(wanted.length === 0 ? `Removed ${address}` : `Saved roles for ${address}`);
      onDone();
      return;
    }
    setError(describeExit(exit));
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save(roles);
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>{person ? `Roles for ${person.email}` : "Add someone"}</DialogTitle>
        <DialogDescription>
          They get these roles the first time they sign in with Microsoft 365.
        </DialogDescription>
      </DialogHeader>
      <div className="relative grid max-h-[60vh] gap-5 overflow-y-auto px-6 py-5">
        {person === null && (
          <Field>
            <FieldLabel htmlFor="expected-email">Email</FieldLabel>
            <Input
              id="expected-email"
              type="email"
              autoComplete="off"
              placeholder={`name@${STAFF_EMAIL_DOMAIN}`}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <FieldDescription>
              The address they sign in to Microsoft 365 with. Someone outside the company uses their
              own address, and must first be invited as a guest in Microsoft 365.
            </FieldDescription>
          </Field>
        )}
        <RolePicker
          roles={roles}
          onChange={setRoles}
          outside={outsideAddress(person?.email ?? email)}
        />
        <ErrorNote message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        {person && (
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            onClick={() => void save([])}
            disabled={pending}
          >
            Remove
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || (person !== null && roles.length === 0)}>
          Save roles
        </Button>
      </DialogFooter>
    </form>
  );
}

function DisableDialog({
  member,
  onClose,
}: {
  readonly member: StaffMember | null;
  readonly onClose: () => void;
}) {
  const setDisabled = useAtomSet(setStaffDisabledMutation, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disabling = member?.status !== "disabled";
  const who = member ? member.name || member.email : "";

  const confirm = async () => {
    if (!member) return;
    setPending(true);
    setError(null);
    const exit = await setDisabled({
      payload: { userId: member.id, disabled: disabling },
      reactivityKeys: [staffKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(disabling ? `Disabled ${who}` : `Enabled ${who}`);
      onClose();
      return;
    }
    setError(describeExit(exit));
  };

  return (
    <Dialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{disabling ? `Disable ${who}?` : `Enable ${who}?`}</DialogTitle>
          <DialogDescription>
            {disabling
              ? "They're signed out everywhere straight away and can't sign in again until you enable them. Their roles are kept."
              : "They can sign in again with the roles they had."}
          </DialogDescription>
        </DialogHeader>
        <ErrorNote message={error} />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={disabling ? "destructive" : "default"}
            onClick={confirm}
            disabled={pending}
          >
            {disabling ? "Disable" : "Enable"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** True once `email` is a whole address that is not the company's. */
const outsideAddress = (email: string) => {
  const address = email.trim().toLowerCase();
  return Schema.is(SignInEmail)(address) && !isStaffEmail(address);
};

/** What each role can do, with a button to see RL One as it. */
function RolesReference() {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {ROLES.map((role) => (
        <Section
          key={role}
          title={roleLabel(role)}
          description={ROLE_DEFINITIONS[role].description}
          actions={
            <Button variant="outline" size="sm" onClick={() => setPreviewRole(role)}>
              <EyeIcon /> Preview
            </Button>
          }
        >
          <ul className="text-muted-foreground grid gap-1 text-sm">
            {ROLE_DEFINITIONS[role].permissions.map((p) => (
              <li key={p}>{PERMISSION_LABELS[p]}</li>
            ))}
          </ul>
        </Section>
      ))}
    </div>
  );
}

const describeChange = (e: AccessAuditEntry) => {
  switch (e.action) {
    case "grant":
      return `Given ${e.role ? roleLabel(e.role) : "a role"}`;
    case "revoke":
      return `${e.role ? roleLabel(e.role) : "A role"} taken away`;
    case "disable":
      return "Disabled";
    case "enable":
      return "Enabled";
  }
};

function AuditTable({ entries }: { readonly entries: ReadonlyArray<AccessAuditEntry> }) {
  const columns: ReadonlyArray<Column<AccessAuditEntry>> = [
    { header: "When", cell: (e) => dateTime(e.at), sort: (e) => e.at.getTime() },
    {
      header: "User",
      cell: (e) => <span className="font-medium">{e.userName || "—"}</span>,
      sort: (e) => e.userName,
    },
    { header: "Email", cell: (e) => e.userEmail, sort: (e) => e.userEmail },
    { header: "Change", cell: describeChange, sort: describeChange },
    {
      header: "By",
      cell: (e) =>
        e.actorName ?? <span className="text-muted-foreground">Configuration (ADMIN_EMAILS)</span>,
      sort: (e) => e.actorName ?? "Configuration (ADMIN_EMAILS)",
    },
  ];
  return (
    // The last 200 changes come: with more there may be, a sort would leave some out.
    <MoreRowsToCome value={entries.length >= 200}>
      <DataTable rows={entries} columns={columns} rowKey={(e) => e.id} empty="No changes yet." />
    </MoreRowsToCome>
  );
}
