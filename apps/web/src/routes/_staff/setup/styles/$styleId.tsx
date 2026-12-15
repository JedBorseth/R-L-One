import type { StyleRouteOp } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { PencilIcon } from "lucide-react";
import { useState } from "react";
import { CrumbLabel } from "@/components/app/breadcrumbs";
import { type Column, DataTable } from "@/components/data-table";
import { DetailList } from "@/components/detail-list";
import { StyleDialog } from "@/components/estimating/style-dialog";
import { StyleRouteEditor } from "@/components/estimating/style-route-editor";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { money, qty, text } from "@/lib/format";
import { styleAtom } from "@/rpc/estimating";

export const Route = createFileRoute("/_staff/setup/styles/$styleId")({ component: StylePage });

const yesNo = (value: boolean) => (value ? "Yes" : "No");

const routeColumns: ReadonlyArray<Column<StyleRouteOp>> = [
  { header: "Seq", cell: (op) => op.seq, numeric: true },
  { header: "Machine", cell: (op) => <span className="font-mono">{op.machineCode}</span> },
  { header: "Operation", cell: (op) => text(op.operationCode) },
  { header: "Setup (min)", cell: (op) => qty(op.setupMinutes), numeric: true },
  { header: "Run speed (/h)", cell: (op) => qty(op.runSpeed), numeric: true },
  { header: "Operators", cell: (op) => qty(op.operators), numeric: true },
];

function StylePage() {
  const { styleId } = Route.useParams();
  const id = Number(styleId);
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
  const access = useAccess();
  const canEditStyle = access.canCall("updateStyle");
  const canEditRoute = access.canCall("setStyleRoute");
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
            canEditStyle && (
              <Button variant="outline" onClick={() => setEditingStyle(true)}>
                <PencilIcon />
                Edit style
              </Button>
            )
          }
        >
          <CrumbLabel label={`Style ${style.styleNo}`} />
          <Section title="Style">
            <DetailList
              items={[
                ["Style number", style.styleNo],
                ["Flute", style.fluteCode],
                ["Description", text(style.description)],
                ["Flap required", yesNo(style.flapRequired)],
                ["Two-dimensional", yesNo(style.twoDimensional)],
                ["Manual dimensions", yesNo(style.manualDimensions)],
                ["Non-corrugated", yesNo(style.nonCorrugated)],
                // A selling price: only for staff with prices.view.
                ...(access.can("prices.view")
                  ? [["Minimum job value", money(style.minJobValue)] as const]
                  : []),
              ]}
            />
          </Section>
          <Section
            title="Standard route"
            description="New specs of this style copy this route."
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
                columns={routeColumns}
                rowKey={(op) => op.seq}
                empty="No standard route."
              />
            )}
          </Section>
          <StyleDialog open={editingStyle} style={style} onOpenChange={setEditingStyle} />
        </Page>
      )}
    </QueryView>
  );
}
