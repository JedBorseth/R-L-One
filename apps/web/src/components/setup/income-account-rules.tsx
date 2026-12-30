import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  earnsIncome,
  type IncomeAccountFor,
  type IncomeAccountRule,
  type ItemAccounts,
  keepsStock,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useDirtyDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { cellWithNote } from "@/components/data-table/condensed";
import {
  defaultAccountOf,
  IncomeAccountSelect,
  useIncomeAccounts,
} from "@/components/invoices/income-account";
import { OneLine } from "@/components/one-line";
import { Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { PartPicker } from "@/components/stock/part-picker";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import {
  incomeAccountRulesAtom,
  incomeAccountRulesKey,
  itemAccountsAtom,
  setIncomeAccountRuleAtom,
  setItemAccountsAtom,
} from "@/rpc/finance";
import { stockPartsAtom } from "@/rpc/stock";

const labels: Record<Exclude<IncomeAccountFor, "style">, string> = {
  noStyle: "Items with no style (bought-in goods)",
  pallets: "Pallets charged",
  orderCharge: "Charges on an order",
  freight: "Freight",
  deposits: "Deposits",
  board: "Board in stock",
  rolls: "Rolls in stock",
  supplies: "Other supplies in stock",
};

const nameOf = (rule: IncomeAccountRule) =>
  rule.appliesTo === "style"
    ? [`Style ${rule.styleNo}`, rule.styleDescription].filter(Boolean).join(" · ")
    : labels[rule.appliesTo];

const keyOf = (rule: IncomeAccountRule) => `${rule.appliesTo}:${rule.styleNo}`;

/**
 * The accounts each kind of thing goes to, below the accounts themselves: where its invoice lines
 * go, what its stock is held in and what it is charged to once sold; then the items that differ.
 */
export function IncomeAccountRules() {
  return (
    <>
      <Section
        title="What goes to each account"
        description="A new invoice line gets the income account set here for the style of its item, or for what the line is. An account chosen on the line itself comes first, then the item's own. Lines already on invoices keep theirs. The stock account is what Inventory value totals by."
      >
        <QueryView atom={incomeAccountRulesAtom}>{(rules) => <Rules rules={rules} />}</QueryView>
      </Section>
      <OwnAccounts />
    </>
  );
}

function Rules({ rules }: { readonly rules: ReadonlyArray<IncomeAccountRule> }) {
  const canSet = useAccess().canCall("setIncomeAccountRule");
  const fallback = defaultAccountOf(useIncomeAccounts());
  const usual = fallback ? `The default (${fallback})` : "The default account";
  const columns: ReadonlyArray<Column<IncomeAccountRule>> = [
    {
      header: "For",
      cell: (r) => <OneLine className="max-w-72">{nameOf(r)}</OneLine>,
      sort: nameOf,
    },
    {
      header: "Income account",
      cell: (r) =>
        !earnsIncome(r.appliesTo) ? (
          <span className="text-muted-foreground">Not sold</span>
        ) : canSet ? (
          <RuleSelect rule={r} usual={usual} />
        ) : r.incomeAccount === null ? (
          usual
        ) : (
          <>
            {[r.incomeAccount, r.incomeAccountName].filter(Boolean).join(" · ")}
            <Retired rule={r} />
          </>
        ),
      sort: (r) => r.incomeAccount,
    },
    {
      header: "Stock account",
      cell: (r) => <LedgerAccountCell rule={r} field="assetAccount" canSet={canSet} />,
      sort: (r) => r.assetAccount,
    },
    {
      header: "Cost of sales account",
      cell: (r) => <LedgerAccountCell rule={r} field="costAccount" canSet={canSet} />,
      sort: (r) => r.costAccount,
    },
  ];
  return <DataTable rows={rules} columns={columns} rowKey={keyOf} />;
}

function Retired({ rule }: { readonly rule: IncomeAccountRule }) {
  if (rule.accountActive) return null;
  return (
    <p className="text-warning-ink text-xs">
      {rule.incomeAccount} is retired, so these lines go to the default account.
    </p>
  );
}

function RuleSelect({ rule, usual }: { readonly rule: IncomeAccountRule; readonly usual: string }) {
  const accounts = useIncomeAccounts();
  const set = useAtomSet(setIncomeAccountRuleAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const choose = async (code: string) => {
    setError(null);
    const exit = await set({
      payload: {
        appliesTo: rule.appliesTo,
        ...(rule.appliesTo === "style" ? { styleNo: rule.styleNo } : {}),
        incomeAccount: code === "" ? null : code,
      },
      reactivityKeys: [incomeAccountRulesKey],
    });
    if (Exit.isFailure(exit)) setError(describeExit(exit));
  };
  return (
    <div className="grid gap-1">
      <IncomeAccountSelect
        className="w-72"
        label={`Income account for ${nameOf(rule)}`}
        accounts={accounts}
        allowNone
        noneLabel={usual}
        value={rule.incomeAccount ?? ""}
        onChange={(code) => void choose(code)}
      />
      <Retired rule={rule} />
      {error && <ErrorMessage message={error} />}
    </div>
  );
}

const ledgerLabels = { assetAccount: "Stock account", costAccount: "Cost of sales account" };

/** An account by its number in the books, saved on leaving the box. */
function LedgerAccountCell({
  rule,
  field,
  canSet,
}: {
  readonly rule: IncomeAccountRule;
  readonly field: "assetAccount" | "costAccount";
  readonly canSet: boolean;
}) {
  const set = useAtomSet(setIncomeAccountRuleAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const saved = rule[field];
  if (!keepsStock(rule.appliesTo)) return <span className="text-muted-foreground">—</span>;
  if (!canSet) return saved || "—";
  const save = async (typed: string) => {
    const account = typed.trim();
    if (account === saved) return;
    setError(null);
    const exit = await set({
      payload: {
        appliesTo: rule.appliesTo,
        ...(rule.appliesTo === "style" ? { styleNo: rule.styleNo } : {}),
        [field]: account,
      },
      reactivityKeys: [incomeAccountRulesKey],
    });
    if (Exit.isFailure(exit)) setError(describeExit(exit));
  };
  return (
    <div className="grid gap-1">
      <Input
        // Starts again from what is saved, should another person change it.
        key={saved}
        defaultValue={saved}
        maxLength={40}
        className="w-36"
        aria-label={`${ledgerLabels[field]} for ${nameOf(rule)}`}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => void save(e.currentTarget.value)}
      />
      {error && <ErrorMessage message={error} />}
    </div>
  );
}

/** The items that do not follow their style. */
function OwnAccounts() {
  const access = useAccess();
  // The part list is what an item is picked from.
  const canSet = access.canCall("setItemAccounts") && access.canCall("pageParts");
  const [editing, setEditing] = useState<ItemAccounts | "new" | null>(null);
  const account = (own: string | null, styles: string | null) =>
    own ? (
      <div className={cellWithNote}>
        <span>{own}</span>
        {own !== styles && (
          <span className="text-warning-ink text-xs">
            {styles ? `Style: ${styles}` : "Style: none"}
          </span>
        )}
      </div>
    ) : (
      <span className="text-muted-foreground">{styles || "—"}</span>
    );
  const columns: ReadonlyArray<Column<ItemAccounts>> = [
    {
      header: "Item",
      cell: (i) => <span className="font-medium">{i.partNo}</span>,
      sort: (i) => i.partNo,
    },
    {
      header: "Description",
      cell: (i) => <OneLine>{i.description}</OneLine>,
      sort: (i) => i.description,
      priority: 1,
    },
    { header: "Style", cell: (i) => i.styleNo || "—", sort: (i) => i.styleNo },
    {
      header: "Income account",
      cell: (i) => account(i.incomeAccount, i.styleIncomeAccount),
      sort: (i) => i.incomeAccount ?? "",
    },
    {
      header: "Stock account",
      cell: (i) => account(i.assetAccount, i.styleAssetAccount),
      sort: (i) => i.assetAccount,
    },
    {
      header: "Cost of sales account",
      cell: (i) => account(i.costAccount, i.styleCostAccount),
      sort: (i) => i.costAccount,
    },
  ];
  return (
    <Section
      title="Items with their own accounts"
      description="These come before their style's. One in amber is not the account its style has: check which is right."
      actions={
        canSet ? (
          <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
            <PlusIcon />
            Add item
          </Button>
        ) : undefined
      }
    >
      <QueryView atom={itemAccountsAtom}>
        {(items) => (
          <DataTable
            rows={items}
            columns={columns}
            rowKey={(i) => i.partId}
            onRowClick={canSet ? setEditing : undefined}
            empty="Every item follows its style."
          />
        )}
      </QueryView>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing === null || editing === "new" ? "An item's own accounts" : editing.partNo}
            </DialogTitle>
            <DialogDescription>
              Leave an account empty to follow the item's style. With all three empty the item comes
              off this list.
            </DialogDescription>
          </DialogHeader>
          {editing !== null && (
            <OwnAccountsForm
              item={editing === "new" ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function OwnAccountsForm({
  item,
  onDone,
}: {
  readonly item: ItemAccounts | null;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setItemAccountsAtom, { mode: "promiseExit" });
  const accounts = useIncomeAccounts();
  const parts = AsyncResult.getOrElse(useAtomValue(stockPartsAtom), () => []);
  const [start] = useState({
    partId: item?.partId ?? 0,
    incomeAccount: item?.incomeAccount ?? "",
    assetAccount: item?.assetAccount ?? "",
    costAccount: item?.costAccount ?? "",
  });
  const [draft, setDraft] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDirtyDialog(draft !== start);
  const change = (patch: Partial<typeof start>) => setDraft((prev) => ({ ...prev, ...patch }));

  const submit = async () => {
    if (draft.partId === 0) return setError("Choose the item.");
    setBusy(true);
    setError(null);
    const exit = await save({
      payload: {
        partId: draft.partId,
        incomeAccount: draft.incomeAccount || null,
        assetAccount: draft.assetAccount.trim(),
        costAccount: draft.costAccount.trim(),
      },
      reactivityKeys: [incomeAccountRulesKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeExit(exit));
    onDone();
  };

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {item === null && (
        <div className="grid gap-1.5">
          <Label htmlFor="own-accounts-part">Item</Label>
          <PartPicker
            id="own-accounts-part"
            parts={parts}
            value={draft.partId}
            onChange={(partId) => change({ partId })}
            placeholder="Choose an item…"
          />
        </div>
      )}
      <div className="grid gap-1.5">
        <Label>Income account</Label>
        <IncomeAccountSelect
          label="Income account"
          accounts={accounts}
          allowNone
          noneLabel="Its style's"
          value={draft.incomeAccount}
          onChange={(incomeAccount) => change({ incomeAccount })}
        />
      </div>
      {(["assetAccount", "costAccount"] as const).map((field) => (
        <div key={field} className="grid gap-1.5">
          <Label htmlFor={`own-${field}`}>{ledgerLabels[field]}</Label>
          <Input
            id={`own-${field}`}
            maxLength={40}
            value={draft[field]}
            onChange={(e) => change({ [field]: e.target.value })}
          />
        </div>
      ))}
      {error && <ErrorMessage message={error} />}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onDone}>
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
