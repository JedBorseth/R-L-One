import { useAtomValue } from "@effect/atom-react";
import type { BoardSpec, PriceBook } from "@rl-one/domain";
import { defaultBoardSpec, makeQuotingContext } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo, useState } from "react";
import { Panel } from "@/components/app/page";
import { BoardPicker } from "@/components/quotes/board-picker";
import { NumberInput } from "@/components/quotes/fields";
import { quotingSetupAtom } from "@/rpc/quoting-setup";

const NO_SETTINGS = {};

/** Prices a board from the saved books, as a quote would, to check a list after editing it. */
export function PriceCheck({
  books,
  today,
}: {
  readonly books: ReadonlyArray<PriceBook>;
  readonly today: string;
}) {
  const setup = useAtomValue(quotingSetupAtom);
  const settings = AsyncResult.isSuccess(setup) ? setup.value.settings : NO_SETTINGS;
  const ctx = useMemo(
    () => makeQuotingContext({ settings, rates: {}, books }, today),
    [settings, books, today],
  );
  const [spec, setSpec] = useState<BoardSpec>(() => defaultBoardSpec());
  const [msf, setMsf] = useState<number | null>(30);
  return (
    <Panel
      title="Price check"
      description="Prices a board from the saved books, the way a quote does. Unsaved edits aren’t used until you save them."
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_11rem]">
        <div className="order-2 md:order-1">
          <BoardPicker value={spec} onChange={setSpec} ctx={ctx} msf={msf ?? 0} listedOnly />
        </div>
        <div className="order-1 md:order-2">
          <NumberInput
            label="Order size"
            suffix="MSF"
            value={msf}
            allowBlank
            min={0}
            onChange={setMsf}
            hint="1 MSF = 1,000 sq ft of board. Decides the price tier."
          />
        </div>
      </div>
    </Panel>
  );
}
