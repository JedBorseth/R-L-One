import { boardMoney } from "@rl-one/domain/quoting";
import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { Button } from "@/components/ui/button";
import type { PriceTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { BlurCell, NumCell, SelectCell, TextCell } from "./cells";
import { type DraftBody, newId, parseList } from "./draft";
import { RemoveButton } from "./price-grid";

type Edit = (fn: (body: DraftBody) => void) => void;

const WALLS = [
  { value: "", label: "Any" },
  { value: "SW", label: "SW" },
  { value: "DW", label: "DW" },
] as const;

function Block({
  title,
  hint,
  onAdd,
  addLabel,
  children,
}: {
  readonly title: string;
  readonly hint?: ReactNode;
  readonly onAdd: () => void;
  readonly addLabel: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={onAdd}>
          <PlusIcon />
          {addLabel}
        </Button>
        {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
      </div>
    </section>
  );
}

function Table({
  head,
  children,
}: {
  readonly head: ReadonlyArray<string>;
  readonly children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table data-many-lines="" className={cn("text-sm", condensedTable)}>
        <thead>
          <tr className="text-muted-foreground text-left text-xs">
            {head.map((h) => (
              <th key={h} className="py-1.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_td]:py-1">{children}</tbody>
      </table>
    </div>
  );
}

/** Tiers, % surcharges, set-up charges and small-sheet adders. */
export function RulesEditor({
  body,
  currency,
  twin,
  edit,
}: {
  readonly body: DraftBody;
  readonly currency: string;
  /** The Canadian box beside each US$ price; null in a Canadian book. */
  readonly twin: PriceTwin | null;
  readonly edit: Edit;
}) {
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <Block
        title="Price tiers"
        addLabel="Add tier"
        hint="An order uses the highest tier it reaches; below the first it is priced at the first, with a warning."
        onAdd={() =>
          edit((b) => {
            const last = b.tiers[b.tiers.length - 1];
            b.tiers.push({
              key: newId(
                "t",
                b.tiers.map((t) => t.key),
              ),
              label: "New tier",
              minMsf: last ? last.minMsf + 1 : 0,
            });
            for (const g of b.grades) {
              g.prices.push(null);
              g.ksm?.push(null);
            }
          })
        }
      >
        <Table head={["Label", "From MSF", "Note", ""]}>
          {body.tiers.map((t, i) => (
            <tr key={t.key}>
              <td>
                <TextCell
                  label="Tier label"
                  value={t.label}
                  onChange={(v) =>
                    edit((b) => {
                      b.tiers[i]!.label = v;
                    })
                  }
                />
              </td>
              <td>
                <NumCell
                  label="Tier starts at MSF"
                  value={t.minMsf}
                  blank="0"
                  allowBlank={false}
                  className="w-20"
                  onChange={(v) =>
                    edit((b) => {
                      b.tiers[i]!.minMsf = v ?? 0;
                    })
                  }
                />
              </td>
              <td>
                <TextCell
                  label="Tier note"
                  value={t.note ?? ""}
                  className="w-44"
                  onChange={(v) =>
                    edit((b) => {
                      if (v === "") delete b.tiers[i]!.note;
                      else b.tiers[i]!.note = v;
                    })
                  }
                />
              </td>
              <td>
                {body.tiers.length > 1 && (
                  <RemoveButton
                    label={`Remove tier ${t.label}`}
                    onClick={() =>
                      edit((b) => {
                        const [gone] = b.tiers.splice(i, 1);
                        for (const g of b.grades) {
                          g.prices.splice(i, 1);
                          g.ksm?.splice(i, 1);
                        }
                        for (const s of b.setup)
                          if (s.tiers) s.tiers = s.tiers.filter((k) => k !== gone?.key);
                      })
                    }
                  />
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Block>

      <Block
        title="Surcharges (% of base + adders)"
        addLabel="Add surcharge"
        hint="Flutes and liners: blank = all."
        onAdd={() =>
          edit((b) => {
            b.surcharges.push({
              id: newId(
                "s",
                b.surcharges.map((s) => s.id),
              ),
              label: "New surcharge",
              pct: 0,
            });
          })
        }
      >
        {body.surcharges.length === 0 ? (
          <p className="text-muted-foreground text-sm">None.</p>
        ) : (
          <Table head={["Label", "%", "Flutes", "Liners", ""]}>
            {body.surcharges.map((s, i) => (
              <tr key={s.id}>
                <td>
                  <TextCell
                    label="Surcharge label"
                    value={s.label}
                    className="w-44"
                    onChange={(v) =>
                      edit((b) => {
                        b.surcharges[i]!.label = v;
                      })
                    }
                  />
                </td>
                <td>
                  <NumCell
                    label="Surcharge %"
                    value={s.pct}
                    blank="0"
                    allowBlank={false}
                    className="w-16"
                    onChange={(v) =>
                      edit((b) => {
                        b.surcharges[i]!.pct = v ?? 0;
                      })
                    }
                  />
                </td>
                <td>
                  <BlurCell
                    label="Flutes"
                    placeholder="any"
                    className="w-20"
                    value={(s.flutes ?? []).join(",")}
                    onCommit={(v) =>
                      edit((b) => {
                        const list = parseList(v, true);
                        if (list) b.surcharges[i]!.flutes = list;
                        else delete b.surcharges[i]!.flutes;
                      })
                    }
                  />
                </td>
                <td>
                  <BlurCell
                    label="Liners"
                    placeholder="any"
                    value={(s.liners ?? []).join(",")}
                    onCommit={(v) =>
                      edit((b) => {
                        const list = parseList(v.toLowerCase());
                        if (list) b.surcharges[i]!.liners = list;
                        else delete b.surcharges[i]!.liners;
                      })
                    }
                  />
                </td>
                <td>
                  <RemoveButton
                    label={`Remove ${s.label}`}
                    onClick={() =>
                      edit((b) => {
                        b.surcharges.splice(i, 1);
                      })
                    }
                  />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Block>

      <Block
        title={`Set-up charges (per order, ${currency})`}
        addLabel="Add set-up charge"
        hint="Tiers: none ticked = every tier."
        onAdd={() =>
          edit((b) => {
            b.setup.push({ label: "Set-up charge", amount: 0 });
          })
        }
      >
        {body.setup.length === 0 ? (
          <p className="text-muted-foreground text-sm">None listed.</p>
        ) : (
          <Table head={["Label", "Amount", "Wall", "Tiers", ""]}>
            {body.setup.map((s, i) => (
              <tr key={i}>
                <td>
                  <TextCell
                    label="Set-up label"
                    value={s.label}
                    className="w-44"
                    onChange={(v) =>
                      edit((b) => {
                        b.setup[i]!.label = v;
                      })
                    }
                  />
                </td>
                <td>
                  <NumCell
                    label="Set-up amount"
                    value={s.amount}
                    twin={twin}
                    blank="0"
                    allowBlank={false}
                    className="w-20"
                    onChange={(v) =>
                      edit((b) => {
                        b.setup[i]!.amount = v ?? 0;
                      })
                    }
                  />
                </td>
                <td>
                  <SelectCell
                    label="Wall"
                    value={s.wall ?? ""}
                    options={WALLS}
                    onChange={(v) =>
                      edit((b) => {
                        if (v === "") delete b.setup[i]!.wall;
                        else b.setup[i]!.wall = v;
                      })
                    }
                  />
                </td>
                <td>
                  <div className="flex flex-wrap gap-1 compact:flex-nowrap">
                    {body.tiers.map((t) => {
                      const on = (s.tiers ?? []).includes(t.key);
                      return (
                        <button
                          key={t.key}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            edit((b) => {
                              const cur = b.setup[i]!.tiers ?? [];
                              const next = on ? cur.filter((k) => k !== t.key) : [...cur, t.key];
                              if (next.length) b.setup[i]!.tiers = next;
                              else delete b.setup[i]!.tiers;
                            })
                          }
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
                </td>
                <td>
                  <RemoveButton
                    label={`Remove ${s.label}`}
                    onClick={() =>
                      edit((b) => {
                        b.setup.splice(i, 1);
                      })
                    }
                  />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Block>

      <Block
        title={`Small-sheet adders (${currency}/MSF)`}
        addLabel="Add size adder"
        hint="Applied when a quote gives the sheet size and it is under the limit."
        onAdd={() =>
          edit((b) => {
            b.sizeAdders.push({ label: "Small sheet", dim: "width", under: 0, SW: 0, DW: 0 });
          })
        }
      >
        {body.sizeAdders.length === 0 ? (
          <p className="text-muted-foreground text-sm">None.</p>
        ) : (
          <Table head={["Label", "Sheet", "Under (in)", "SW", "DW", ""]}>
            {body.sizeAdders.map((z, i) => (
              <tr key={i}>
                <td>
                  <TextCell
                    label="Size adder label"
                    value={z.label}
                    className="w-44"
                    onChange={(v) =>
                      edit((b) => {
                        b.sizeAdders[i]!.label = v;
                      })
                    }
                  />
                </td>
                <td>
                  <SelectCell
                    label="Sheet dimension"
                    value={z.dim}
                    options={[
                      { value: "width", label: "Width" },
                      { value: "length", label: "Length" },
                    ]}
                    onChange={(v) =>
                      edit((b) => {
                        b.sizeAdders[i]!.dim = v;
                      })
                    }
                  />
                </td>
                {(["under", "SW", "DW"] as const).map((k) => (
                  <td key={k}>
                    <NumCell
                      label={`${z.label} ${k}`}
                      value={z[k]}
                      twin={k === "under" ? null : twin}
                      blank="0"
                      allowBlank={false}
                      className="w-16"
                      onChange={(v) =>
                        edit((b) => {
                          b.sizeAdders[i]![k] = v ?? 0;
                        })
                      }
                    />
                  </td>
                ))}
                <td>
                  <RemoveButton
                    label={`Remove ${z.label}`}
                    onClick={() =>
                      edit((b) => {
                        b.sizeAdders.splice(i, 1);
                      })
                    }
                  />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Block>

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
