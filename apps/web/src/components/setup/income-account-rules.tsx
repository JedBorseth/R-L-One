import { useAtomValue } from "@effect/atom-react";
import {
  earnsIncome,
  type IncomeAccountFor,
  type IncomeAccountRule,
  type ItemAccounts,
  keepsStock,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { useDirtyDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { cellWithNote } from "@/components/data-table/condensed";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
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
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { useSave } from "@/lib/use-save";
import {
  incomeAccountRulesAtom,
  incomeAccountRulesKey,
  itemAccountsAtom,
  setIncomeAccountRuleAtom,
  setItemAccountsAtom,
} from "@/rpc/finance";
import { stockPartsAtom } from "@/rpc/stock";
import { column, LabelledInput, ListOf, oneLine, useRowDialog } from "./setup-parts";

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

const ledgerLabels = { assetAccount: "Stock account", costAccount: "Cost of sales account" };
const ledgerFields = ["assetAccount", "costAccount"] as const;

const nameOf = (rule: IncomeAccountRule) =>
  rule.appliesTo === "style"
    ? [`Style ${rule.styleNo}`, rule.styleDescription].filter(Boolean).join(" · ")
    : labels[rule.appliesTo];

const subjectOf = ({ appliesTo, styleNo }: IncomeAccountRule) => ({
  appliesTo,
  ...(appliesTo === "style" ? { styleNo } : {}),
});

const keyOf = (rule: IncomeAccountRule) => `${rule.appliesTo}:${rule.styleNo}`;

/**
 * Where each kind of thing is invoiced to, held and charged once sold; then the items that differ.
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
    ...ledgerFields.map((field) => ({
      header: ledgerLabels[field],
      cell: (r: IncomeAccountRule) => <LedgerAccountCell rule={r} field={field} canSet={canSet} />,
      sort: (r: IncomeAccountRule) => r[field],
    })),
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
  const save = useSave(setIncomeAccountRuleAtom, [incomeAccountRulesKey]);
  return (
    <div className="grid gap-1">
      <IncomeAccountSelect
        className="w-72"
        label={`Income account for ${nameOf(rule)}`}
        accounts={accounts}
        allowNone
        noneLabel={usual}
        value={rule.incomeAccount ?? ""}
        onChange={(code) => void save.run({ ...subjectOf(rule), incomeAccount: code || null })}
      />
      <Retired rule={rule} />
      {save.error && <ErrorMessage message={save.error} />}
    </div>
  );
}

/** An account by its number in the books, saved on leaving the box. */
function LedgerAccountCell({
  rule,
  field,
  canSet,
}: {
  readonly rule: IncomeAccountRule;
  readonly field: (typeof ledgerFields)[number];
  readonly canSet: boolean;
}) {
  const save = useSave(setIncomeAccountRuleAtom, [incomeAccountRulesKey]);
  const saved = rule[field];
  if (!keepsStock(rule.appliesTo)) return <span className="text-muted-foreground">—</span>;
  if (!canSet) return saved || "—";
  const keep = (typed: string) => {
    const account = typed.trim();
    if (account !== saved) void save.run({ ...subjectOf(rule), [field]: account });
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
        onBlur={(e) => keep(e.currentTarget.value)}
      />
      {save.error && <ErrorMessage message={save.error} />}
    </div>
  );
}

function OwnAccounts() {
  const access = useAccess();
  const canSet = access.canCall("setItemAccounts") && access.canCall("pageParts");
  const { on, row, open, add, edit, close, onOpenChange } = useRowDialog<ItemAccounts>();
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
    column(
      "Item",
      (i) => i.partNo,
      (partNo) => <span className="font-medium">{partNo}</span>,
    ),
    column("Description", (i) => i.description, oneLine, { priority: 1 }),
    column("Style", (i) => i.styleNo),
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
          <Button variant="outline" size="sm" onClick={add}>
            <PlusIcon />
            Add item
          </Button>
        ) : undefined
      }
    >
      <ListOf
        atom={itemAccountsAtom}
        columns={columns}
        rowKey={(i) => i.partId}
        onEdit={canSet && edit}
        empty="Every item follows its style."
      />
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHead title={row?.partNo ?? "An item's own accounts"}>
            Leave an account empty to follow the item's style. With all three empty the item comes
            off this list.
          </DialogHead>
          {on && <OwnAccountsForm item={on.row} onDone={close} />}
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
  const save = useSave(setItemAccountsAtom, [incomeAccountRulesKey]);
  const accounts = useIncomeAccounts();
  const parts = AsyncResult.getOrElse(useAtomValue(stockPartsAtom), () => []);
  const [start] = useState({
    partId: item?.partId ?? 0,
    incomeAccount: item?.incomeAccount ?? "",
    assetAccount: item?.assetAccount ?? "",
    costAccount: item?.costAccount ?? "",
  });
  const [draft, setDraft] = useState(start);
  useDirtyDialog(draft !== start);
  const change = (patch: Partial<typeof start>) => setDraft((prev) => ({ ...prev, ...patch }));

  const submit = async () => {
    if (draft.partId === 0) return save.refuse("Choose the item.");
    const done = await save.run({
      partId: draft.partId,
      incomeAccount: draft.incomeAccount || null,
      assetAccount: draft.assetAccount.trim(),
      costAccount: draft.costAccount.trim(),
    });
    if (done) onDone();
  };

  return (
    <form noValidate className="grid gap-4" onSubmit={submits(submit)}>
      {item === null && (
        <Labelled tight id="own-accounts-part" label="Item">
          <PartPicker
            id="own-accounts-part"
            parts={parts}
            value={draft.partId}
            onChange={(partId) => change({ partId })}
            placeholder="Choose an item…"
          />
        </Labelled>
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
      {ledgerFields.map((field) => (
        <LabelledInput
          key={field}
          tight
          id={`own-${field}`}
          label={ledgerLabels[field]}
          maxLength={40}
          value={draft[field]}
          onValue={(account) => change({ [field]: account })}
        />
      ))}
      {save.error && <ErrorMessage message={save.error} />}
      <DialogButtons onCancel={onDone} locked={save.busy} save="Save" busy={save.busy} />
    </form>
  );
}
