import { STAFF_ASKS, type StaffAsk } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { CheckIcon } from "lucide-react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { fillColumn, OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
import { useLoaded } from "@/lib/use-loaded";
import { useSave } from "@/lib/use-save";
import { askKeys, closeStaffAskMutation, staffAsksQuery } from "@/rpc/asks";

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const columns: ReadonlyArray<Column<StaffAsk>> = [
  {
    header: "For",
    cell: (a) => (
      <OneLine text={a.label}>
        <Link to={a.path} className="font-medium underline-offset-4 hover:underline">
          {a.label}
        </Link>
      </OneLine>
    ),
  },
  {
    header: "What",
    className: fillColumn,
    cell: (a) => (
      <OneLine
        fill
        text={`${sentence(STAFF_ASKS[a.kind].wants)}${a.note === "" ? "" : `: ${a.note}`}`}
      />
    ),
  },
  { header: "Asked by", priority: 1, cell: (a) => a.askedBy },
  { header: "Asked", priority: 2, cell: (a) => dateTime(a.askedAt) },
  { header: "", cell: (a) => <DoneButton ask={a} /> },
];

/**
 * "Asked of you": the steps colleagues asked for that only this user's role can do
 * (docs/notifications.md). Each leaves by itself once it is done; Done takes off one that needs
 * nothing. Hidden while there are none.
 */
export function AskedOfYou() {
  const asks = useLoaded(staffAsksQuery) ?? [];
  if (asks.length === 0) return null;
  return (
    <Panel title="Asked of you" description="Colleagues need these from your role">
      <DataTable rows={asks} columns={columns} rowKey={(a) => a.id} label="Asked of you" />
    </Panel>
  );
}

function DoneButton({ ask }: { readonly ask: StaffAsk }) {
  const close = useSave(closeStaffAskMutation, askKeys, (exit) => {
    toast.error("Couldn't take it off the list", { description: describeExit(exit) });
    return null;
  });
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={close.busy}
      aria-label={`Take ${ask.label} off the list`}
      onClick={() => void close.run({ id: ask.id })}
    >
      <CheckIcon />
      Done
    </Button>
  );
}
