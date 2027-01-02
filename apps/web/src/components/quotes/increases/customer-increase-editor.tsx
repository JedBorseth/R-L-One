import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  PriceIncrease,
  PriceIncreaseCustomer,
  PriceIncreaseProductType,
  PriceIncreaseSpecStatus,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CheckIcon, ListPlusIcon, PlusIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Panel } from "@/components/app/page";
import { CustomerLink } from "@/components/links";
import {
  CheckChip,
  ChipRow,
  FieldGrid,
  NumberInput,
  QuoteHint,
  SelectInput,
} from "@/components/quotes/fields";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { describeExit } from "@/lib/errors";
import { fillsBox } from "@/lib/fills-box";
import { cn } from "@/lib/utils";
import { customerListAtom } from "@/rpc/customers";
import { stylesAtom } from "@/rpc/estimating";
import { specPageCall } from "@/rpc/price-increases";
import { Exclusions } from "./exclusions";
import {
  differs,
  LabelledField,
  limitsText,
  needsReason,
  pctText,
  productTypeOptions,
  specStatusOptions,
} from "./increase-meta";

/** What the customer increase editor changes before it is saved. */
export interface CustomerIncreaseDraft {
  readonly name: string;
  readonly effectiveDate: string;
  readonly defaultPct: number;
  readonly notes: string;
  readonly customers: ReadonlyArray<PriceIncreaseCustomer>;
  readonly styleNo: string | null;
  readonly productType: PriceIncreaseProductType;
  readonly specStatus: PriceIncreaseSpecStatus;
  readonly stockedOnly: boolean;
  readonly raisedBefore: string | null;
  readonly includeProspects: boolean;
  readonly recordOnly: boolean;
  readonly excludeItems: ReadonlyArray<string>;
  readonly excludeGrades: ReadonlyArray<string>;
}

export const draftOf = (i: PriceIncrease): CustomerIncreaseDraft => ({
  name: i.name,
  effectiveDate: i.effectiveDate,
  defaultPct: i.defaultPct,
  notes: i.notes,
  customers: i.customers,
  styleNo: i.styleNo,
  productType: i.productType,
  specStatus: i.specStatus,
  stockedOnly: i.stockedOnly,
  raisedBefore: i.raisedBefore,
  includeProspects: i.includeProspects,
  recordOnly: i.recordOnly,
  excludeItems: i.excludeItems,
  excludeGrades: i.excludeGrades,
});

const SPEC_PAGE = 500;
const MAX_PAGES = 40;

/**
 * The customer increase: its name, date and default %, and the customers it covers with
 * their own % (a reason whenever it differs from the default). Read-only once applied.
 */
export function CustomerIncreaseEditor({
  draft,
  onChange,
  readOnly,
}: {
  readonly draft: CustomerIncreaseDraft;
  readonly onChange: (next: CustomerIncreaseDraft) => void;
  readonly readOnly: boolean;
}) {
  const set = <K extends keyof CustomerIncreaseDraft>(key: K, v: CustomerIncreaseDraft[K]) =>
    onChange({ ...draft, [key]: v });
  const setCustomer = (code: string, patch: Partial<PriceIncreaseCustomer>) =>
    set(
      "customers",
      draft.customers.map((c) => (c.customerCode === code ? { ...c, ...patch } : c)),
    );
  /** Customers at the old default (with no reason) follow a new default. */
  const setDefault = (pct: number | null) => {
    if (pct === null) return;
    onChange({
      ...draft,
      defaultPct: pct,
      customers: draft.customers.map((c) =>
        !differs(c.pct, draft.defaultPct) && c.reason.trim() === "" ? { ...c, pct } : c,
      ),
    });
  };
  const accounts = useAtomValue(customerListAtom);
  const prospectCodes = new Set<string>(
    AsyncResult.isSuccess(accounts)
      ? accounts.value.filter((c) => c.accountType === "prospect").map((c) => c.code)
      : [],
  );
  const add = (rows: ReadonlyArray<{ code: string; name: string }>) => {
    const have = new Set(draft.customers.map((c) => c.customerCode));
    const fresh = rows
      .filter((r) => !have.has(r.code))
      .filter((r) => draft.includeProspects || !prospectCodes.has(r.code))
      .map((r) => ({
        customerCode: r.code,
        customerName: r.name,
        ...(prospectCodes.has(r.code) ? { prospect: true } : {}),
        pct: draft.defaultPct,
        reason: "",
      }));
    if (fresh.length > 0) set("customers", [...draft.customers, ...fresh]);
    return fresh.length;
  };

  const missing = draft.customers.filter((c) => needsReason(c, draft.defaultPct)).length;
  const prospectsListed = draft.customers.filter((c) => c.prospect).length;
  const exceptions = draft.customers.filter((c) => differs(c.pct, draft.defaultPct)).length;
  const sorted = useMemo(
    () =>
      [...draft.customers].sort((a, b) =>
        (a.customerName ?? a.customerCode).localeCompare(b.customerName ?? b.customerCode),
      ),
    [draft.customers],
  );

  return (
    <>
      <Panel title="Increase">
        <FieldGrid cols={4}>
          <LabelledField label="Name" className="col-span-2">
            {(id) => (
              <Input
                id={id}
                className="h-9"
                value={draft.name}
                disabled={readOnly}
                onChange={(e) => set("name", e.target.value)}
              />
            )}
          </LabelledField>
          <LabelledField label="Effective date">
            {(id) => (
              <Input
                id={id}
                type="date"
                className="h-9"
                value={draft.effectiveDate}
                disabled={readOnly}
                onChange={(e) => set("effectiveDate", e.target.value)}
              />
            )}
          </LabelledField>
          <NumberInput
            label="Default increase"
            value={draft.defaultPct}
            onChange={setDefault}
            suffix="%"
            disabled={readOnly}
          />
        </FieldGrid>
        <LabelledField label="Notes" className="mt-3">
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={draft.notes}
              disabled={readOnly}
              onChange={(e) => set("notes", e.target.value)}
            />
          )}
        </LabelledField>
        <div className="mt-3 space-y-2">
          <ChipRow>
            <CheckChip
              checked={draft.recordOnly}
              disabled={readOnly}
              onChange={(v) => set("recordOnly", v)}
            >
              Already in the prices (record only)
            </CheckChip>
          </ChipRow>
          {draft.recordOnly && (
            <p className="text-muted-foreground text-xs">
              Record only: no price changes and no letters. Use it for an increase the prices
              already include, such as one from before RL One. It still counts in the increases
              since a quote or an item's last order.
            </p>
          )}
        </div>
      </Panel>

      {!draft.recordOnly && (
        <IncreaseLimits draft={draft} onChange={onChange} readOnly={readOnly} />
      )}

      <Panel
        title={`Customers (${draft.customers.length})`}
        description={
          exceptions > 0
            ? `${exceptions} at a different % from the ${pctText(draft.defaultPct)} default`
            : `Everyone at the ${pctText(draft.defaultPct)} default`
        }
      >
        {/* In the panel body, not its header: the two buttons don't fit beside the title on a phone. */}
        {!readOnly && (
          <div className="mb-3 flex flex-wrap gap-2">
            <AddCustomerPicker
              exclude={draft.customers.map((c) => c.customerCode)}
              includeProspects={draft.includeProspects}
              onAdd={(c) => add([c])}
            />
            <LiveSpecCustomersButton onFound={add} />
          </div>
        )}
        {prospectsListed > 0 && !draft.includeProspects && (
          <p className="bg-warning-soft text-warning-ink mb-3 rounded-md px-3 py-2 text-sm font-medium">
            {prospectsListed} {prospectsListed === 1 ? "prospect is" : "prospects are"} on the list:
            tick “Include prospects” or remove them before you save.
          </p>
        )}
        {missing > 0 && (
          <p className="bg-warning-soft text-warning-ink mb-3 rounded-md px-3 py-2 text-sm font-medium">
            {missing} {missing === 1 ? "customer needs" : "customers need"} a reason for a % other
            than the default before you can save or apply.
          </p>
        )}
        {draft.customers.length === 0 ? (
          <EmptyMessage
            icon={UsersIcon}
            title="No customers yet"
            description="Add customers one at a time, or every customer with live items."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Name</TableHead>
                <TableHead className="w-44">Increase</TableHead>
                <TableHead>Reason</TableHead>
                {!readOnly && <TableHead className="w-10" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((c) => {
                const dev = differs(c.pct, draft.defaultPct);
                const need = needsReason(c, draft.defaultPct);
                return (
                  <TableRow key={c.customerCode} className={cn(dev && "bg-warning-soft/40")}>
                    <TableCell>
                      <CustomerLink code={c.customerCode} />
                    </TableCell>
                    <TableCell>
                      <span className="font-medium">{c.customerName ?? "—"}</span>
                      {c.prospect && (
                        <span className="text-muted-foreground ml-2 text-xs">Prospect</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {readOnly ? (
                        <span className="tabular-nums">{pctText(c.pct)}</span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <NumberInput
                            aria-label={`Increase for ${c.customerName ?? c.customerCode}`}
                            value={c.pct}
                            onChange={(v) => v !== null && setCustomer(c.customerCode, { pct: v })}
                            suffix="%"
                            className="w-24"
                          />
                          {dev && (
                            <Button
                              variant="ghost"
                              size="xs"
                              {...fillsBox}
                              onClick={() =>
                                setCustomer(c.customerCode, { pct: draft.defaultPct, reason: "" })
                              }
                            >
                              Default
                            </Button>
                          )}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {readOnly ? (
                        <span className="text-muted-foreground">{c.reason}</span>
                      ) : (
                        <Input
                          className="h-9 min-w-40"
                          value={c.reason}
                          aria-invalid={need}
                          aria-label={`Reason for ${c.customerName ?? c.customerCode}`}
                          placeholder={dev ? "Reason required" : "Only if not the default"}
                          onChange={(e) => setCustomer(c.customerCode, { reason: e.target.value })}
                        />
                      )}
                    </TableCell>
                    {!readOnly && (
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${c.customerName ?? c.customerCode}`}
                          onClick={() =>
                            set(
                              "customers",
                              draft.customers.filter((x) => x.customerCode !== c.customerCode),
                            )
                          }
                        >
                          <Trash2Icon />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {!readOnly && draft.customers.length > 0 && (
          <div className="mt-3">
            <QuoteHint>
              {limitsText(draft)
                ? `Applying raises each customer's selling prices on the items the limits above allow (${limitsText(draft)}): their quantity-break prices, and the price bands of those items.`
                : "Applying raises each customer's current selling prices: the quantity-break prices of their live or approved items, and their customer price bands. A newer version still being worked on goes up too, where its price is still the one on sale."}
            </QuoteHint>
          </div>
        )}
      </Panel>
    </>
  );
}

/** A searchable list of customers to add; stays open to add several. */
function AddCustomerPicker({
  exclude,
  includeProspects,
  onAdd,
}: {
  readonly exclude: ReadonlyArray<string>;
  readonly includeProspects: boolean;
  readonly onAdd: (c: { code: string; name: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const result = useAtomValue(customerListAtom);
  const rows = AsyncResult.isSuccess(result) ? result.value : [];
  const excluded = new Set(exclude);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm">
          <PlusIcon />
          Add customer
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search customer name or code…" />
          <CommandList>
            <CommandEmpty>
              {AsyncResult.isInitial(result) ? "Loading customers…" : "No customers match."}
            </CommandEmpty>
            <CommandGroup>
              {rows
                .filter((c) => !c.inactive)
                .filter((c) => includeProspects || c.accountType !== "prospect")
                .map((c) => {
                  const added = excluded.has(c.code);
                  return (
                    <CommandItem
                      key={c.code}
                      value={`${c.code} ${c.name}`}
                      disabled={added}
                      onSelect={() => onAdd({ code: c.code, name: c.name })}
                    >
                      <CheckIcon className={cn("size-4", added ? "opacity-100" : "opacity-0")} />
                      <span className="truncate">{c.name}</span>
                      {c.accountType === "prospect" && (
                        <span className="text-muted-foreground text-xs">Prospect</span>
                      )}
                      <span className="text-muted-foreground ml-auto font-mono text-[11.5px]">
                        {c.code}
                      </span>
                    </CommandItem>
                  );
                })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Adds every customer with a live or approved spec (pages through the spec list). */
function LiveSpecCustomersButton({
  onFound,
}: {
  readonly onFound: (rows: ReadonlyArray<{ code: string; name: string }>) => number;
}) {
  const call = useAtomSet(specPageCall, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const found = new Map<string, string>();
    for (const status of ["live", "approved"] as const) {
      for (let page = 0; page < MAX_PAGES; page++) {
        const exit = await call({
          payload: { status, limit: SPEC_PAGE, offset: page * SPEC_PAGE },
        });
        if (Exit.isFailure(exit)) {
          setBusy(false);
          toast.error(describeExit(exit) ?? "Couldn't list the items");
          return;
        }
        for (const s of exit.value) found.set(s.customerCode, s.customerName);
        if (exit.value.length < SPEC_PAGE) break;
      }
    }
    setBusy(false);
    const added = onFound([...found].map(([code, name]) => ({ code, name })));
    toast.success(
      added === 0
        ? "Every customer with live items is already on the list"
        : `Added ${added} ${added === 1 ? "customer" : "customers"} with live items`,
    );
  };
  return (
    <Button size="sm" variant="outline" onClick={run} disabled={busy}>
      <ListPlusIcon />
      {busy ? "Finding…" : "All customers with live items"}
    </Button>
  );
}

/**
 * Which items the increase raises (OrderlineBOX PCKm004's selections): a style, corrugated or
 * not, live or pending items, items with stock, items raised before a date; and whether
 * prospects can be among its customers.
 */
function IncreaseLimits({
  draft,
  onChange,
  readOnly,
}: {
  readonly draft: CustomerIncreaseDraft;
  readonly onChange: (next: CustomerIncreaseDraft) => void;
  readonly readOnly: boolean;
}) {
  const set = <K extends keyof CustomerIncreaseDraft>(key: K, v: CustomerIncreaseDraft[K]) =>
    onChange({ ...draft, [key]: v });
  const styles = useAtomValue(stylesAtom({}));
  const styleNos = AsyncResult.isSuccess(styles)
    ? [...new Set(styles.value.map((s) => s.styleNo))].sort()
    : [];
  if (draft.styleNo && !styleNos.includes(draft.styleNo)) styleNos.push(draft.styleNo);
  return (
    <Panel
      title="Items it raises"
      description={
        limitsText(draft) ? `Limited to: ${limitsText(draft)}` : "Every live and approved item"
      }
    >
      <FieldGrid cols={4}>
        <SelectInput
          label="Style"
          value={draft.styleNo ?? ""}
          disabled={readOnly}
          onChange={(v) => set("styleNo", v === "" ? null : v)}
          options={[
            { value: "", label: "Any style" },
            ...styleNos.map((no) => ({ value: no, label: no })),
          ]}
        />
        <SelectInput
          label="Products"
          value={draft.productType}
          disabled={readOnly}
          onChange={(v) => set("productType", v)}
          options={productTypeOptions}
        />
        <SelectInput
          label="Item status"
          value={draft.specStatus}
          disabled={readOnly}
          onChange={(v) => set("specStatus", v)}
          options={specStatusOptions}
        />
        <LabelledField label="Raised before">
          {(id) => (
            <Input
              id={id}
              type="date"
              className="h-9"
              value={draft.raisedBefore ?? ""}
              disabled={readOnly}
              onChange={(e) => set("raisedBefore", e.target.value || null)}
            />
          )}
        </LabelledField>
      </FieldGrid>
      <div className="mt-3">
        <ChipRow>
          <CheckChip
            checked={draft.stockedOnly}
            disabled={readOnly}
            onChange={(v) => set("stockedOnly", v)}
          >
            Only items with stock
          </CheckChip>
          <CheckChip
            checked={draft.includeProspects}
            disabled={readOnly}
            onChange={(v) => set("includeProspects", v)}
          >
            Include prospects
          </CheckChip>
        </ChipRow>
      </div>
      <Exclusions
        items={draft.excludeItems}
        grades={draft.excludeGrades}
        onItems={(v) => set("excludeItems", v)}
        onGrades={(v) => set("excludeGrades", v)}
        readOnly={readOnly}
      />
    </Panel>
  );
}
