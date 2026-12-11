import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { createCustomerAtom, customersAtom, customersKey } from "@/rpc-client";

export const Route = createFileRoute("/_staff/")({ component: CustomersPage });

function CustomersPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Customers</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          TanStack Start → AtomRpc → Effect RPC worker → @effect/sql-pg → Postgres
        </p>
      </header>
      <NewCustomerForm />
      {/* The query runs in the browser only: the server has no /rpc origin to call. */}
      <ClientOnly fallback={<LoadingCustomers />}>
        <CustomerTable />
      </ClientOnly>
    </main>
  );
}

function NewCustomerForm() {
  const createCustomer = useAtomSet(createCustomerAtom, { mode: "promiseExit" });
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const exit = await createCustomer({
      // The server re-validates with the same schema; branded here for the type.
      payload: { code: code.trim().toUpperCase() as never, name: name.trim() },
      reactivityKeys: [customersKey],
    });
    if (Exit.isSuccess(exit)) {
      setCode("");
      setName("");
    } else {
      setError("Could not create the customer. Is the code already taken, or not A–Z/0–9?");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>New customer</CardTitle>
        <CardDescription>Account codes are 1–10 letters or digits.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="grid gap-2 sm:w-40">
            <Label htmlFor="code">Code</Label>
            <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <div className="grid flex-1 gap-2">
            <Label htmlFor="name">Name</Label>
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <Button type="submit">Add</Button>
        </form>
        {error && <p className="text-destructive mt-3 text-sm">{error}</p>}
      </CardContent>
    </Card>
  );
}

function LoadingCustomers() {
  return <p className="text-muted-foreground text-sm">Loading customers…</p>;
}

function CustomerTable() {
  const result = useAtomValue(customersAtom);

  return AsyncResult.builder(result)
    .onInitial(() => <LoadingCustomers />)
    .onFailure(() => <p className="text-destructive text-sm">Couldn't load customers.</p>)
    .onSuccess((customers) =>
      customers.length === 0 ? (
        <p className="text-muted-foreground text-sm">No customers yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead className="text-right">Added</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {customers.map((c) => (
              <TableRow key={c.code}>
                <TableCell className="font-mono">{c.code}</TableCell>
                <TableCell>{c.name}</TableCell>
                <TableCell className="text-right">{c.createdAt.toLocaleDateString()}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ),
    )
    .render();
}
