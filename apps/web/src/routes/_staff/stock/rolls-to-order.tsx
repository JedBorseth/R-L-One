import { IsoDate, LB_PER_TON, type RollOrderLine, type RollOrderProposal } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { AlertTriangleIcon, PackageIcon, SettingsIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Code, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { Labelled } from "@/components/field-box";
import { Page, Section } from "@/components/page";
import { PriceInput } from "@/components/price-input";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { column, figures, LabelledInput } from "@/components/setup/setup-parts";
import { formatRollWidth, formatTons } from "@/components/stock/roll-figures";
import { some } from "@/components/tooling/columns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { useReportEditing } from "@/lib/editing";
import { formatInteger, formatMoneyIn, moneyUnit } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { cadTwin } from "@/lib/price-twin";
import { useSave } from "@/lib/use-save";
import { raiseRollStockOrderAtom, rollStockKeys, rollStockToOrderAtom } from "@/rpc/roll-stock";

/**
 * Roll stock to order (Trello card 72): for each roll supplier, what each stocked width is short
 * (open job demand plus its minimum, less on hand and on order) and a full truck proposed:
 * shortages first, then the most-used widths up to the truck's minimum, within its maximum.
 * The buyer edits the rolls and raises one roll PO per supplier; goods in books each roll in at
 * its actual weight.
 */
export const Route = createFileRoute("/_staff/stock/rolls-to-order")({
  component: RollsToOrderPage,
});

const toIsoDate = Schema.decodeUnknownSync(IsoDate);
const lineKey = (l: RollOrderLine) => `${l.grade}|${l.widthIn}`;
const tonsOfLbs = (lbs: number) => formatTons(lbs / LB_PER_TON);

function RollsToOrderPage() {
  return (
    <Page
      tabs={<ToOrderTabs current="rolls" />}
      title="Roll stock to order"
      description="A full truck for each roll supplier: what each width is short first, then the most-used widths. Edit the rolls, then raise one roll PO."
      actions={
        <Button asChild size="sm" variant="outline" className="h-8">
          <Link to="/stock/rolls">
            <PackageIcon />
            Roll stock
          </Link>
        </Button>
      }
    >
      <QueryView atom={rollStockToOrderAtom}>
        {(proposals) =>
          proposals.length === 0 ? (
            <Section title="No roll suppliers">
              <p className="text-muted-foreground text-sm">
                Name the supplier on each roll grade in Setup, Roll grades, with the widths you
                stock, their minimums and what a full roll weighs.{" "}
                <Link to="/setup/roll-grades" className="underline">
                  <SettingsIcon className="inline size-3.5" /> Roll grades
                </Link>
              </p>
            </Section>
          ) : (
            proposals.map((p) => <SupplierTruck key={p.supplierCode} proposal={p} />)
          )
        }
      </QueryView>
    </Page>
  );
}

function SupplierTruck({ proposal }: { readonly proposal: RollOrderProposal }) {
  const id = useId();
  const canRaise = useAccess().canCall("raiseRollStockOrder");
  const raise = useSave(raiseRollStockOrderAtom, rollStockKeys);
  const navigate = useNavigate();
  const { buying } = useCadRates();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [price, setPrice] = useState("");
  const [dueOn, setDueOn] = useState("");
  const dirty = Object.keys(edits).length > 0 || price !== "" || dueOn !== "";
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);

  const reset = () => {
    setEdits({});
    setPrice("");
    setDueOn("");
  };

  const rollsOf = (l: RollOrderLine) => {
    const typed = edits[lineKey(l)];
    if (typed === undefined) return l.rolls;
    const n = Number(typed);
    return Number.isInteger(n) && n >= 0 ? n : Number.NaN;
  };
  const rolls = proposal.lines.map(rollsOf);
  const valid = rolls.every((n) => Number.isFinite(n));
  const totalRolls = valid ? rolls.reduce((s, n) => s + n, 0) : 0;
  const totalLbs = valid ? proposal.lines.reduce((s, l, i) => s + rolls[i]! * l.rollLbs, 0) : 0;
  const overRolls = proposal.maxRolls !== null && totalRolls > proposal.maxRolls;
  const overLbs = proposal.maxLbs !== null && totalLbs > proposal.maxLbs;
  const underTruck = totalRolls > 0 && totalRolls < proposal.minRolls;

  const submit = async () => {
    if (!valid) return raise.refuse("Rolls are whole numbers");
    const lines = proposal.lines
      .map((l, i) => ({ grade: l.grade, widthIn: l.widthIn, rolls: rolls[i]! }))
      .filter((l) => l.rolls > 0);
    if (lines.length === 0) return raise.refuse("Order at least one roll");
    const perTon = price.trim() === "" ? undefined : Number(price.replace(/[$,]/g, ""));
    if (perTon !== undefined && !(Number.isFinite(perTon) && perTon >= 0)) {
      return raise.refuse("Enter the price per ton, or leave it blank for the last price paid");
    }
    const saved = await raise.run({
      supplierCode: proposal.supplierCode,
      lines,
      ...(perTon === undefined ? {} : { pricePerTon: perTon }),
      ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
    });
    if (!saved) return;
    const { poNo } = saved.value;
    toast.success(`Roll PO ${poNo} raised for ${proposal.supplierName}`);
    reset();
    void navigate({ to: "/purchasing/$poNo", params: { poNo: String(poNo) } });
  };

  const currency = buying(proposal);
  const lastPrice = lastPriceOf(proposal);
  const columns: ReadonlyArray<Column<RollOrderLine>> = [
    column(
      "Grade",
      (l) => l.grade,
      (grade) => <Code>{grade}</Code>,
    ),
    figures("Width", (l) => l.widthIn, formatRollWidth),
    figures("On hand", (l) => l.onHandLbs, tonsOfLbs, { priority: 1 }),
    figures("On order", (l) => l.onOrderLbs, some(tonsOfLbs), { priority: 1 }),
    figures("Job demand", (l) => l.demandLbs, some(tonsOfLbs), { priority: 1 }),
    figures("Min (rolls)", (l) => l.minRolls, formatInteger, { priority: 2 }),
    figures(
      "Short (rolls)",
      (l) => l.shortRolls,
      (rolls) => (rolls > 0 ? <span className="text-warning-ink font-medium">{rolls}</span> : "—"),
    ),
    {
      header: "To fill the truck",
      numeric: true,
      priority: 2,
      cell: (l) => (l.topUpRolls > 0 && edits[lineKey(l)] === undefined ? l.topUpRolls : "—"),
      sort: (l) => l.topUpRolls,
    },
    {
      header: "Rolls to order",
      numeric: true,
      cell: (l) => (
        <Input
          aria-label={`Rolls of ${l.grade} ${formatRollWidth(l.widthIn)}`}
          className="ml-auto h-8 w-20 text-right"
          inputMode="numeric"
          disabled={!canRaise}
          value={edits[lineKey(l)] ?? String(l.rolls)}
          onChange={(e) => setEdits((prev) => ({ ...prev, [lineKey(l)]: e.target.value }))}
        />
      ),
    },
    {
      header: "Weight",
      numeric: true,
      cell: (l) => {
        const n = rollsOf(l);
        return Number.isFinite(n) ? tonsOfLbs(n * l.rollLbs) : "—";
      },
    },
  ];
  const warnings = [
    underTruck && "Short of a full truck.",
    overRolls && "More rolls than the truck takes.",
    overLbs && "Heavier than the truck's weight limit.",
  ].filter((warning) => warning !== false);

  return (
    <Section
      title={proposal.supplierName}
      description={`A full truck is ${formatInteger(proposal.minRolls)} rolls${
        proposal.maxRolls === null ? "" : `, at most ${formatInteger(proposal.maxRolls)}`
      }${proposal.maxLbs === null ? "" : `, up to ${formatInteger(proposal.maxLbs)} lb`}.`}
      actions={
        proposal.shortWidths > 0 ? (
          <StatusBadge tone="warning">
            {proposal.shortWidths} {proposal.shortWidths === 1 ? "width" : "widths"} short
          </StatusBadge>
        ) : (
          <StatusBadge tone="success">Nothing short</StatusBadge>
        )
      }
    >
      {proposal.lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No widths stocked from this supplier: add them to its grades in Setup, Roll grades.
        </p>
      ) : (
        <div className="grid gap-4">
          <DataTable
            rows={proposal.lines}
            columns={columns}
            rowKey={lineKey}
            label={`Rolls to order from ${proposal.supplierName}`}
          />
          <p className="flex flex-wrap items-baseline justify-end gap-x-2 text-sm font-medium tabular">
            <span>Truck:</span>
            <span data-testid={`truck-rolls-${proposal.supplierCode}`}>
              {valid ? `${formatInteger(totalRolls)} rolls` : "—"}
            </span>
            <span>{valid ? `${tonsOfLbs(totalLbs)} (${formatInteger(totalLbs)} lb)` : "—"}</span>
          </p>
          {warnings.length > 0 && (
            <ul className="text-warning-ink grid gap-1 text-sm">
              {warnings.map((w) => (
                <li key={w} className="flex items-start gap-2">
                  <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                  {w}
                </li>
              ))}
            </ul>
          )}
          {canRaise && (
            <div className="flex flex-wrap items-end gap-3">
              <Labelled
                tight
                id={`${id}-price`}
                label={<>Price per ton ({moneyUnit(proposal.currencyCode)})</>}
              >
                <PriceInput
                  twin={cadTwin(currency)}
                  id={`${id}-price`}
                  className="h-8 w-36"
                  inputMode="decimal"
                  placeholder={lastPrice === null ? undefined : String(lastPrice)}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
                <span className="text-muted-foreground text-xs">
                  Blank: the last price paid
                  {lastPrice !== null && `, ${formatMoneyIn(lastPrice, currency)}`}
                </span>
              </Labelled>
              <LabelledInput
                tight
                id={`${id}-due`}
                label="Due"
                type="date"
                inputClass="h-8 w-40"
                value={dueOn}
                onValue={setDueOn}
              />
              {dirty && (
                <Button variant="ghost" size="sm" onClick={reset}>
                  Back to the proposal
                </Button>
              )}
              <Button
                size="sm"
                className="ml-auto"
                disabled={raise.busy || !valid || totalRolls === 0}
                onClick={() => void submit()}
              >
                Raise roll PO
              </Button>
            </div>
          )}
          <Refusal message={raise.error} />
        </div>
      )}
    </Section>
  );
}

/** The price per ton last paid, when every width's is the same; else null. */
const lastPriceOf = (p: RollOrderProposal) => {
  const prices = [
    ...new Set(p.lines.map((l) => l.lastPricePerTon).filter((v): v is number => v !== null)),
  ];
  return prices.length === 1 ? prices[0]! : null;
};
