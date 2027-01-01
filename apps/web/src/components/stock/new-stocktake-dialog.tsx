import { useAtomSet } from "@effect/atom-react";
import { type Code, StocktakeOverlap, type StocktakeScope } from "@rl-one/domain";
import { stocktakeScopes } from "@rl-one/domain/literals";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { ClipboardCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { KeepOpen } from "@/components/confirm";
import { Refusal } from "@/components/refusal";
import { accountCode, LocationFilter } from "@/components/report/stock-filters";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { qty } from "@/lib/format";
import { createStocktakeAtom, stocktakeKey } from "@/rpc/stocktakes";
import { mutationErrorMessage } from "./rpc-errors";
import { scopeLabels } from "./stocktake";

const isOverlap = Schema.is(StocktakeOverlap);

/** Freezes a count list for the chosen scope and opens the stocktake. */
export function NewStocktakeDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const create = useAtomSet(createStocktakeAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [scope, setScope] = useState<StocktakeScope>("all");
  const [location, setLocation] = useState<string | undefined>(undefined);
  const [customer, setCustomer] = useState<string | undefined>(undefined);
  const [description, setDescription] = useState("");
  const [linesPerSheet, setLinesPerSheet] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [overlap, setOverlap] = useState<StocktakeOverlap | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (leaveOutCounting = false) => {
    setError(null);
    setOverlap(null);
    const customerCode = scope === "material" ? undefined : accountCode(customer);
    if (customer && scope !== "material" && !customerCode) {
      setError("A customer account code is letters and digits only.");
      return;
    }
    const perSheet = linesPerSheet.trim();
    if (perSheet !== "" && !/^\d+$/.test(perSheet)) {
      setError("Lines per count sheet is a whole number.");
      return;
    }
    const sheetSize = perSheet === "" ? undefined : Number(perSheet);
    if (sheetSize !== undefined && (sheetSize < 1 || sheetSize > 500)) {
      setError("A count sheet holds from 1 to 500 lines.");
      return;
    }
    setSaving(true);
    const exit = await create({
      payload: {
        scope,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(location ? { locationCode: location as typeof Code.Type } : {}),
        ...(customerCode ? { customerCode: customerCode as never } : {}),
        ...(sheetSize ? { linesPerSheet: sheetSize } : {}),
        ...(leaveOutCounting ? { leaveOutCounting } : {}),
      },
      reactivityKeys: [stocktakeKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Stocktake ${exit.value.id} frozen`, {
        description: `${qty(exit.value.lineCount)} lines to count on ${qty(exit.value.sheets)} count sheets.`,
      });
      onOpenChange(false);
      void navigate({
        to: "/stock/stocktakes/$stocktakeId",
        params: { stocktakeId: String(exit.value.id) },
      });
    } else {
      const failure = Cause.squash(exit.cause);
      if (isOverlap(failure)) setOverlap(failure);
      else setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <KeepOpen while={saving} />
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>New stocktake</DialogTitle>
            <DialogDescription>
              Freezes the book stock of every part in scope, per location, as the count list. Avoid
              moving that stock until the count is posted.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label>Count</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              className="w-full"
              value={scope}
              onValueChange={(value) => {
                if ((stocktakeScopes as ReadonlyArray<string>).includes(value)) {
                  setScope(value as StocktakeScope);
                }
              }}
            >
              {stocktakeScopes.map((value) => (
                <ToggleGroupItem key={value} value={value} className="flex-1">
                  {scopeLabels[value]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <div className="flex flex-wrap gap-3">
            <LocationFilter value={location} onChange={setLocation} />
            {scope !== "material" && (
              <div className="grid gap-1.5">
                <Label htmlFor="stocktake-customer">Customer</Label>
                <Input
                  id="stocktake-customer"
                  className="w-40"
                  placeholder="All customers"
                  value={customer ?? ""}
                  onChange={(event) =>
                    setCustomer(event.target.value.trim().toUpperCase() || undefined)
                  }
                />
              </div>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="stocktake-sheet-lines">Lines per count sheet</Label>
            <Input
              id="stocktake-sheet-lines"
              className="w-40"
              inputMode="numeric"
              placeholder="One per location"
              value={linesPerSheet}
              onChange={(event) => setLinesPerSheet(event.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              Splits the count list into numbered sheets to hand out, each location starting a new
              one.
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="stocktake-description">Description</Label>
            <Input
              id="stocktake-description"
              value={description}
              placeholder={`${scopeLabels[scope]} stocktake`}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {overlap && (
            <OpenStocktakes
              overlap={overlap}
              saving={saving}
              onOpen={() => onOpenChange(false)}
              onLeaveOut={() => void submit(true)}
            />
          )}
          <Refusal message={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              <ClipboardCheckIcon />
              Freeze count list
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The open stocktakes in the way of a new one: open them, or count the rest without them. */
function OpenStocktakes({
  overlap,
  saving,
  onOpen,
  onLeaveOut,
}: {
  readonly overlap: StocktakeOverlap;
  readonly saving: boolean;
  readonly onOpen: () => void;
  readonly onLeaveOut: () => void;
}) {
  const rest = overlap.lineCount - overlap.open.reduce((sum, o) => sum + o.lines, 0);
  return (
    <div
      role="alert"
      className="bg-warning-soft text-warning-ink grid gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <p className="font-medium">
        Nothing is frozen yet: some of this stock is on a count that is still open.
      </p>
      <ul className="grid gap-1">
        {overlap.open.map((o) => (
          <li key={o.id}>
            <Link
              to="/stock/stocktakes/$stocktakeId"
              params={{ stocktakeId: String(o.id) }}
              className="font-medium underline"
              onClick={onOpen}
            >
              Stocktake {o.id}
            </Link>{" "}
            ({o.description}) has {qty(o.lines)} of the {qty(overlap.lineCount)}{" "}
            {overlap.lineCount === 1 ? "line" : "lines"}.
          </li>
        ))}
      </ul>
      <p>
        Post or cancel {overlap.open.length === 1 ? "it" : "them"} to count everything here
        {rest > 0 ? ", or leave those lines to it and count the rest" : ""}.
      </p>
      {rest > 0 && (
        <Button
          type="button"
          variant="outline"
          className="text-foreground justify-self-start"
          disabled={saving}
          onClick={onLeaveOut}
        >
          Freeze the other {qty(rest)} {rest === 1 ? "line" : "lines"}
        </Button>
      )}
    </div>
  );
}
