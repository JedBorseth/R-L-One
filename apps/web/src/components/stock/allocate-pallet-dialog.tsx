import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { WorksOrderSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { formatDate, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { productionKey } from "@/rpc/production";
import { allocatableJobsAtom, allocatePalletAtom, partPalletsAtom, stockKey } from "@/rpc/stock";
import { mutationErrorMessage } from "./rpc-errors";

/** The part whose pallet is being allocated or freed. */
export interface AllocateTarget {
  readonly id: number;
  readonly partNo: string;
}

/**
 * Reserves one of a part's pallets for a job, so it no longer counts as free stock, or frees
 * an allocated pallet again.
 */
export function AllocatePalletDialog({
  part,
  onOpenChange,
}: {
  /** The part to allocate stock of; `null` closes the dialog. */
  readonly part: AllocateTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={part !== null} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[480px]">
        {part && <AllocateFormBody part={part} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AllocateFormBody({
  part,
  onDone,
}: {
  readonly part: AllocateTarget;
  readonly onDone: () => void;
}) {
  const allocate = useAtomSet(allocatePalletAtom, { mode: "promiseExit" });
  const pallets = AsyncResult.getOrElse(useAtomValue(partPalletsAtom(part.id)), () => []);
  const canListJobs = useAccess().canCall("listWorksOrders");
  const jobs =
    AsyncResult.getOrElse(
      useAtomValue(queryIf(canListJobs, () => allocatableJobsAtom)),
      () => null,
    ) ?? [];
  const [palletId, setPalletId] = useState("");
  const [woNo, setWoNo] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // This part's own jobs first, then the rest, newest first.
  const sortedJobs = useMemo(
    () =>
      [...jobs].sort(
        (a, b) => Number(b.partId === part.id) - Number(a.partId === part.id) || b.woNo - a.woNo,
      ),
    [jobs, part.id],
  );

  const firstPallet = pallets[0]?.id;
  useEffect(() => {
    if (firstPallet !== undefined && palletId === "") setPalletId(String(firstPallet));
  }, [firstPallet, palletId]);

  const pallet = pallets.find((p) => String(p.id) === palletId);
  const freeing = pallet?.worksOrderNo != null;

  const submit = async () => {
    if (!pallet) {
      setError("Choose a pallet.");
      return;
    }
    if (!freeing && woNo <= 0) {
      setError("Choose the job to allocate the pallet to.");
      return;
    }
    setError(null);
    setSaving(true);
    const exit = await allocate({
      payload: { palletId: pallet.id, worksOrderNo: freeing ? null : woNo },
      reactivityKeys: [stockKey, productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        freeing
          ? `Pallet #${pallet.id} is free stock again`
          : `Pallet #${pallet.id} allocated to job ${woNo}`,
        { description: `${formatNumber(pallet.quantity)} × ${part.partNo}` },
      );
      onDone();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Allocate pallet</DialogTitle>
        <DialogDescription>
          Reserves a pallet of <span className="font-mono">{part.partNo}</span> for a job, so it no
          longer counts as free stock.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5 px-6 py-5">
        <Field>
          <FieldLabel htmlFor="allocate-pallet">Pallet</FieldLabel>
          <Select
            value={palletId}
            onValueChange={(v) => {
              setPalletId(v);
              setError(null);
            }}
          >
            <SelectTrigger id="allocate-pallet" className="w-full">
              <SelectValue
                placeholder={pallets.length === 0 ? "No pallets on hand" : "Choose a pallet"}
              />
            </SelectTrigger>
            <SelectContent>
              {pallets.map((p) => (
                <SelectItem key={p.id} value={String(p.id)}>
                  #{p.id} · {formatNumber(p.quantity)} ·{" "}
                  {p.worksOrderNo === null ? "Free" : `Job ${p.worksOrderNo}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {pallets.length === 0 && (
            <FieldDescription>This part has no stock to allocate.</FieldDescription>
          )}
        </Field>

        {freeing ? (
          <p className="bg-muted/50 rounded-lg px-3 py-2.5 text-sm">
            Pallet #{pallet?.id} is allocated to job {pallet?.worksOrderNo}. Free it to return its{" "}
            {formatNumber(pallet?.quantity ?? 0)} to free stock, or to allocate it to another job.
          </p>
        ) : (
          <Field>
            <FieldLabel htmlFor="allocate-job">Job</FieldLabel>
            <JobPicker
              jobs={sortedJobs}
              value={woNo}
              onChange={(n) => {
                setWoNo(n);
                setError(null);
              }}
            />
            {jobs.length === 0 && <FieldDescription>There are no open jobs.</FieldDescription>}
          </Field>
        )}

        <Refusal message={error} />
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || !pallet}>
          {freeing ? "Free pallet" : "Allocate"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** What typing in the list of jobs looks through. */
const jobSearchText = (j: WorksOrderSummary) =>
  [j.woNo, j.partNo, j.customerName, j.customerCode].filter(Boolean).join(" ");

function JobPicker({
  jobs,
  value,
  onChange,
}: {
  readonly jobs: ReadonlyArray<WorksOrderSummary>;
  readonly value: number;
  readonly onChange: (woNo: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = jobs.find((j) => j.woNo === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id="allocate-job"
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-auto min-h-9 w-full justify-between px-3 py-1.5 font-normal"
        >
          {selected ? (
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="font-mono text-[12.5px] font-medium">{selected.woNo}</span>
              <span className="text-muted-foreground truncate text-sm">
                {selected.partNo} · {selected.customerName ?? selected.customerCode ?? "Stock"}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">Choose a job…</span>
          )}
          <ChevronsUpDownIcon className="text-muted-foreground size-4 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-80 p-0" align="start">
        <Command picked={selected && jobSearchText(selected)}>
          <CommandInput placeholder="Search job no., part or customer…" />
          <CommandList>
            <CommandEmpty>No jobs match.</CommandEmpty>
            <CommandGroup>
              {jobs.map((j) => (
                <CommandItem
                  key={j.woNo}
                  value={jobSearchText(j)}
                  onSelect={() => {
                    if (j.woNo !== value) onChange(j.woNo);
                    setOpen(false);
                  }}
                >
                  <CheckIcon
                    className={cn("size-4", j.woNo === value ? "opacity-100" : "opacity-0")}
                  />
                  <span className="font-mono text-[12.5px] font-medium">{j.woNo}</span>
                  <span className="text-muted-foreground truncate">
                    {j.partNo} · {j.customerName ?? j.customerCode ?? "Stock"}
                  </span>
                  <span className="text-muted-foreground ml-auto text-xs whitespace-nowrap">
                    Due {formatDate(j.dueOn)}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
