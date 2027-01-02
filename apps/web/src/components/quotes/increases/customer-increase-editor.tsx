import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { PriceIncreaseCustomer } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CheckIcon, ListPlusIcon, PlusIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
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
  type CustomerIncreaseDraft,
  type DraftProps,
  differs,
  LabelledField,
  LabelledInput,
  limitsText,
  needsReason,
  productTypeOptions,
  specStatusOptions,
} from "./increase-meta";
import { pctText } from "./letter-wording";

const SPEC_PAGE = 500;
const MAX_PAGES = 40;

export function CustomerIncreaseEditor({
  draft,
  onChange,
  readOnly,
}: {
  readonly draft: CustomerIncreaseDraft;
  readonly onChange: (next: CustomerIncreaseDraft) => void;
  readonly readOnly: boolean;
}) {
  const { customers, defaultPct } = draft;
  const set: DraftProps["set"] = (key, value) => onChange({ ...draft, [key]: value });
  const form = { draft, set, readOnly };
  const setCustomer = (code: string, patch: Partial<PriceIncreaseCustomer>) =>
    set(
      "customers",
      customers.map((c) => (c.customerCode === code ? { ...c, ...patch } : c)),
    );
  /** Customers at the old default, with no reason given, follow the new one. */
  const setDefault = (pct: number | null) => {
    if (pct === null) return;
    onChange({
      ...draft,
      defaultPct: pct,
      customers: customers.map((c) =>
        !differs(c.pct, defaultPct) && c.reason.trim() === "" ? { ...c, pct } : c,
      ),
    });
  };
  const accounts = useAtomValue(customerListAtom);
  const prospectCodes = new Set<string>(
    AsyncResult.isSuccess(accounts)
      ? accounts.value.filter((c) => c.accountType === "prospect").map((c) => c.code)
      : [],
  );
  const have = new Set(customers.map((c) => c.customerCode));
  const add = (rows: ReadonlyArray<{ code: string; name: string }>) => {
    const fresh = rows
      .filter((r) => !have.has(r.code) && (draft.includeProspects || !prospectCodes.has(r.code)))
      .map((r) => ({
        customerCode: r.code,
        customerName: r.name,
        ...(prospectCodes.has(r.code) ? { prospect: true } : {}),
        pct: defaultPct,
        reason: "",
      }));
    if (fresh.length > 0) set("customers", [...customers, ...fresh]);
    return fresh.length;
  };

  const limits = limitsText(draft);
  const missing = customers.filter((c) => needsReason(c, defaultPct)).length;
  const prospectsListed = customers.filter((c) => c.prospect).length;
  const exceptions = customers.filter((c) => differs(c.pct, defaultPct)).length;
  const sorted = useMemo(
    () =>
      [...customers].sort((a, b) =>
        (a.customerName ?? a.customerCode).localeCompare(b.customerName ?? b.customerCode),
      ),
    [customers],
  );

  return (
    <>
      <Panel title="Increase">
        <FieldGrid cols={4}>
          <LabelledInput
            label="Name"
            fieldClass="col-span-2"
            value={draft.name}
            disabled={readOnly}
            onValue={(v) => set("name", v)}
          />
          <LabelledInput
            label="Effective date"
            type="date"
            value={draft.effectiveDate}
            disabled={readOnly}
            onValue={(v) => set("effectiveDate", v)}
          />
          <NumberInput
            label="Default increase"
            value={defaultPct}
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
            <DraftChip of="recordOnly" {...form}>
              Already in the prices (record only)
            </DraftChip>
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

      {!draft.recordOnly && <IncreaseLimits {...form} />}

      <Panel
        title={`Customers (${customers.length})`}
        description={
          exceptions > 0
            ? `${exceptions} at a different % from the ${pctText(defaultPct)} default`
            : `Everyone at the ${pctText(defaultPct)} default`
        }
      >
        {/* Not in the panel's header: the two don't fit beside the title on a phone. */}
        {!readOnly && (
          <div className="mb-3 flex flex-wrap gap-2">
            <AddCustomerPicker
              have={have}
              includeProspects={draft.includeProspects}
              onAdd={(c) => add([c])}
            />
            <LiveSpecCustomersButton onFound={add} />
          </div>
        )}
        {prospectsListed > 0 && !draft.includeProspects && (
          <Warning>
            {prospectsListed} {prospectsListed === 1 ? "prospect is" : "prospects are"} on the list:
            tick “Include prospects” or remove them before you save.
          </Warning>
        )}
        {missing > 0 && (
          <Warning>
            {missing} {missing === 1 ? "customer needs" : "customers need"} a reason for a % other
            than the default before you can save or apply.
          </Warning>
        )}
        {customers.length === 0 ? (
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
                const dev = differs(c.pct, defaultPct);
                const name = c.customerName ?? c.customerCode;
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
                            aria-label={`Increase for ${name}`}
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
                                setCustomer(c.customerCode, { pct: defaultPct, reason: "" })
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
                          aria-invalid={needsReason(c, defaultPct)}
                          aria-label={`Reason for ${name}`}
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
                          aria-label={`Remove ${name}`}
                          onClick={() =>
                            set(
                              "customers",
                              customers.filter((x) => x.customerCode !== c.customerCode),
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
        {!readOnly && customers.length > 0 && (
          <div className="mt-3">
            <QuoteHint>
              {limits
                ? `Applying raises each customer's selling prices on the items the limits above allow (${limits}): their quantity-break prices, and the price bands of those items.`
                : "Applying raises each customer's current selling prices: the quantity-break prices of their live or approved items, and their customer price bands. A newer version still being worked on goes up too, where its price is still the one on sale."}
            </QuoteHint>
          </div>
        )}
      </Panel>
    </>
  );
}

function DraftChip({
  of,
  draft,
  set,
  readOnly,
  children,
}: DraftProps & {
  readonly of: "recordOnly" | "stockedOnly" | "includeProspects";
  readonly children: ReactNode;
}) {
  return (
    <CheckChip checked={draft[of]} disabled={readOnly} onChange={(v) => set(of, v)}>
      {children}
    </CheckChip>
  );
}

function Warning({ children }: { readonly children: ReactNode }) {
  return (
    <p className="bg-warning-soft text-warning-ink mb-3 rounded-md px-3 py-2 text-sm font-medium">
      {children}
    </p>
  );
}

function AddCustomerPicker({
  have,
  includeProspects,
  onAdd,
}: {
  readonly have: ReadonlySet<string>;
  readonly includeProspects: boolean;
  readonly onAdd: (c: { code: string; name: string }) => void;
}) {
  const result = useAtomValue(customerListAtom);
  const rows = AsyncResult.isSuccess(result) ? result.value : [];
  return (
    <Popover>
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
                .filter((c) => !c.inactive && (includeProspects || c.accountType !== "prospect"))
                .map((c) => {
                  const added = have.has(c.code);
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

/** Which items the increase raises (OrderlineBOX PCKm004's selections). */
function IncreaseLimits(form: DraftProps) {
  const { draft, set, readOnly } = form;
  const limits = limitsText(draft);
  const styles = useAtomValue(stylesAtom({}));
  const styleNos = AsyncResult.isSuccess(styles)
    ? [...new Set(styles.value.map((s) => s.styleNo))].sort()
    : [];
  if (draft.styleNo && !styleNos.includes(draft.styleNo)) styleNos.push(draft.styleNo);
  return (
    <Panel
      title="Items it raises"
      description={limits ? `Limited to: ${limits}` : "Every live and approved item"}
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
        <LabelledInput
          label="Raised before"
          type="date"
          value={draft.raisedBefore ?? ""}
          disabled={readOnly}
          onValue={(v) => set("raisedBefore", v || null)}
        />
      </FieldGrid>
      <div className="mt-3">
        <ChipRow>
          <DraftChip of="stockedOnly" {...form}>
            Only items with stock
          </DraftChip>
          <DraftChip of="includeProspects" {...form}>
            Include prospects
          </DraftChip>
        </ChipRow>
      </div>
      <Exclusions {...form} />
    </Panel>
  );
}
