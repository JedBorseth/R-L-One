import type { RollGrade, RollSupplierRule } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { SupplierLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { formatRollWidth } from "@/components/stock/roll-figures";
import { RollGradeDialog, RollSupplierRuleDialog } from "@/components/stock/roll-grade-dialog";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatInteger, formatNumber, text } from "@/lib/format";
import { rollGradesAtom, rollSupplierRulesAtom } from "@/rpc/roll-stock";

/**
 * Roll grades (Trello card 72): each grade of Masonite or chipboard roll RL buys, with the basis
 * weight and caliper that turn a roll's weight into square and linear feet, the widths stocked
 * with their minimums, and each roll supplier's truck.
 */
export const Route = createFileRoute("/_staff/setup/roll-grades")({ component: RollGradesPage });

const gradeColumns: ReadonlyArray<Column<RollGrade>> = [
  { header: "Code", cell: (g) => <span className="font-mono">{g.code}</span>, sort: (g) => g.code },
  {
    header: "Description",
    cell: (g) => text(g.description),
    sort: (g) => g.description,
    wrap: true,
    priority: 2,
  },
  {
    header: "Basis weight (lb / 1,000 sq ft)",
    cell: (g) => formatNumber(g.lbPerMsf),
    sort: (g) => g.lbPerMsf,
    numeric: true,
  },
  {
    header: "Caliper (pt)",
    cell: (g) => (g.caliperPt === null ? "—" : formatNumber(g.caliperPt)),
    sort: (g) => g.caliperPt,
    numeric: true,
    priority: 3,
  },
  {
    header: "Grain",
    cell: (g) => (g.directional ? "Directional" : "Either way"),
    sort: (g) => (g.directional ? "Directional" : "Either way"),
    priority: 2,
  },
  {
    header: "Supplier",
    cell: (g) =>
      g.supplierCode === null ? (
        "—"
      ) : (
        <SupplierLink code={g.supplierCode}>{g.supplierName ?? g.supplierCode}</SupplierLink>
      ),
    sort: (g) => g.supplierName ?? g.supplierCode,
    wrap: true,
  },
  {
    header: "Widths stocked",
    wrap: true,
    cell: (g) =>
      g.widths.length === 0
        ? "—"
        : g.widths
            .map(
              (w) =>
                `${formatRollWidth(w.widthIn)} (min ${w.minRolls}, ${formatInteger(w.rollLbs)} lb a roll)`,
            )
            .join(", "),
  },
  {
    header: "Roll parts",
    cell: (g) => formatInteger(g.rollParts),
    sort: (g) => g.rollParts,
    numeric: true,
    priority: 3,
  },
  {
    header: "Status",
    cell: (g) => <StatusBadge status={g.active ? "live" : "inactive"} />,
    sort: (g) => (g.active ? 0 : 1),
  },
];

const ruleColumns: ReadonlyArray<Column<RollSupplierRule>> = [
  {
    header: "Supplier",
    cell: (r) => <SupplierLink code={r.supplierCode}>{r.supplierName}</SupplierLink>,
    sort: (r) => r.supplierName,
    wrap: true,
  },
  {
    header: "Full truck (rolls)",
    cell: (r) => (
      <span>
        {formatInteger(r.minRolls)}
        {!r.saved && <span className="text-muted-foreground"> (default)</span>}
      </span>
    ),
    sort: (r) => r.minRolls,
    numeric: true,
  },
  {
    header: "Most rolls",
    cell: (r) => (r.maxRolls === null ? "No limit" : formatInteger(r.maxRolls)),
    sort: (r) => r.maxRolls,
    numeric: true,
  },
  {
    header: "Weight limit",
    cell: (r) => (r.maxLbs === null ? "No limit" : `${formatInteger(r.maxLbs)} lb`),
    sort: (r) => r.maxLbs,
    numeric: true,
  },
  {
    header: "Widths stocked",
    cell: (r) => (r.widths.length === 0 ? "—" : r.widths.join(", ")),
    wrap: true,
  },
];

function RollGradesPage() {
  const canEdit = useAccess().canCall("upsertRollGrade");
  const [grade, setGrade] = useState<{ grade: RollGrade | null } | null>(null);
  const [rule, setRule] = useState<{ rule: RollSupplierRule | null } | null>(null);

  return (
    <Page
      title="Roll grades"
      history="rollGrades"
      description="Masonite and chipboard rolls: each grade's basis weight and caliper, the widths stocked with their minimums, and how each supplier's truck is ordered."
      actions={
        canEdit && (
          <Button size="sm" className="h-8" onClick={() => setGrade({ grade: null })}>
            <PlusIcon />
            New roll grade
          </Button>
        )
      }
    >
      <RollGradeDialog
        open={grade !== null}
        grade={grade?.grade ?? null}
        onOpenChange={(open) => !open && setGrade(null)}
      />
      <RollSupplierRuleDialog
        open={rule !== null}
        rule={rule?.rule ?? null}
        onOpenChange={(open) => !open && setRule(null)}
      />
      <Section
        title="Roll grades"
        description="The basis weight (pounds per 1,000 sq ft) turns each roll's weight into square feet and linear feet. Tons are short tons of 2,000 lb."
      >
        <QueryView atom={rollGradesAtom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={gradeColumns}
              rowKey={(g) => g.id}
              onRowClick={canEdit ? (g) => setGrade({ grade: g }) : undefined}
              empty={
                <span>
                  No roll grades yet. Add each grade you buy on the roll: its code as items name it,
                  the basis weight in pounds per 1,000 sq ft and the caliper from the mill's spec
                  sheet, the supplier, and the widths you stock with the least to keep on hand and
                  what a full roll weighs.
                </span>
              }
            />
          )}
        </QueryView>
      </Section>
      <Section
        title="Truck rules per supplier"
        description="A full truck is the minimum order in rolls (22 until you change it); a truck limited by count or weight gets a maximum."
        actions={
          canEdit && (
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => setRule({ rule: null })}
            >
              <PlusIcon />
              Supplier rules
            </Button>
          )
        }
      >
        <QueryView atom={rollSupplierRulesAtom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={ruleColumns}
              rowKey={(r) => r.supplierCode}
              onRowClick={canEdit ? (r) => setRule({ rule: r }) : undefined}
              empty="No roll suppliers yet: name a supplier on a roll grade, or add its rules."
            />
          )}
        </QueryView>
      </Section>
    </Page>
  );
}
