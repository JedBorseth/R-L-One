import { useAtomValue } from "@effect/atom-react";
import type { Attachment, PurchaseOrder, PurchaseOrderLine } from "@rl-one/domain";
import { HOME_CURRENCY } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Panel } from "@/components/app/page";
import { RecordFiles } from "@/components/app/record-files";
import { SectionHeading } from "@/components/print/print-page";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { attachmentsQuery } from "@/rpc/attachments";

/**
 * Tooling POs (Trello card 69): steel dies and print plates bought on their own PO, tied to the
 * register, the items and the job. What each line buys, the files that go to the maker with it,
 * and what it costs next to what the customer is charged.
 */

/** "Die RL-0310 · for ZZ0001": what a tooling line buys, under its description. */
export function ToolingLineDetail({ line }: { readonly line: PurchaseOrderLine }) {
  const t = line.tooling;
  if (!t) return null;
  const what = t.kind === "die" ? "Die" : "Plates";
  return (
    <div
      className="text-muted-foreground flex flex-wrap gap-x-2 text-xs"
      data-testid="po-line-tooling"
    >
      <span>
        {t.toolingId !== null ? (
          <Link
            to={t.kind === "die" ? "/tooling/dies" : "/tooling/plates"}
            search={{ q: t.number }}
            className="hover:text-foreground underline-offset-4 hover:underline"
          >
            {what} {t.number}
          </Link>
        ) : (
          <>
            New {t.kind === "die" ? "die" : "plates"}
            {t.number ? ` ${t.number}` : ", number to come"}
          </>
        )}
      </span>
      {t.dieType && <span>{t.dieTypeName ?? t.dieType}</span>}
      {t.colours.length > 0 && <span>{t.colours.join(", ")}</span>}
      {t.specNos.length > 0 && (
        <span>
          for{" "}
          {t.specNos.map((no, i) => (
            <span key={no}>
              {i > 0 && ", "}
              <Link
                to="/specs/$specNo"
                params={{ specNo: no }}
                className="hover:text-foreground underline-offset-4 hover:underline"
              >
                {no}
              </Link>
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

/** A line's cost in the home currency: its own value on a home-currency PO. */
const costOf = (order: PurchaseOrder, line: PurchaseOrderLine) =>
  order.currencyCode === HOME_CURRENCY ? line.value : line.localValue;

/**
 * Cost vs charge: each tooling line's cost next to what customers are charged for what it buys
 * (the die or plate charges on the quotes it fills), and the difference. For staff who see
 * costs; nothing on a PO with no tooling lines.
 */
export function ToolingCostPanel({ order }: { readonly order: PurchaseOrder }) {
  const lines = order.lines.filter((l) => l.tooling !== null && l.status !== "cancelled");
  if (lines.length === 0 || order.totalValue === null) return null;
  const rows = lines.map((line) => ({
    line,
    cost: costOf(order, line),
    charge: line.tooling?.charge ?? null,
  }));
  const totalCost = rows.reduce((sum, r) => sum + (r.cost ?? 0), 0);
  const totalCharge = rows.reduce((sum, r) => sum + (r.charge ?? 0), 0);
  return (
    <Panel
      title="Cost vs charge"
      description={`What the tooling costs, ${HOME_CURRENCY}, and what customers are charged for it`}
      contentClassName="px-0 pb-1"
    >
      <table className="w-full text-sm" aria-label="Cost vs charge">
        <thead>
          <tr className="text-muted-foreground text-xs">
            <th className="py-1.5 pl-5 text-left font-medium">Line</th>
            <th className="py-1.5 text-right font-medium">Cost</th>
            <th className="py-1.5 text-right font-medium">Charged</th>
            <th className="py-1.5 pr-5 text-right font-medium">Difference</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ line, cost, charge }) => (
            <tr key={line.id}>
              <td className="py-1.5 pl-5">
                {line.lineNo} · {line.tooling?.kind === "die" ? "Die" : "Plates"}
              </td>
              <td className="py-1.5 text-right tabular">
                {cost === null ? "—" : formatMoney(cost)}
              </td>
              <td className="py-1.5 text-right tabular">
                {charge === null ? "Not charged" : formatMoney(charge)}
              </td>
              <td className="py-1.5 pr-5 text-right">
                <Difference cost={cost} charge={charge} />
              </td>
            </tr>
          ))}
          {rows.length > 1 && (
            <tr className="border-t font-medium">
              <td className="py-1.5 pl-5">Total</td>
              <td className="py-1.5 text-right tabular">{formatMoney(totalCost)}</td>
              <td className="py-1.5 text-right tabular">{formatMoney(totalCharge)}</td>
              <td className="py-1.5 pr-5 text-right">
                <Difference cost={totalCost} charge={totalCharge} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Panel>
  );
}

/** Charge less cost: green when the charge covers the cost, red when it falls short. */
export function Difference({
  cost,
  charge,
}: {
  readonly cost: number | null;
  readonly charge: number | null;
}) {
  if (cost === null) return <span className="text-muted-foreground">—</span>;
  const diff = Math.round(((charge ?? 0) - cost) * 100) / 100;
  return (
    <span
      className={cn("tabular", diff >= 0 ? "text-success-ink" : "text-critical-ink")}
      title={diff >= 0 ? "The charge covers the cost" : "The charge does not cover the cost"}
    >
      {diff > 0 ? "+" : ""}
      {formatMoney(diff)}
    </span>
  );
}

/**
 * The files that go to the die maker or plate supplier with the PO: CADs, artwork, drawings.
 * They are the PO's own files, so they stay on it, and the die or plate record lists them once
 * it is received.
 */
export function ToolingFiles({ order }: { readonly order: PurchaseOrder }) {
  if (order.type !== "tooling") return null;
  return <RecordFiles kind="purchaseOrder" recordKey={String(order.poNo)} />;
}

/** A tooling line on the printed PO: "Die no. RL-0310 · Flatbed · for items ZZ0001". */
export const toolingLineText = (line: PurchaseOrderLine): string | null => {
  const t = line.tooling;
  if (!t) return null;
  return [
    t.number
      ? `${t.kind === "die" ? "Die" : "Plate"} no. ${t.number}`
      : `New ${t.kind === "die" ? "die" : "plates"}: number to be confirmed`,
    t.dieTypeName ?? t.dieType,
    t.colours.length > 0 ? `Colours: ${t.colours.join(", ")}` : null,
    t.specNos.length > 0 ? `For our items ${t.specNos.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
};

/**
 * The files sent with a tooling PO (CADs, artwork), listed on the printed order so the maker
 * knows what to expect with it. Nothing while they load, or when there are none.
 */
export function EnclosedFiles({ poNo }: { readonly poNo: number }) {
  const files = AsyncResult.getOrElse(
    useAtomValue(attachmentsQuery("purchaseOrder", String(poNo))),
    () => [] as ReadonlyArray<Attachment>,
  );
  if (files.length === 0) return null;
  return (
    <div data-testid="po-enclosed-files">
      <SectionHeading>Files sent with this order</SectionHeading>
      <ul className="list-disc pl-5">
        {files.map((f) => (
          <li key={f.id}>
            {f.fileName}
            {f.note ? ` (${f.note})` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
