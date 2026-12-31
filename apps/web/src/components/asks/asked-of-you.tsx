import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { STAFF_ASKS, type StaffAsk } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CheckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { fillColumn, OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { describeExit } from "@/lib/errors";
import { dateTime } from "@/lib/format";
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
  const asks = AsyncResult.getOrElse(useAtomValue(staffAsksQuery), () => []);
  if (asks.length === 0) return null;
  return (
    <Panel title="Asked of you" description="Colleagues need these from your role">
      <DataTable rows={asks} columns={columns} rowKey={(a) => a.id} label="Asked of you" />
    </Panel>
  );
}

function DoneButton({ ask }: { readonly ask: StaffAsk }) {
  const close = useAtomSet(closeStaffAskMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy}
      aria-label={`Take ${ask.label} off the list`}
      onClick={async () => {
        setBusy(true);
        const exit = await close({ payload: { id: ask.id }, reactivityKeys: askKeys });
        setBusy(false);
        if (Exit.isFailure(exit)) {
          toast.error("Couldn't take it off the list", { description: describeExit(exit) });
        }
      }}
    >
      <CheckIcon />
      Done
    </Button>
  );
}
