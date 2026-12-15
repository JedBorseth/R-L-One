import { useAtomSet } from "@effect/atom-react";
import type { Code, StocktakeScope } from "@rl-one/domain";
import { stocktakeScopes } from "@rl-one/domain/literals";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { ClipboardCheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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
import { FormAlert } from "./form-alert";
import { mutationErrorMessage } from "./rpc-errors";
import { scopeLabels } from "./stocktake";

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
  const [scope, setScope] = useState<StocktakeScope>("finished");
  const [location, setLocation] = useState<string | undefined>(undefined);
  const [customer, setCustomer] = useState<string | undefined>(undefined);
  const [description, setDescription] = useState("");
  const [linesPerSheet, setLinesPerSheet] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setError(null);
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
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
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
          <FormAlert message={error} />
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
