import type { Tooling, ToolingCondition, ToolingKind } from "@rl-one/domain";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Code, Page, PageHeader, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { SpecLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, label, text } from "@/lib/format";
import { sizeInches } from "@/lib/units";
import { toolingListAtom } from "@/rpc/tooling";
import { kindName, RetireToolingDialog, ToolingDialog } from "./tooling-dialogs";

export interface ToolingSearch {
  readonly q?: string | undefined;
  readonly condition?: ToolingCondition | undefined;
  readonly retired?: boolean | undefined;
}

const conditionTone: Record<ToolingCondition, Tone> = {
  good: "success",
  worn: "warning",
  damaged: "critical",
  retired: "neutral",
};

export function ConditionBadge({ condition }: { readonly condition: ToolingCondition }) {
  return <StatusBadge tone={conditionTone[condition]}>{label(condition)}</StatusBadge>;
}

const conditionFilter: ReadonlyArray<readonly [ToolingCondition, string]> = [
  ["good", "Good"],
  ["worn", "Worn"],
  ["damaged", "Damaged"],
  ["retired", "Retired"],
];

/** The specs that name a tool, as links; the first few, then a count. */
function SpecList({ specNos }: { readonly specNos: ReadonlyArray<string> }) {
  if (specNos.length === 0) return <span className="text-muted-foreground">—</span>;
  const shown = specNos.slice(0, 3);
  return (
    <span className="flex flex-wrap gap-x-2">
      {shown.map((specNo) => (
        <SpecLink key={specNo} specNo={specNo} />
      ))}
      {specNos.length > shown.length && (
        <span className="text-muted-foreground">+{specNos.length - shown.length} more</span>
      )}
    </span>
  );
}

/**
 * The register of one kind of tool (OrderlineBOX Forme List / Stereo List): every die or plate
 * with where it is and its condition, searchable and filtered by condition, with add, edit and
 * retire.
 */
export function ToolingPage({
  kind,
  search,
  setSearch,
}: {
  readonly kind: ToolingKind;
  readonly search: ToolingSearch;
  readonly setSearch: (patch: Partial<ToolingSearch>) => void;
}) {
  const isDie = kind === "die";
  const name = kindName(kind);
  const [editing, setEditing] = useState<{ readonly tool: Tooling | null } | null>(null);
  const [retiring, setRetiring] = useState<Tooling | null>(null);
  const canEdit = useAccess().canCall("updateTooling");

  const listAtom = toolingListAtom({
    kind,
    ...(search.q ? { search: search.q } : {}),
    ...(search.condition ? { condition: search.condition } : {}),
    ...(search.retired ? { includeRetired: true } : {}),
  });

  const columns: ReadonlyArray<Column<Tooling>> = [
    { header: "Number", cell: (t) => <Code>{t.number}</Code> },
    { header: "Description", cell: (t) => text(t.description) },
    isDie
      ? { header: "Type", cell: (t) => label(t.dieType) }
      : {
          header: "Colours",
          cell: (t) => (t.colours.length > 0 ? t.colours.join(", ") : "—"),
        },
    {
      header: "Size",
      cell: (t) => sizeInches([t.length16ths, t.width16ths]) || "—",
      className: "whitespace-nowrap",
    },
    ...(isDie
      ? [
          {
            header: "Up",
            cell: (t: Tooling) => (t.numberUp > 0 ? t.numberUp : "—"),
            numeric: true,
          },
        ]
      : []),
    { header: "Location", cell: (t) => text(t.location) },
    {
      header: "Condition",
      cell: (t) => (
        <div className="space-y-0.5">
          <ConditionBadge condition={t.condition} />
          {t.retiredOn && (
            <div className="text-muted-foreground text-xs">on {date(t.retiredOn)}</div>
          )}
          {t.conditionNote && (
            <div className="text-muted-foreground max-w-56 text-xs whitespace-normal">
              {t.conditionNote}
            </div>
          )}
        </div>
      ),
    },
    { header: "Specs", cell: (t) => <SpecList specNos={t.specNos} /> },
  ];
  const actionColumn: Column<Tooling> = {
    header: "",
    cell: (t) => (
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="sm" onClick={() => setEditing({ tool: t })}>
          Edit
        </Button>
        {t.condition !== "retired" && (
          <Button variant="ghost" size="sm" onClick={() => setRetiring(t)}>
            Retire
          </Button>
        )}
      </div>
    ),
    className: "text-right",
  };
  const shownColumns = canEdit ? [...columns, actionColumn] : columns;

  return (
    <Page>
      <PageHeader
        eyebrow="Tooling"
        title={isDie ? "Dies" : "Printing plates"}
        description={
          isDie
            ? "Every cutting die: where it is kept, its condition and the specs that use it."
            : "Every printing plate set: where it is kept, its condition and the specs that use it."
        }
        actions={
          canEdit && (
            <Button onClick={() => setEditing({ tool: null })}>
              <PlusIcon />
              New {name}
            </Button>
          )
        }
      />
      <Panel contentClassName="space-y-4">
        <FilterBar>
          <SearchFilter
            label="Search"
            placeholder="Number, description, location"
            value={search.q ?? ""}
            onChange={(q) => setSearch({ q: q || undefined })}
          />
          <SelectFilter
            label="Condition"
            value={search.condition}
            options={conditionFilter}
            onChange={(condition) => setSearch({ condition })}
          />
          <CheckboxFilter
            label="Include retired"
            checked={search.retired ?? false}
            onChange={(retired) => setSearch({ retired: retired || undefined })}
          />
        </FilterBar>
        <QueryView atom={listAtom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={shownColumns}
              rowKey={(t) => t.id}
              empty={
                search.q || search.condition
                  ? `No ${name}s match.`
                  : `No ${name}s yet. Add the first with “New ${name}”.`
              }
            />
          )}
        </QueryView>
      </Panel>
      <ToolingDialog
        open={editing !== null}
        kind={kind}
        tool={editing?.tool ?? null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />
      <RetireToolingDialog
        tool={retiring}
        onOpenChange={(open) => {
          if (!open) setRetiring(null);
        }}
      />
    </Page>
  );
}
