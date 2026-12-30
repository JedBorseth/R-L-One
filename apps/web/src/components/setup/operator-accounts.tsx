import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { OperatorAccount, ReferenceCode } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type FormEvent, useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { StaffInput } from "@/components/staff-input";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { operatorAccountKeys, operatorAccountsAtom, setOperatorAccountAtom } from "@/rpc/floor";
import { operatorsAtom } from "@/rpc/production";

/** Which Microsoft 365 account each operator signs in with on the shop-floor tablets. */
export function OperatorAccounts() {
  return (
    <Section
      title="Operator accounts"
      description="An operator signed in with a linked account is put on every timer they start. An account with no link picks an operator on the tablet."
    >
      <QueryView atom={operatorAccountsAtom}>{(links) => <Operators links={links} />}</QueryView>
    </Section>
  );
}

function Operators({ links }: { readonly links: ReadonlyArray<OperatorAccount> }) {
  const { canCall } = useAccess();
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const columns: ReadonlyArray<Column<ReferenceCode>> = [
    {
      header: "Code",
      cell: (o) => <span className="font-mono">{o.code}</span>,
      sort: (o) => o.code,
    },
    { header: "Operator", cell: (o) => o.description || "—", sort: (o) => o.description },
    {
      header: "Microsoft 365 account",
      cell: (o) => {
        const email = links.find((l) => l.operatorCode === o.code)?.email ?? null;
        if (!canCall("setOperatorAccount")) return email ?? "Not linked";
        return <AccountForm key={email} operator={o} email={email} />;
      },
    },
  ];
  return (
    <DataTable
      rows={operators}
      columns={columns}
      rowKey={(o) => o.code}
      empty="No operators yet."
    />
  );
}

function AccountForm({
  operator,
  email,
}: {
  readonly operator: ReferenceCode;
  readonly email: string | null;
}) {
  const save = useAtomSet(setOperatorAccountAtom, { mode: "promiseExit" });
  const [text, setText] = useState(email ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (next: string | null) => {
    setPending(true);
    setError(null);
    const exit = await save({
      payload: { operatorCode: operator.code, email: next },
      reactivityKeys: operatorAccountKeys,
    });
    setPending(false);
    if (Exit.isFailure(exit)) setError(describeExit(exit));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim().toLowerCase();
    void send(value === "" ? null : value);
  };
  return (
    <form onSubmit={submit} className="grid gap-1">
      <div className="flex items-center gap-2">
        <StaffInput
          fill="email"
          aria-label={`Account of ${operator.description || operator.code}`}
          placeholder="Not linked"
          className="h-8 w-72"
          value={text}
          onChange={setText}
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={pending || text.trim().toLowerCase() === (email ?? "")}
        >
          Save
        </Button>
        {email !== null && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => send(null)}
          >
            Unlink
          </Button>
        )}
      </div>
      {error && <ErrorMessage message={error} />}
    </form>
  );
}
