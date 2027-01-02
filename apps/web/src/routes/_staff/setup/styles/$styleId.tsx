import type { StyleComponent, StyleRouteOp } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CopyIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { CrumbLabel } from "@/components/app/breadcrumbs";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";

import { blankLayoutLabel, conditionsText, DIMS_MODES } from "@/components/estimating/style-labels";
import { StyleRouteEditor } from "@/components/estimating/style-route-editor";

import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatNumber, money, qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { styleAtom } from "@/rpc/estimating";

const StyleDialog = openedLater(() =>
  import("@/components/estimating/style-dialog").then((m) => m.StyleDialog),
);
const StyleStepDialog = openedLater(() =>
  import("@/components/estimating/style-step-dialogs").then((m) => m.StyleStepDialog),
);
const CloneStyleDialog = openedLater(() =>
  import("@/components/estimating/style-step-dialogs").then((m) => m.CloneStyleDialog),
);

export const Route = createFileRoute("/_staff/setup/styles/$styleId")({ component: StylePage });

const yesNo = (value: boolean) => (value ? "Yes" : "No");

const routeColumns: ReadonlyArray<Column<StyleRouteOp>> = [
  { header: "Seq", cell: (op) => op.seq, numeric: true },
  { header: "Machine", cell: (op) => <span className="font-mono">{op.machineCode}</span> },
  { header: "Operation", cell: (op) => text(op.operationCode) },
  { header: "Setup (min)", cell: (op) => qty(op.setupMinutes), numeric: true },
  { header: "Run speed (/h)", cell: (op) => qty(op.runSpeed), numeric: true },
  { header: "Operators", cell: (op) => qty(op.operators), numeric: true },
  { header: "Cost centre", cell: (op) => text(op.costCentreCode) },
  { header: "Copied when", cell: (op) => conditionsText(op) || "Always" },
];

const componentColumns: ReadonlyArray<Column<StyleComponent>> = [
  { header: "No", cell: (c) => c.componentNo, numeric: true },
  { header: "Description", cell: (c) => text(c.description) },
  { header: "Quantity a box", cell: (c) => qty(c.quantity), numeric: true },
];

function StylePage() {
  const { styleId } = Route.useParams();
  const id = recordNo(styleId);
  if (!Number.isInteger(id) || id <= 0) {
    return (
      <Page title="Style">
        <ErrorMessage message={`"${styleId}" is not a style id.`} />
      </Page>
    );
  }
  return <StyleDetail id={id} />;
}

function StyleDetail({ id }: { id: number }) {
  const atom = styleAtom(id);
  const [editingStyle, setEditingStyle] = useState(false);
  const [editingRoute, setEditingRoute] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [step, setStep] = useState<StyleRouteOp | null>(null);
  const access = useAccess();
  const canEditStyle = access.canCall("updateStyle");
  const canEditRoute = access.canCall("setStyleRoute");
  const canClone = access.canCall("cloneStyle");
  return (
    <QueryView atom={atom} loading={<DetailPageSkeleton title={`Style #${id}`} fields={8} />}>
      {(style) => (
        <Page
          title={
            <span className="flex flex-wrap items-center gap-2">
              Style {style.styleNo}
              <span className="text-muted-foreground font-mono text-base font-normal">
                {style.fluteCode}
              </span>
              <StatusBadge status={style.live ? "live" : "inactive"} />
            </span>
          }
          description={text(style.description)}
          actions={
            <>
              {canClone && (
                <Button variant="outline" onClick={() => setCloning(true)}>
                  <CopyIcon />
                  Copy style
                </Button>
              )}
              {canEditStyle && (
                <Button variant="outline" onClick={() => setEditingStyle(true)}>
                  <PencilIcon />
                  Edit style
                </Button>
              )}
            </>
          }
        >
          <CrumbLabel label={`Style ${style.styleNo}`} />
          <Section title="Style">
            <DetailList
              items={[
                ["Style number", style.styleNo],
                ["Flute", style.fluteCode],
                ["Description", text(style.description)],
                ["Blank layout", blankLayoutLabel(style.blankLayout)],
                [
                  "Dimensions",
                  DIMS_MODES.find((m) => m.value === style.dimsMode)?.label ?? style.dimsMode,
                ],
                ["Flap required", yesNo(style.flapRequired)],
                ["Two-dimensional", yesNo(style.twoDimensional)],
                ["Non-corrugated", yesNo(style.nonCorrugated)],
                ["Percentage of flat", `${formatNumber(style.flatPct)}%`],
                ["Pallet stack factor", `${formatNumber(style.stackFactorPct)}%`],
                [
                  "Options",
                  [
                    style.printScores && "Print scores",
                    style.multiDepth && "Multi depth",
                    style.divisions && "Divisions",
                    style.buffers && "Buffers",
                    style.pads && "Pads",
                    style.slits && "Slits",
                    style.reverseSlits && "Reverse slits",
                  ]
                    .filter(Boolean)
                    .join(", ") || "None",
                ],
                // A selling price: only for staff with prices.view.
                ...(access.can("prices.view")
                  ? [["Minimum job value", money(style.minJobValue)] as const]
                  : []),
              ]}
            />
          </Section>
          <Section
            title="Components"
            description="The pieces one box is made of. None listed: the style is one piece."
          >
            <DataTable
              rows={style.components}
              columns={componentColumns}
              rowKey={(c) => c.componentNo}
              empty="One piece."
            />
          </Section>
          <Section
            title="Standard route"
            description="New items of this style copy the steps whose conditions their design meets."
            actions={
              editingRoute || !canEditRoute ? null : (
                <Button variant="outline" size="sm" onClick={() => setEditingRoute(true)}>
                  <PencilIcon />
                  Edit route
                </Button>
              )
            }
          >
            {editingRoute ? (
              <StyleRouteEditor style={style} onDone={() => setEditingRoute(false)} />
            ) : (
              <DataTable
                rows={style.route}
                columns={
                  canEditRoute
                    ? [
                        ...routeColumns,
                        {
                          header: "",
                          cell: (op: StyleRouteOp) => (
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Conditions of step ${op.seq}`}
                              onClick={() => setStep(op)}
                            >
                              Conditions
                            </Button>
                          ),
                        },
                      ]
                    : routeColumns
                }
                rowKey={(op) => op.seq}
                onRowClick={canEditRoute ? setStep : undefined}
                empty="No standard route."
              />
            )}
          </Section>
          <StyleDialog open={editingStyle} style={style} onOpenChange={setEditingStyle} />
          <CloneStyleDialog open={cloning} style={style} onOpenChange={setCloning} />
          <StyleStepDialog style={style} step={step} onClose={() => setStep(null)} />
        </Page>
      )}
    </QueryView>
  );
}
