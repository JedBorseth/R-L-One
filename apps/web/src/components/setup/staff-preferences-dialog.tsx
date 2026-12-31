import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  LIST_PAGE_SIZES,
  type ListPageSize,
  type StaffMember,
  type StaffPreferences,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { QueryView } from "@/components/query-view";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { describeExit } from "@/lib/errors";
import { setStaffPreferencesMutation, staffKey, staffPreferencesAtom } from "@/rpc/access";
import { keys, RlOneClient } from "@/rpc-client";

const NONE = "__none";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const locationsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "location" },
  { reactivityKeys: [keys.referenceCodes] },
);
const repsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "rep" },
  { reactivityKeys: [keys.referenceCodes] },
);

/**
 * A user's preferences and the hours they may use RL One (OrderlineBOX `UTLm001`): the stock
 * location screens start from, which sales rep they are (their orders are those of customers
 * with that rep), and whether a document opens the print dialog as soon as it is ready.
 */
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
    <Dialog open={member !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {member && (
          <QueryView atom={staffPreferencesAtom(member.id)}>
            {(preferences) => (
              <PreferencesForm
                key={member.id}
                member={member}
                isSelf={isSelf}
                preferences={preferences}
                onDone={onClose}
              />
            )}
          </QueryView>
        )}
      </DialogContent>
    </Dialog>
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
  /** A line under the field on what it does. */
  readonly hint?: string;
}) {
  const codes = AsyncResult.getOrElse(useAtomValue(atom), () => []);
  const known = codes.some((c) => c.code === value);
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value === "" ? NONE : value}
        onValueChange={(v) => onChange(v === NONE ? "" : v)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>None</SelectItem>
          {value !== "" && !known && <SelectItem value={value}>{value}</SelectItem>}
          {codes
            .filter((c) => c.active || c.code === value)
            .map((c) => (
              <SelectItem key={c.code} value={c.code}>
                {c.description ? `${c.code} · ${c.description}` : c.code}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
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
  const save = useAtomSet(setStaffPreferencesMutation, { mode: "promiseExit" });
  const [location, setLocation] = useState(preferences.defaultLocationCode ?? "");
  const [rep, setRep] = useState(preferences.repCode ?? "");
  const [orderDesk, setOrderDesk] = useState(preferences.orderDesk);
  const [printImmediately, setPrintImmediately] = useState(preferences.printImmediately);
  const [pageSize, setPageSize] = useState<ListPageSize | null>(preferences.listPageSize);
  const [restricted, setRestricted] = useState(preferences.accessHours !== null);
  const [from, setFrom] = useState(preferences.accessHours?.from ?? "07:00");
  const [until, setUntil] = useState(preferences.accessHours?.until ?? "17:00");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const who = member.name || member.email;

  const submit = async () => {
    setError(null);
    if (restricted && (!TIME.test(from) || !TIME.test(until))) {
      return setError("Enter the start and end times, like 07:00.");
    }
    if (restricted && from === until) return setError("The end time must differ from the start.");
    setPending(true);
    const exit = await save({
      payload: {
        userId: member.id,
        defaultLocationCode: location === "" ? null : location,
        repCode: rep === "" ? null : rep,
        orderDesk,
        printImmediately,
        listPageSize: pageSize,
        accessHours: restricted ? { from, until } : null,
      },
      reactivityKeys: [staffKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Saved preferences for ${who}`);
      onDone();
      return;
    }
    setError(describeExit(exit));
  };

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Preferences for {who}</DialogTitle>
        <DialogDescription>
          Where their screens start from, whose customers are theirs, and when they may use RL One.
        </DialogDescription>
      </DialogHeader>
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
        <div className="grid gap-2">
          <Label htmlFor="pref-page-size">Rows to load at a time</Label>
          <Select
            value={pageSize === null ? NONE : String(pageSize)}
            onValueChange={(v) => setPageSize(v === NONE ? null : (Number(v) as ListPageSize))}
          >
            <SelectTrigger id="pref-page-size" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Standard (50)</SelectItem>
              {LIST_PAGE_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-xs">
            How many rows a list shows at first, and adds each time they scroll near its end. The
            longest lists (orders, customers, items) always load 100.
          </p>
        </div>
      </div>
      <div className="flex items-start gap-3">
        <Checkbox
          id="pref-order-desk"
          className="mt-0.5"
          checked={orderDesk}
          onCheckedChange={(next) => setOrderDesk(next === true)}
        />
        <label htmlFor="pref-order-desk" className="grid cursor-pointer gap-0.5">
          <span className="text-sm font-medium">
            Tell them of customer requests and delivery problems
          </span>
          <span className="text-muted-foreground text-xs">
            Every customer request they can answer, and delivery problems nobody else is told of. It
            only adds notifications: it gives no access, and is not the Order desk role.
          </span>
        </label>
      </div>
      <div className="flex items-start gap-3">
        <Checkbox
          id="pref-print"
          className="mt-0.5"
          checked={printImmediately}
          onCheckedChange={(next) => setPrintImmediately(next === true)}
        />
        <label htmlFor="pref-print" className="grid cursor-pointer gap-0.5">
          <span className="text-sm font-medium">Print immediately</span>
          <span className="text-muted-foreground text-xs">
            Open the print dialog as soon as a document is ready.
          </span>
        </label>
      </div>
      <fieldset className="grid gap-3">
        <div className="flex items-start gap-3">
          <Checkbox
            id="pref-restricted"
            className="mt-0.5"
            checked={restricted}
            disabled={isSelf && preferences.accessHours === null}
            onCheckedChange={(next) => setRestricted(next === true)}
          />
          <label htmlFor="pref-restricted" className="grid cursor-pointer gap-0.5">
            <span className="text-sm font-medium">Restricted access hours</span>
            <span className="text-muted-foreground text-xs">
              {isSelf && preferences.accessHours === null
                ? "You can't restrict your own hours."
                : "They can use RL One only between these times (Vancouver time). An end before the start runs past midnight."}
            </span>
          </label>
        </div>
        {restricted && (
          <div className="grid grid-cols-2 gap-4 sm:w-72">
            <div className="grid gap-2">
              <Label htmlFor="pref-from">From</Label>
              <Input
                id="pref-from"
                type="time"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pref-until">Until</Label>
              <Input
                id="pref-until"
                type="time"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </div>
          </div>
        )}
      </fieldset>
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" onClick={submit} disabled={pending}>
          Save preferences
        </Button>
      </DialogFooter>
    </div>
  );
}
