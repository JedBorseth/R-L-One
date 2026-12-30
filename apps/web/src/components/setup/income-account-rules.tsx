import { useAtomSet } from "@effect/atom-react";
import type { IncomeAccountFor, IncomeAccountRule } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import {
  defaultAccountOf,
  IncomeAccountSelect,
  useIncomeAccounts,
} from "@/components/invoices/income-account";
import { Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import {
  incomeAccountRulesAtom,
  incomeAccountRulesKey,
  setIncomeAccountRuleAtom,
} from "@/rpc/finance";

const labels: Record<Exclude<IncomeAccountFor, "style">, string> = {
  noStyle: "Items with no style (bought-in goods)",
  pallets: "Pallets charged",
  orderCharge: "Charges on an order",
  freight: "Freight",
};

const nameOf = (rule: IncomeAccountRule) =>
  rule.appliesTo === "style"
    ? [`Style ${rule.styleNo}`, rule.styleDescription].filter(Boolean).join(" · ")
    : labels[rule.appliesTo];

const keyOf = (rule: IncomeAccountRule) => `${rule.appliesTo}:${rule.styleNo}`;

/** The income account invoice lines get by what they bill, below the accounts themselves. */
export function IncomeAccountRules() {
  return (
    <Section
      title="What goes to each account"
      description="A new invoice line gets the account set here for the style of its item, or for what the line is. An account chosen on the line itself comes first. Lines already on invoices keep theirs."
    >
      <QueryView atom={incomeAccountRulesAtom}>{(rules) => <Rules rules={rules} />}</QueryView>
    </Section>
  );
}

function Rules({ rules }: { readonly rules: ReadonlyArray<IncomeAccountRule> }) {
  const canSet = useAccess().canCall("setIncomeAccountRule");
  const fallback = defaultAccountOf(useIncomeAccounts());
  const usual = fallback ? `The default (${fallback})` : "The default account";
  const columns: ReadonlyArray<Column<IncomeAccountRule>> = [
    { header: "Invoice lines for", cell: nameOf, sort: nameOf, wrap: true },
    {
      header: "Income account",
      cell: (r) =>
        canSet ? (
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
