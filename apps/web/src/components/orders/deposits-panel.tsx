import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { OrderDeposit, OrderDeposits, SalesOrder } from "@rl-one/domain";
import { roundMoney, toCents } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, Loader2Icon, PlusIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import {
  defaultAccountOf,
  IncomeAccountSelect,
  useIncomeAccounts,
} from "@/components/invoices/income-account";
import { InvoiceStatusBadge } from "@/components/invoices/invoice-meta";
import { InvoiceLink, OrderLink } from "@/components/links";
import { PriceInput } from "@/components/price-input";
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
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatMoneyIn } from "@/lib/format";
import { cadTwin } from "@/lib/price-twin";
import { queryIf } from "@/rpc/allowed";
import { incomeAccountRulesAtom } from "@/rpc/finance";
import {
  createDepositMutation,
  invoicesKey,
  moveDepositMutation,
  orderDepositsAtom,
} from "@/rpc/invoices";
import { salesOrdersKey } from "@/rpc/orders";

/**
 * The order's deposits: what each billed, what its invoices have taken off so far, and what is
 * left. A deposit is billed before the goods ship; every invoice for the order then takes off
 * what is left of it. What is left over can go to another order of the customer's.
 */
export function DepositsPanel({ order }: { readonly order: SalesOrder }) {
  const { can, canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("orderDeposits"), () => orderDepositsAtom(order.orderNo)),
  );
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<OrderDeposit | null>(null);
  const found = AsyncResult.isSuccess(result) ? result.value : null;
  if (found === null) return null;
  const mayCreate =
    order.status === "open" && canCall("createDeposit") && (found.mostDeposit ?? 0) > 0;
  if (found.deposits.length === 0 && !mayCreate) return null;
  const inCurrency = (value: number | null) => formatMoneyIn(value, order);
  const here = found.deposits.filter((d) => d.orderNo === order.orderNo);
  const left = here.reduce((sum, d) => sum + (d.left ?? 0), 0);
  return (
    <Panel
      title="Deposits"
      description="Billed before the goods ship, then taken off the order's invoices"
      action={
        mayCreate && (
          <Button size="sm" variant="ghost" onClick={() => setCreating(true)}>
            <PlusIcon />
            New deposit
          </Button>
        )
      }
    >
      {found.deposits.length === 0 ? (
        <p className="text-muted-foreground text-sm">No deposits.</p>
      ) : (
        <ul className="divide-border/70 -my-2 divide-y" data-testid="order-deposits">
          {found.deposits.map((d) => (
            <li key={d.invoiceNo} className="py-2.5 text-sm compact:py-1">
              <div className="flex items-center gap-2">
                <InvoiceLink invoiceNo={d.invoiceNo}>Invoice {d.invoiceNo}</InvoiceLink>
                <InvoiceStatusBadge status={d.status} />
                {can("prices.view") && (
                  <span className="ml-auto font-medium tabular">{inCurrency(d.amount)}</span>
                )}
              </div>
              <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
                <span>{formatDate(d.invoiceDate)}</span>
                {can("prices.view") && (
                  <span className="tabular">
                    {inCurrency(d.used)} taken off
                    {(d.credited ?? 0) > 0 && `, ${inCurrency(d.credited)} credited`},{" "}
                    {inCurrency(d.left)} left
                  </span>
                )}
                {d.orderNo !== order.orderNo && (
                  <span>
                    What is left is on <OrderLink orderNo={d.orderNo}>order {d.orderNo}</OrderLink>
                  </span>
                )}
                {d.orderNo === order.orderNo &&
                  d.raisedOnOrderNo !== null &&
                  d.raisedOnOrderNo !== order.orderNo && (
                    <span>
                      From{" "}
                      <OrderLink orderNo={d.raisedOnOrderNo}>order {d.raisedOnOrderNo}</OrderLink>
                    </span>
                  )}
                {d.orderNo === order.orderNo && (d.left ?? 0) > 0 && canCall("moveDeposit") && (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="ml-auto"
                    aria-label={`Move what is left of deposit ${d.invoiceNo}`}
                    onClick={() => setMoving(d)}
                  >
                    Move
                  </Button>
                )}
              </div>
            </li>
          ))}
          {can("prices.view") && (
            <li className="flex justify-between py-2.5 text-sm font-medium compact:py-1">
              <span>Left to take off</span>
              <span className="tabular" data-testid="deposit-left">
                {inCurrency(left)}
              </span>
            </li>
          )}
        </ul>
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-md">
          {creating && (
            <NewDeposit order={order} deposits={found} onClose={() => setCreating(false)} />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={moving !== null} onOpenChange={(open) => !open && setMoving(null)}>
        <DialogContent className="sm:max-w-md">
          {moving && <MoveDeposit order={order} deposit={moving} onClose={() => setMoving(null)} />}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

const Problem = ({ children }: { readonly children: ReactNode }) => (
  <p
    role="alert"
    className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-md px-3 py-2 text-sm"
  >
    <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
    {children}
  </p>
);

function NewDeposit({
  order,
  deposits,
  onClose,
}: {
  readonly order: SalesOrder;
  readonly deposits: OrderDeposits;
  readonly onClose: () => void;
}) {
  const id = useId();
  const create = useAtomSet(createDepositMutation, { mode: "promiseExit" });
  const accounts = useIncomeAccounts();
  // Where Setup says deposits go, unless that account has been retired.
  const rules = AsyncResult.getOrElse(useAtomValue(incomeAccountRulesAtom), () => []);
  const rule = rules.find((r) => r.appliesTo === "deposits");
  const usual = (rule?.accountActive && rule.incomeAccount) || defaultAccountOf(accounts);
  const [by, setBy] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  const [account, setAccount] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inCurrency = (amount: number | null) => formatMoneyIn(amount, order);

  const typed = value.trim() === "" ? Number.NaN : Number(value);
  const orderValue = deposits.orderValue ?? 0;
  const most = deposits.mostDeposit ?? 0;
  const amount = by === "amount" ? toCents(typed) / 100 : roundMoney((orderValue * typed) / 100);

  const save = async () => {
    if (!(typed > 0) || (by === "percent" && typed > 100)) {
      setError(by === "percent" ? "Enter a percentage from 0 to 100." : "Enter an amount above 0.");
      return;
    }
    if (toCents(amount) > toCents(most)) {
      setError(`The order has ${inCurrency(most)} left to bill a deposit on.`);
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await create({
      payload: {
        salesOrderNo: order.orderNo,
        of: by === "percent" ? { percent: typed } : { amount: typed },
        ...(account === null || account === "" ? {} : { incomeAccount: account }),
      },
      reactivityKeys: [invoicesKey, salesOrdersKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    toast.success(`Deposit invoice ${exit.value.invoiceNo} raised`, {
      description: `${inCurrency(exit.value.total)} with tax. It waits for accounting to issue.`,
    });
    onClose();
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>New deposit on order {order.orderNo}</DialogTitle>
        <DialogDescription>
          Raises an invoice for the deposit now. The order's own invoices bill what ships, and take
          the deposit off until it is used up.
        </DialogDescription>
      </DialogHeader>
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        aria-label="Deposit by"
        value={by}
        onValueChange={(v) => v && setBy(v as "percent" | "amount")}
      >
        <ToggleGroupItem value="percent" className="px-3 text-xs">
          Percentage
        </ToggleGroupItem>
        <ToggleGroupItem value="amount" className="px-3 text-xs">
          Amount
        </ToggleGroupItem>
      </ToggleGroup>
      <div className="grid gap-2">
        <Label htmlFor={id}>
          {by === "percent"
            ? "Percentage of the order"
            : `Amount before tax (${order.currencyCode})`}
        </Label>
        <PriceInput
          twin={by === "amount" ? cadTwin(order) : null}
          decimals={2}
          id={id}
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          className="tabular"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <p className="text-muted-foreground text-xs" data-testid="deposit-amount">
          {by === "percent" && typed > 0
            ? `${inCurrency(amount)} of ${inCurrency(orderValue)}, before tax.`
            : `The order comes to ${inCurrency(orderValue)} before tax; at most ${inCurrency(most)} can still be billed as a deposit.`}
        </p>
      </div>
      {accounts.length > 0 && (
        <div className="grid gap-2">
          <Label>Income account</Label>
          <IncomeAccountSelect
            label="Income account"
            accounts={accounts}
            value={account ?? usual}
            onChange={setAccount}
          />
        </div>
      )}
      {error && <Problem>{error}</Problem>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Raise deposit invoice
        </Button>
      </DialogFooter>
    </form>
  );
}

function MoveDeposit({
  order,
  deposit,
  onClose,
}: {
  readonly order: SalesOrder;
  readonly deposit: OrderDeposit;
  readonly onClose: () => void;
}) {
  const id = useId();
  const move = useAtomSet(moveDepositMutation, { mode: "promiseExit" });
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!/^\d+$/.test(number.trim())) {
      setError("Enter the order number.");
      return;
    }
    setBusy(true);
    setError(null);
    const exit = await move({
      payload: { invoiceNo: deposit.invoiceNo, salesOrderNo: Number(number.trim()) },
      reactivityKeys: [invoicesKey, salesOrdersKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    toast.success(`What is left of deposit ${deposit.invoiceNo} is on order ${number.trim()} now`);
    onClose();
  };
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>Move what is left of deposit {deposit.invoiceNo}</DialogTitle>
        <DialogDescription>
          {formatMoneyIn(deposit.left, order)} is taken off the invoices of another open order of
          the same customer instead. Invoices that took some off already keep it.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={id}>Order number</Label>
        <Input
          reads="text"
          id={id}
          inputMode="numeric"
          autoComplete="off"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
        />
      </div>
      {error && <Problem>{error}</Problem>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Move deposit
        </Button>
      </DialogFooter>
    </form>
  );
}
