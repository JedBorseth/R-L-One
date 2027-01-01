import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  DespatchDetail,
  FreightLineInput,
  FreightProposalResult,
  FreightTerms,
  PriceCurrency,
  ProposeDespatchFreightPayload,
} from "@rl-one/domain";
import { FREIGHT_TERMS_LABELS, HOME_CURRENCY, othersPayFreight } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { NeedsRole } from "@/components/app/needs-role";
import { invoiceIn } from "@/components/despatch/model";
import { PriceInput } from "@/components/price-input";
import { useSharedEdit } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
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
import { describeExit } from "@/lib/errors";
import { formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { freightDespatchKeys, setDespatchFreightMutation } from "@/rpc/freight";
import { RlOneClient } from "@/rpc-client";
import { FreightReason, needsFreightReason } from "./freight-reason";

/**
 * What staff chose for a new despatch's freight: what the settings give (`proposed`, sent as
 * nothing so the server adds it), none, or a line they typed.
 */
export type FreightChoice =
  | { readonly kind: "proposed" }
  | { readonly kind: "none" }
  | {
      readonly kind: "custom";
      readonly description: string;
      readonly amount: number | undefined;
      /** Why it is billed though somebody else pays the carrier (`needsFreightReason`). */
      readonly reason: string;
    };

/** The freight of `createDespatch` for a choice: omitted, null or the typed line, and its reason. */
export const freightPayload = (
  choice: FreightChoice,
): { readonly freight?: FreightLineInput | null; readonly freightReason?: string } =>
  choice.kind === "proposed"
    ? {}
    : choice.kind === "none"
      ? { freight: null }
      : {
          freight: {
            description: choice.description.trim() || "Freight",
            amount: choice.amount ?? 0,
          },
          ...(choice.reason.trim() === "" ? {} : { freightReason: choice.reason.trim() }),
        };

/** What a typed freight line still needs, in words; null when it is complete. */
export const freightProblem = (choice: FreightChoice, terms: FreightTerms | null): string | null =>
  choice.kind !== "custom"
    ? null
    : choice.amount === undefined || Number.isNaN(choice.amount) || choice.amount < 0
      ? "Enter the freight amount, or remove the freight."
      : needsFreightReason(terms, choice.amount) && choice.reason.trim() === ""
        ? "Say why this load bills freight, or remove the freight."
        : null;

/** Waits `ms` after the last change before passing a value on, so typing doesn't refetch. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * The freight line of a despatch about to be made: what the freight settings propose (and
 * why there is none), with Change and Remove, so the shipper sees it before the invoice is
 * raised.
 */
export function DespatchFreightField({
  request,
  value,
  onChange,
  prices,
  currency,
  terms,
}: {
  readonly request: ProposeDespatchFreightPayload;
  readonly value: FreightChoice;
  readonly onChange: (choice: FreightChoice) => void;
  readonly prices: boolean;
  /** The order's: what the invoice, and so its freight, is in. */
  readonly currency: PriceCurrency;
  /** Who pays the carrier; null until the customer's usual terms are known. */
  readonly terms: FreightTerms | null;
}) {
  const key = JSON.stringify(request);
  const settledKey = useDebounced(key, 300);
  const payload = useMemo(
    () => JSON.parse(settledKey) as ProposeDespatchFreightPayload,
    [settledKey],
  );
  const result = useAtomValue(
    RlOneClient.query("proposeDespatchFreight", payload, { timeToLive: "1 minute" }),
  );
  const proposed: FreightProposalResult | null = AsyncResult.getOrElse(result, () => null);
  const othersPay = terms !== null && othersPayFreight(terms);
  // The server adds none to a load whose carrier somebody else pays.
  const proposal = othersPay ? null : (proposed?.proposal ?? null);
  // Before the owner picks a method and with nothing typed, say so quietly.
  const quiet = (othersPay || proposed?.method === "none") && value.kind !== "custom";

  return (
    <div
      className="grid gap-2 rounded-lg border px-3.5 py-2.5 text-sm"
      data-testid="despatch-freight"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-muted-foreground text-xs">Freight</p>
          {value.kind === "custom" ? (
            <p>Typed below</p>
          ) : value.kind === "none" ? (
            <p>No freight on this invoice</p>
          ) : othersPay ? (
            <p className="text-muted-foreground">
              None: {terms === "collect" ? "the customer" : "a third party"} pays the carrier (
              {FREIGHT_TERMS_LABELS[terms]})
            </p>
          ) : proposed === null ? (
            <p className="text-muted-foreground">Working it out…</p>
          ) : proposal ? (
            <>
              <p>
                {proposal.description}
                {proposal.amount !== null && (
                  <span className="tabular font-medium">
                    {" "}
                    · {formatMoneyIn(proposal.amount, currency)}
                  </span>
                )}
              </p>
              {proposal.basis && <p className="text-muted-foreground text-xs">{proposal.basis}</p>}
            </>
          ) : (
            <p className={quiet ? "text-muted-foreground" : undefined}>{proposed.reason}</p>
          )}
        </div>
        {!prices && <NeedsRole what="Changing freight" permission="prices.view" />}
        {prices && (
          <div className="flex gap-2">
            {value.kind !== "custom" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  onChange({
                    kind: "custom",
                    description: proposal?.description ?? "Freight",
                    amount: value.kind === "proposed" ? (proposal?.amount ?? undefined) : undefined,
                    reason: "",
                  })
                }
              >
                {value.kind === "proposed" && proposal ? "Change freight" : "Add freight"}
              </Button>
            )}
            {value.kind === "proposed" && proposal && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onChange({ kind: "none" })}
              >
                Remove freight
              </Button>
            )}
            {value.kind !== "proposed" && (proposal || value.kind === "custom") && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onChange({ kind: proposal ? "proposed" : "none" })}
              >
                {proposal ? "Use proposed" : "Remove freight"}
              </Button>
            )}
          </div>
        )}
      </div>
      {value.kind === "custom" && (
        <FreightInputs
          description={value.description}
          amount={value.amount}
          currency={currency}
          onChange={(description, amount) => onChange({ ...value, description, amount })}
        />
      )}
      {value.kind === "custom" && terms !== null && needsFreightReason(terms, value.amount) && (
        <FreightReason
          terms={terms}
          value={value.reason}
          onChange={(reason) => onChange({ ...value, reason })}
        />
      )}
    </div>
  );
}

function FreightInputs({
  description,
  amount,
  currency,
  onChange,
}: {
  readonly description: string;
  readonly amount: number | undefined;
  readonly currency: PriceCurrency;
  readonly onChange: (description: string, amount: number | undefined) => void;
}) {
  return (
    <div
      className={cn(
        "grid gap-3",
        currency.currencyCode === HOME_CURRENCY && "sm:grid-cols-[1fr_9rem]",
      )}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="freight-description">Freight description</Label>
        <Input
          id="freight-description"
          value={description}
          maxLength={200}
          onChange={(e) => onChange(e.target.value, amount)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="freight-amount">Freight amount</Label>
        <PriceInput
          twin={cadTwin(currency)}
          decimals={2}
          id="freight-amount"
          type="number"
          inputMode="decimal"
          className="text-right tabular"
          min={0}
          step="0.01"
          value={amount ?? ""}
          aria-invalid={amount === undefined || amount < 0 || undefined}
          onChange={(e) =>
            onChange(description, e.target.value === "" ? undefined : e.target.valueAsNumber)
          }
        />
      </div>
    </div>
  );
}

/**
 * Change, remove or work out again the freight line of a despatch whose invoice is still
 * pending (Change freight on the BOL page).
 */
export function DespatchFreightDialog({
  despatch,
  open,
  onOpenChange,
}: {
  readonly despatch: DespatchDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Freight on BOL {despatch.despatchNo}</DialogTitle>
          <DialogDescription>
            The freight line on invoice {despatch.invoiceNo}, while it is still pending.
          </DialogDescription>
        </DialogHeader>
        {open && <FreightForm despatch={despatch} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

const freightValues = (despatch: DespatchDetail) => ({
  description: despatch.freight?.description ?? "Freight",
  amount: despatch.freight?.amount ?? undefined,
});

function FreightForm({
  despatch,
  onDone,
}: {
  readonly despatch: DespatchDetail;
  readonly onDone: () => void;
}) {
  const set = useAtomSet(setDespatchFreightMutation, { mode: "promiseExit" });
  const [description, setDescription] = useState(() => freightValues(despatch).description);
  const [amount, setAmount] = useState(() => freightValues(despatch).amount);
  const [reason, setReason] = useState(despatch.freightReason ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asks = needsFreightReason(despatch.freightTerms, amount);
  const edit = useSharedEdit({
    record: despatch,
    valuesOf: freightValues,
    values: { description, amount },
    onValues: (theirs) => {
      if (theirs.description !== undefined) setDescription(theirs.description);
      if ("amount" in theirs) setAmount(theirs.amount);
    },
    fields: {
      description: { name: "Description", show: (text) => text },
      amount: {
        name: "Amount",
        show: (value) => (value === undefined ? "none" : formatMoneyIn(value, invoiceIn(despatch))),
      },
    },
  });

  const send = async (freight: FreightLineInput | null | undefined, done: string) => {
    setBusy(true);
    setError(null);
    const exit = await set({
      payload: {
        despatchNo: despatch.despatchNo,
        ...(freight === undefined ? {} : { freight }),
        ...(freight && asks ? { freightReason: reason.trim() } : {}),
        opened: {
          freight:
            edit.opened.freight === null
              ? null
              : {
                  description: edit.opened.freight.description,
                  // Null for staff who don't see prices: nothing to compare.
                  ...(edit.opened.freight.amount === null
                    ? {}
                    : { amount: edit.opened.freight.amount }),
                },
        },
      },
      reactivityKeys: freightDespatchKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(done, {
        description: exit.value.freight
          ? undefined
          : `Invoice ${exit.value.invoiceNo} has no freight line.`,
      });
      onDone();
    } else {
      edit.refused();
      setError(describeExit(exit));
    }
  };

  return (
    <>
      <FreightInputs
        description={description}
        amount={amount}
        currency={invoiceIn(despatch)}
        onChange={(d, a) => {
          setDescription(d);
          setAmount(a);
        }}
      />
      {asks && <FreightReason terms={despatch.freightTerms} value={reason} onChange={setReason} />}
      {edit.notice}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <DialogFooter className="flex-wrap gap-2 sm:justify-between">
        <div className="flex gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => void send(undefined, "Freight worked out again")}
          >
            Work out again
          </Button>
          {despatch.freight && (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => void send(null, "Freight removed")}
            >
              Remove freight
            </Button>
          )}
        </div>
        <Button
          type="button"
          disabled={
            busy ||
            amount === undefined ||
            Number.isNaN(amount) ||
            amount < 0 ||
            (asks && reason.trim() === "")
          }
          onClick={() =>
            void send(
              { description: description.trim() || "Freight", amount: amount ?? 0 },
              "Freight saved",
            )
          }
        >
          Save freight
        </Button>
      </DialogFooter>
    </>
  );
}
