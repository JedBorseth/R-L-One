import { boardMoney } from "@rl-one/domain/quoting";
import type { ComponentProps, ReactNode } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { cn } from "@/lib/utils";
import {
  AddRow,
  BlurCell,
  FlutesCell,
  NumCell,
  RemoveButton,
  SelectCell,
  TextCell,
  WallCell,
} from "./cells";
import { newId, parseList, rowsIn, type TableProps } from "./draft";

function Block<T extends { readonly label: string }>({
  title,
  rows,
  rowKey = (_, i) => i,
  columns,
  none,
  nameOf = (row) => row.label,
  onRemove,
  ...add
}: {
  readonly title: string;
  readonly rows: ReadonlyArray<T>;
  readonly rowKey?: (row: T, i: number) => string | number;
  readonly columns: Readonly<Record<string, (row: T, i: number) => ReactNode>>;
  readonly none?: string;
  readonly nameOf?: (row: T) => string;
  /** Undefined while the rows there are have to stay. */
  readonly onRemove: ((i: number) => void) | undefined;
} & ComponentProps<typeof AddRow>) {
  const cells = Object.entries(columns);
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {none !== undefined && rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">{none}</p>
      ) : (
        <div className="overflow-x-auto">
          <table data-many-lines="" className={cn("text-sm", condensedTable)}>
            <thead>
              <tr className="text-muted-foreground text-left text-xs">
                {[...Object.keys(columns), ""].map((head) => (
                  <th key={head} className="py-1.5 font-medium">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="[&_td]:py-1">
              {rows.map((row, i) => (
                <tr key={rowKey(row, i)}>
                  {cells.map(([head, cell]) => (
                    <td key={head}>{cell(row, i)}</td>
                  ))}
                  <td>
                    {onRemove && (
                      <RemoveButton label={`Remove ${nameOf(row)}`} onClick={() => onRemove(i)} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <AddRow {...add} />
    </section>
  );
}

function Amount({
  onChange,
  ...cell
}: Pick<ComponentProps<typeof NumCell>, "label" | "value" | "twin" | "className"> & {
  readonly onChange: (value: number) => void;
}) {
  return <NumCell blank="0" allowBlank={false} onChange={(v) => onChange(v ?? 0)} {...cell} />;
}

export function RulesEditor({ body, currency, twin, edit }: TableProps) {
  const tiers = rowsIn(edit, "tiers");
  const surcharges = rowsIn(edit, "surcharges");
  const setup = rowsIn(edit, "setup");
  const sizeAdders = rowsIn(edit, "sizeAdders");
  const nameCell =
    (label: string, set: (i: number, patch: { readonly label: string }) => void, wide = true) =>
    (row: { readonly label: string }, i: number) => (
      <TextCell
        label={label}
        value={row.label}
        onChange={(next) => set(i, { label: next })}
        {...(wide && { className: "w-44" })}
      />
    );
  const removeTier = (i: number) =>
    edit((b) => {
      const [gone] = b.tiers.splice(i, 1);
      for (const g of b.grades) {
        g.prices.splice(i, 1);
        g.ksm?.splice(i, 1);
      }
      for (const s of b.setup) if (s.tiers) s.tiers = s.tiers.filter((k) => k !== gone?.key);
    });
  const sheetPrice =
    (key: "under" | "SW" | "DW") => (z: (typeof body.sizeAdders)[number], i: number) => (
      <Amount
        label={`${z.label} ${key}`}
        value={z[key]}
        twin={key === "under" ? null : twin}
        className="w-16"
        onChange={(v) => sizeAdders.set(i, { [key]: v })}
      />
    );
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <Block
        title="Price tiers"
        rows={body.tiers}
        rowKey={(t) => t.key}
        columns={{
          Label: nameCell("Tier label", tiers.set, false),
          "From MSF": (t, i) => (
            <Amount
              label="Tier starts at MSF"
              value={t.minMsf}
              className="w-20"
              onChange={(minMsf) => tiers.set(i, { minMsf })}
            />
          ),
          Note: (t, i) => (
            <TextCell
              label="Tier note"
              value={t.note ?? ""}
              className="w-44"
              onChange={(v) => tiers.set(i, { note: v || undefined })}
            />
          ),
        }}
        nameOf={(t) => `tier ${t.label}`}
        onRemove={body.tiers.length > 1 ? removeTier : undefined}
        label="Add tier"
        hint="An order uses the highest tier it reaches; below the first it is priced at the first, with a warning."
        onAdd={() =>
          edit((b) => {
            const last = b.tiers.at(-1);
            b.tiers.push({
              key: newId("t", b.tiers),
              label: "New tier",
              minMsf: last ? last.minMsf + 1 : 0,
            });
            for (const g of b.grades) {
              g.prices.push(null);
              g.ksm?.push(null);
            }
          })
        }
      />

      <Block
        title="Surcharges (% of base + adders)"
        rows={body.surcharges}
        rowKey={(s) => s.id}
        columns={{
          Label: nameCell("Surcharge label", surcharges.set),
          "%": (s, i) => (
            <Amount
              label="Surcharge %"
              value={s.pct}
              className="w-16"
              onChange={(pct) => surcharges.set(i, { pct })}
            />
          ),
          Flutes: (s, i) => (
            <FlutesCell
              flutes={s.flutes}
              onCommit={(list) => surcharges.set(i, { flutes: list ?? undefined })}
            />
          ),
          Liners: (s, i) => (
            <BlurCell
              label="Liners"
              placeholder="any"
              value={(s.liners ?? []).join(",")}
              onCommit={(v) =>
                surcharges.set(i, { liners: parseList(v.toLowerCase()) ?? undefined })
              }
            />
          ),
        }}
        none="None."
        onRemove={surcharges.drop}
        label="Add surcharge"
        hint="Flutes and liners: blank = all."
        onAdd={() =>
          surcharges.add({ id: newId("s", body.surcharges), label: "New surcharge", pct: 0 })
        }
      />

      <Block
        title={`Set-up charges (per order, ${currency})`}
        rows={body.setup}
        columns={{
          Label: nameCell("Set-up label", setup.set),
          Amount: (s, i) => (
            <Amount
              label="Set-up amount"
              value={s.amount}
              twin={twin}
              className="w-20"
              onChange={(amount) => setup.set(i, { amount })}
            />
          ),
          Wall: (s, i) => <WallCell wall={s.wall} onChange={(wall) => setup.set(i, { wall })} />,
          Tiers: (s, i) => (
            <div className="flex flex-wrap gap-1 compact:flex-nowrap">
              {body.tiers.map((t) => {
                const ticked = s.tiers ?? [];
                const on = ticked.includes(t.key);
                const next = on ? ticked.filter((k) => k !== t.key) : [...ticked, t.key];
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setup.set(i, { tiers: next.length ? next : undefined })}
                    className={cn(
                      "min-h-8 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap compact:min-h-6",
                      on ? "border-foreground bg-foreground text-background" : "bg-card",
                    )}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          ),
        }}
        none="None listed."
        onRemove={setup.drop}
        label="Add set-up charge"
        hint="Tiers: none ticked = every tier."
        onAdd={() => setup.add({ label: "Set-up charge", amount: 0 })}
      />

      <Block
        title={`Small-sheet adders (${currency}/MSF)`}
        rows={body.sizeAdders}
        columns={{
          Label: nameCell("Size adder label", sizeAdders.set),
          Sheet: (z, i) => (
            <SelectCell
              label="Sheet dimension"
              value={z.dim}
              options={[
                ["width", "Width"],
                ["length", "Length"],
              ]}
              onChange={(dim) => sizeAdders.set(i, { dim })}
            />
          ),
          "Under (in)": sheetPrice("under"),
          SW: sheetPrice("SW"),
          DW: sheetPrice("DW"),
        }}
        none="None."
        onRemove={sizeAdders.drop}
        label="Add size adder"
        hint="Applied when a quote gives the sheet size and it is under the limit."
        onAdd={() => sizeAdders.add({ label: "Small sheet", dim: "width", under: 0, SW: 0, DW: 0 })}
      />

      <section className="min-w-0 space-y-2">
        <h3 className="text-sm font-semibold">Scores and inserts</h3>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2 text-xs">
          <span className="grid gap-1">
            Scores in the price
            <NumCell
              label="Scores in the price"
              value={body.extraScore}
              className="w-20"
              onChange={(v) =>
                edit((b) => {
                  if (v == null) delete b.extraScore;
                  else b.extraScore = Math.max(0, Math.round(v));
                })
              }
            />
          </span>
          {body.insertCharge && (
            <span className="text-muted-foreground pb-2">
              Insert charge: {body.insertCharge.pct}%, at least{" "}
              {twin
                ? `${boardMoney(body.insertCharge.min, "USD")} (${boardMoney(body.insertCharge.min * twin.per)} CAD)`
                : `${body.insertCharge.min} ${currency}`}
            </span>
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          A sheet with more scores than the price includes gets a warning on the quote.
          {body.insertCharge &&
            " A quote adds the insert charge only when it is ticked under Board prices on the quote."}
        </p>
      </section>
    </div>
  );
}
