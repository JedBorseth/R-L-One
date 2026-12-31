import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { EtaPart, ExpectedDelivery, IsoDate, UnloadSpot } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { condensedTable } from "@/components/data-table/condensed";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { describeExit } from "@/lib/errors";
import { date, dateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  expectedDeliveryChangesAtom,
  expectedDeliveryKeys,
  setExpectedDeliveryDetailsMutation,
  setExpectedDeliveryEtaMutation,
} from "@/rpc/expected-deliveries";
import { machinesAtom } from "@/rpc/production";
import { FieldWarning } from "../field-warning";
import { afterRunsText } from "../order-checks";
import { etaText, PART_LABELS, whatText } from "./model";

const errorText = {
  NotFound: () => "One of these lines no longer exists. Reload the page.",
  InvalidState: (e: { readonly message: string }) => `Refused: ${e.message}.`,
  UnknownReference: () => "That machine isn't set up.",
};

/** What the ETA dialog says of a line: an expected delivery, or a line of the PO chase list. */
export type EtaLine = Pick<
  ExpectedDelivery,
  | "poLineId"
  | "poNo"
  | "lineNo"
  | "supplierCode"
  | "kind"
  | "width16ths"
  | "length16ths"
  | "boardGrade"
  | "description"
  | "dueOn"
  | "etaOn"
  | "etaPart"
  | "confirmed"
> & {
  /** The day its job runs, to warn of a day after it; null for no job, or none planned. */
  readonly jobRunOn: string | null;
};

/**
 * Change the ETA of one line or several at once: the day, morning or afternoon, whether the
 * supplier confirmed it, and a short note. The PO's due date is not touched.
 */
export function EtaDialog({
  lines,
  day,
  onClose,
  onSaved,
}: {
  /** The lines to move; the dialog is open while there are any. */
  readonly lines: ReadonlyArray<EtaLine>;
  /** The day to start from (a calendar drop); else the lines' current ETA. */
  readonly day?: string | undefined;
  readonly onClose: () => void;
  /** After the ETA is saved (before `onClose`). */
  readonly onSaved?: () => void;
}) {
  return (
    <Dialog open={lines.length > 0} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {lines.length > 0 && (
          <EtaForm
            lines={lines}
            day={day}
            onCancel={onClose}
            onSaved={() => {
              onSaved?.();
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

const same = <T,>(values: ReadonlyArray<T>): T | undefined =>
  values.every((v) => v === values[0]) ? values[0] : undefined;

function EtaForm({
  lines,
  day,
  onCancel,
  onSaved,
}: {
  readonly lines: ReadonlyArray<EtaLine>;
  readonly day?: string | undefined;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}) {
  const setEta = useAtomSet(setExpectedDeliveryEtaMutation, { mode: "promiseExit" });
  const [etaOn, setEtaOn] = useState(day ?? same(lines.map((l) => l.etaOn)) ?? "");
  const [part, setPart] = useState<EtaPart | "any">(same(lines.map((l) => l.etaPart)) ?? "any");
  const allConfirmed = lines.every((l) => l.confirmed);
  // Several lines whose confirmations differ keep their own unless the box is touched.
  const [confirmed, setConfirmed] = useState<boolean | undefined>(
    same(lines.map((l) => l.confirmed)),
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const one = lines.length === 1 ? lines[0] : undefined;

  const save = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(etaOn)) {
      setError("Pick the day it is expected.");
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await setEta({
      payload: {
        poLineIds: lines.map((l) => l.poLineId),
        etaOn: etaOn as IsoDate,
        etaPart: part === "any" ? null : part,
        ...(confirmed === undefined ? {} : { confirmed }),
        note: note.trim(),
      },
      reactivityKeys: expectedDeliveryKeys,
    });
    setBusy(false);
    const problem = describeExit(exit, errorText);
    if (problem) {
      setError(problem);
      return;
    }
    toast.success(
      lines.length === 1
        ? `ETA set to ${date(etaOn)}`
        : `${lines.length} lines moved to ${date(etaOn)}`,
    );
    onSaved();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {one ? `Change ETA: PO ${one.poNo}/${one.lineNo}` : `Move ${lines.length} lines`}
        </DialogTitle>
        <DialogDescription>
          {one
            ? `${one.supplierCode} · ${whatText(one)}. Now ${etaText(one)}; due ${date(one.dueOn)}.`
            : "Each line keeps its own due date; only the ETA changes."}
        </DialogDescription>
      </DialogHeader>
      {!one && (
        <ul className="text-muted-foreground max-h-32 overflow-y-auto text-sm">
          {lines.map((l) => (
            <li key={l.poLineId}>
              PO {l.poNo}/{l.lineNo} · {l.supplierCode} · {whatText(l)} · now {etaText(l)}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="eta-on">Expected on</Label>
          <Input
            id="eta-on"
            type="date"
            className="w-44"
            value={etaOn}
            onChange={(e) => setEtaOn(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label>Time of day</Label>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="Time of day"
            value={part}
            onValueChange={(next) => next && setPart(next as EtaPart | "any")}
          >
            <ToggleGroupItem value="any">Any time</ToggleGroupItem>
            <ToggleGroupItem value="am">{PART_LABELS.am}</ToggleGroupItem>
            <ToggleGroupItem value="pm">{PART_LABELS.pm}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <FieldWarning text={afterRunsText(etaOn, lines)} className="w-full text-sm" />
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id="eta-confirmed"
          checked={confirmed === undefined ? "indeterminate" : confirmed}
          onCheckedChange={(checked) => setConfirmed(checked === true)}
        />
        <Label htmlFor="eta-confirmed" className="font-normal">
          Supplier confirmed this ETA
          {confirmed === undefined && !allConfirmed ? " (leave mixed to keep each line's)" : ""}
        </Label>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="eta-note">Note</Label>
        <Input
          id="eta-note"
          maxLength={200}
          placeholder="Why it changed, e.g. supplier called: truck Tuesday"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save ETA
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Every change of a line's ETA: from what to what, who, when and the note. */
export function EtaHistoryDialog({
  line,
  onClose,
}: {
  readonly line: ExpectedDelivery | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={line !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        {line && (
          <>
            <DialogHeader>
              <DialogTitle>
                ETA history: PO {line.poNo}/{line.lineNo}
              </DialogTitle>
              <DialogDescription>
                {line.supplierCode} · {whatText(line)}. Due {date(line.dueOn)}, expected{" "}
                {etaText(line)}.
              </DialogDescription>
            </DialogHeader>
            <EtaHistory poLineId={line.poLineId} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EtaHistory({ poLineId }: { readonly poLineId: number }) {
  const result = useAtomValue(expectedDeliveryChangesAtom(poLineId));
  if (!AsyncResult.isSuccess(result)) {
    return <p className="text-muted-foreground text-sm">Loading…</p>;
  }
  const changes = result.value;
  if (changes.length === 0) {
    return <p className="text-muted-foreground text-sm">Nobody has changed the ETA yet.</p>;
  }
  return (
    <table className={cn("w-full text-sm", condensedTable)}>
      <thead>
        <tr className="text-muted-foreground text-left text-xs">
          <th className="py-1 pr-3 font-medium">When</th>
          <th className="py-1 pr-3 font-medium">Who</th>
          <th className="py-1 pr-3 font-medium">From</th>
          <th className="py-1 pr-3 font-medium">To</th>
          <th className="py-1 font-medium">Note</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.id} className="border-t align-top">
            <td className="py-1.5 pr-3 whitespace-nowrap">{dateTime(c.changedAt)}</td>
            <td className="py-1.5 pr-3">{c.changedByName ?? "System"}</td>
            <td className="py-1.5 pr-3 whitespace-nowrap">
              {etaText({ etaOn: c.fromOn, etaPart: c.fromPart })}
            </td>
            <td className="py-1.5 pr-3 whitespace-nowrap">
              {etaText({ etaOn: c.toOn, etaPart: c.toPart })}
              {c.confirmed ? " · confirmed" : ""}
            </td>
            <td className="py-1.5">{c.note || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const NOT_SET = "__none";
const STAGING = "__staging";

/** Where a line is unloaded (staging or a machine) and the pallets coming. */
export function DetailsDialog({
  line,
  onClose,
}: {
  readonly line: ExpectedDelivery | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={line !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {line && <DetailsForm line={line} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function DetailsForm({
  line,
  onDone,
}: {
  readonly line: ExpectedDelivery;
  readonly onDone: () => void;
}) {
  const setDetails = useAtomSet(setExpectedDeliveryDetailsMutation, { mode: "promiseExit" });
  const machines = AsyncResult.getOrElse(useAtomValue(machinesAtom), () => []);
  const [spot, setSpot] = useState(
    line.unloadSpot === "staging"
      ? STAGING
      : line.unloadSpot === "machine"
        ? (line.unloadMachineCode ?? NOT_SET)
        : NOT_SET,
  );
  const [pallets, setPallets] = useState(line.palletsSet ? String(line.pallets ?? "") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const count = pallets.trim() === "" ? null : Number(pallets);
    if (count !== null && !(Number.isInteger(count) && count >= 0 && count <= 999)) {
      setError("Pallets is a whole number up to 999, or blank for the estimate.");
      return;
    }
    const unloadSpot: UnloadSpot | null =
      spot === NOT_SET ? null : spot === STAGING ? "staging" : "machine";
    setBusy(true);
    setError(null);
    const exit = await setDetails({
      payload: {
        poLineId: line.poLineId,
        unloadSpot,
        unloadMachineCode: unloadSpot === "machine" ? spot : null,
        pallets: count,
      },
      reactivityKeys: expectedDeliveryKeys,
    });
    setBusy(false);
    const problem = describeExit(exit, errorText);
    if (problem) {
      setError(problem);
      return;
    }
    toast.success("Saved");
    onDone();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          Unload and pallets: PO {line.poNo}/{line.lineNo}
        </DialogTitle>
        <DialogDescription>
          {line.supplierCode} · {whatText(line)}
          {line.jobMachineCode ? `. The job's next machine is ${line.jobMachineCode}.` : "."}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="unload-spot">Unload to</Label>
        <Select value={spot} onValueChange={setSpot}>
          <SelectTrigger id="unload-spot" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NOT_SET}>Not set</SelectItem>
            <SelectItem value={STAGING}>Staging area</SelectItem>
            {machines.map((m) => (
              <SelectItem key={m.code} value={m.code}>
                Straight to {m.code}
                {m.description ? ` · ${m.description}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="pallets">Pallets coming</Label>
        <Input
          id="pallets"
          inputMode="numeric"
          className="w-32"
          placeholder={line.palletsSet || line.pallets === null ? "" : `${line.pallets} (est.)`}
          value={pallets}
          onChange={(e) => setPallets(e.target.value)}
        />
        <p className="text-muted-foreground text-xs">Leave blank to use the estimate.</p>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
