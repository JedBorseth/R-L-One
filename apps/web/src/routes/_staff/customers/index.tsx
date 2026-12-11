import { useAtomSet } from "@effect/atom-react";
import { CustomerAccountType, type CustomerCode, type CustomerSummary } from "@rl-one/domain";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type FormEvent, useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describeExit } from "@/lib/errors";
import { date, text } from "@/lib/format";
import { keys, RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const CustomersSearch = Schema.Struct({
  q: Schema.optional(Schema.String),
  type: Schema.optional(CustomerAccountType),
  inactive: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/customers/")({
  validateSearch: Schema.toStandardSchemaV1(CustomersSearch),
  component: CustomersPage,
});

const columns: ReadonlyArray<Column<CustomerSummary>> = [
  { header: "Code", cell: (c) => <CustomerLink code={c.code} /> },
  { header: "Name", cell: (c) => c.name },
  {
    header: "Type",
    cell: (c) => (c.accountType === "prospect" ? <StatusBadge status="prospect" /> : "Customer"),
  },
  { header: "Postcode", cell: (c) => text(c.postcode) },
  { header: "Phone", cell: (c) => text(c.phone) },
  { header: "Rep", cell: (c) => text(c.repCode) },
  {
    header: "Credit",
    cell: (c) => (
      <span className="flex gap-1">
        <StatusBadge status={c.creditStatus} />
        {c.inactive && <StatusBadge status="inactive" />}
      </span>
    ),
  },
  { header: "Added", cell: (c) => date(c.createdAt.toISOString().slice(0, 10)), numeric: true },
];

function CustomersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query(
    "listCustomers",
    {
      ...(search.q ? { search: search.q } : {}),
      ...(search.type ? { accountType: search.type } : {}),
      ...(search.inactive ? {} : { inactive: false }),
      limit: LIMIT,
    },
    { reactivityKeys: [keys.customers] },
  );

  return (
    <Page
      title="Customers"
      description="Customer and prospect accounts (OrderlineBOX Customer Details and Prospect Details)."
    >
      <NewCustomerForm />
      <Section title="Accounts">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Search"
              placeholder="Code, name or postcode"
              value={search.q ?? ""}
              onChange={(q) => setSearch({ q: q || undefined })}
            />
            <SelectFilter
              label="Type"
              value={search.type}
              options={CustomerAccountType.literals}
              onChange={(type) => setSearch({ type })}
            />
            <CheckboxFilter
              label="Include inactive"
              checked={search.inactive ?? false}
              onChange={(inactive) => setSearch({ inactive: inactive || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(customers) => (
              <DataTable
                rows={customers}
                columns={columns}
                rowKey={(c) => c.code}
                limit={LIMIT}
                empty="No customers yet."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}

const createCustomerAtom = RlOneClient.mutation("createCustomer");

function NewCustomerForm() {
  const createCustomer = useAtomSet(createCustomerAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [prospect, setProspect] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const accountCode = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,10}$/.test(accountCode)) {
      setError("Account codes are 1–10 letters or digits.");
      return;
    }
    setError(null);
    setPending(true);
    const exit = await createCustomer({
      payload: {
        code: accountCode as CustomerCode,
        name: name.trim(),
        accountType: prospect ? "prospect" : "customer",
      },
      reactivityKeys: [keys.customers],
    });
    setPending(false);
    const message = describeExit(exit);
    if (message) {
      setError(message);
      return;
    }
    setCode("");
    setName("");
    await navigate({ to: "/customers/$code", params: { code: accountCode } });
  };

  return (
    <Section title="New account" description="Account codes are 1–10 letters or digits.">
      <form onSubmit={submit} className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div className="grid gap-2 sm:w-40">
          <Label htmlFor="new-code">Code</Label>
          <Input id="new-code" value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className="grid flex-1 gap-2">
          <Label htmlFor="new-name">Name</Label>
          <Input id="new-name" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <CheckboxFilter label="Prospect" checked={prospect} onChange={setProspect} />
        <Button type="submit" disabled={pending}>
          Add
        </Button>
      </form>
      {error && (
        <div className="mt-3">
          <ErrorMessage message={error} />
        </div>
      )}
    </Section>
  );
}
