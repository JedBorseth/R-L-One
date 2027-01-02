import { useAtomValue } from "@effect/atom-react";
import {
  LIST_PAGE_SIZES,
  type ListPageSize,
  type StaffMember,
  type StaffPreferences,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogFor, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Checkbox } from "@/components/ui/checkbox";
import { useSave } from "@/lib/use-save";
import { setStaffPreferencesMutation, staffKey, staffPreferencesAtom } from "@/rpc/access";
import { keys, RlOneClient } from "@/rpc-client";
import { LabelledInput } from "./setup-parts";

const NONE = "__none";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const codesAtom = (kind: "location" | "rep") =>
  RlOneClient.query("listReferenceCodes", { kind }, { reactivityKeys: [keys.referenceCodes] });
const locationsAtom = codesAtom("location");
const repsAtom = codesAtom("rep");

/** A user's preferences and the hours they may use RL One (OrderlineBOX `UTLm001`). */
export function StaffPreferencesDialog({
  member,
  isSelf,
  onClose,
}: {
  readonly member: StaffMember | null;
  readonly isSelf: boolean;
  readonly onClose: () => void;
}) {
  return (
    <DialogFor on={member} onClose={onClose} className="sm:max-w-lg">
      {(opened) => (
        <QueryView atom={staffPreferencesAtom(opened.id)}>
          {(preferences) => (
            <PreferencesForm
              key={opened.id}
              member={opened}
              isSelf={isSelf}
              preferences={preferences}
              onDone={onClose}
            />
          )}
        </QueryView>
      )}
    </DialogFor>
  );
}

function CodeChoice({
  id,
  label,
  atom,
  value,
  onChange,
  hint,
}: {
  readonly id: string;
  readonly label: string;
  readonly atom: typeof locationsAtom;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly hint?: string;
}) {
  const codes = AsyncResult.getOrElse(useAtomValue(atom), () => []);
  const known = codes.some((c) => c.code === value);
  return (
    <Labelled id={id} label={label}>
      <Choice
        value={value === "" ? NONE : value}
        onChange={(v) => onChange(v === NONE ? "" : v)}
        options={[
          [NONE, "None"],
          value !== "" && !known && value,
          ...codes
            .filter((c) => c.active || c.code === value)
            .map((c) => [c.code, c.description ? `${c.code} · ${c.description}` : c.code] as const),
        ]}
        id={id}
        className="w-full"
      />
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </Labelled>
  );
}

function Tick({
  id,
  label,
  disabled,
  checked,
  onChange,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <label htmlFor={id} className="grid cursor-pointer gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-muted-foreground text-xs">{children}</span>
      </label>
    </div>
  );
}

function PreferencesForm({
  member,
  isSelf,
  preferences,
  onDone,
}: {
  readonly member: StaffMember;
  readonly isSelf: boolean;
  readonly preferences: StaffPreferences;
  readonly onDone: () => void;
}) {
  const save = useSave(setStaffPreferencesMutation, [staffKey]);
  const [location, setLocation] = useState(preferences.defaultLocationCode ?? "");
  const [rep, setRep] = useState(preferences.repCode ?? "");
  const [orderDesk, setOrderDesk] = useState(preferences.orderDesk);
  const [printImmediately, setPrintImmediately] = useState(preferences.printImmediately);
  const [pageSize, setPageSize] = useState<ListPageSize | null>(preferences.listPageSize);
  const [restricted, setRestricted] = useState(preferences.accessHours !== null);
  const [from, setFrom] = useState(preferences.accessHours?.from ?? "07:00");
  const [until, setUntil] = useState(preferences.accessHours?.until ?? "17:00");
  const who = member.name || member.email;

  const submit = async () => {
    if (restricted && (!TIME.test(from) || !TIME.test(until))) {
      return save.refuse("Enter the start and end times, like 07:00.");
    }
    if (restricted && from === until) {
      return save.refuse("The end time must differ from the start.");
    }
    const done = await save.run({
      userId: member.id,
      defaultLocationCode: location || null,
      repCode: rep || null,
      orderDesk,
      printImmediately,
      listPageSize: pageSize,
      accessHours: restricted ? { from, until } : null,
    });
    if (!done) return;
    toast.success(`Saved preferences for ${who}`);
    onDone();
  };
  const ownHours = isSelf && preferences.accessHours === null;

  return (
    <div className="grid gap-5">
      <DialogHead title={<>Preferences for {who}</>}>
        Where their screens start from, whose customers are theirs, and when they may use RL One.
      </DialogHead>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <CodeChoice
          id="pref-location"
          label="Default stock location"
          atom={locationsAtom}
          value={location}
          onChange={setLocation}
        />
        <CodeChoice
          id="pref-rep"
          label="Sales rep"
          atom={repsAtom}
          value={rep}
          onChange={setRep}
          hint="Sales orders and the Sales dashboard open on the orders of customers with this rep, who are “My customers” on the other lists."
        />
        <Labelled id="pref-page-size" label="Rows to load at a time">
          <Choice
            value={pageSize === null ? NONE : String(pageSize)}
            onChange={(v) => setPageSize(v === NONE ? null : (Number(v) as ListPageSize))}
            options={[
              [NONE, "Standard (50)"],
              ...LIST_PAGE_SIZES.map((size) => [String(size), size] as const),
            ]}
            id="pref-page-size"
            className="w-full"
          />
          <p className="text-muted-foreground text-xs">
            How many rows a list shows at first, and adds each time they scroll near its end. The
            longest lists (orders, customers, items) always load 100.
          </p>
        </Labelled>
      </div>
      <Tick
        id="pref-order-desk"
        label="Tell them of customer requests and delivery problems"
        checked={orderDesk}
        onChange={setOrderDesk}
      >
        Every customer request they can answer, and delivery problems nobody else is told of. It
        only adds notifications: it gives no access, and is not the Order desk role.
      </Tick>
      <Tick
        id="pref-print"
        label="Print immediately"
        checked={printImmediately}
        onChange={setPrintImmediately}
      >
        Open the print dialog as soon as a document is ready.
      </Tick>
      <fieldset className="grid gap-3">
        <Tick
          id="pref-restricted"
          label="Restricted access hours"
          checked={restricted}
          disabled={ownHours}
          onChange={setRestricted}
        >
          {ownHours
            ? "You can't restrict your own hours."
            : "They can use RL One only between these times (Vancouver time). An end before the start runs past midnight."}
        </Tick>
        {restricted && (
          <div className="grid grid-cols-2 gap-4 sm:w-72">
            <LabelledInput id="pref-from" label="From" type="time" value={from} onValue={setFrom} />
            <LabelledInput
              id="pref-until"
              label="Until"
              type="time"
              value={until}
              onValue={setUntil}
            />
          </div>
        )}
      </fieldset>
      <Refusal message={save.error} />
      <DialogButtons
        quiet
        onCancel={onDone}
        save="Save preferences"
        disabled={save.busy}
        onSave={submit}
      />
    </div>
  );
}
