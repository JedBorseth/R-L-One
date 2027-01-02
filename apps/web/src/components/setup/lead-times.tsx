import { type LeadTimes, MAX_LEAD_DAYS } from "@rl-one/domain";
import { useId, useState } from "react";
import { toast } from "sonner";
import { submits } from "@/components/dialog-parts";
import { useAccess } from "@/lib/access";
import { leadTimesAtom, leadTimesKey, setLeadTimesMutation } from "@/rpc/setup";
import { Setting, SettingButton, useSettingSave } from "./setting-parts";
import { LabelledInput } from "./setup-parts";

/**
 * OrderlineBOX PCKs014: days added to propose a due date. 0 is the order date on an order line,
 * and proposes nothing on a purchase order line.
 */
export const LeadTimesForm = () => (
  <Setting atom={leadTimesAtom} failed="The lead times couldn't be loaded.">
    {(leadTimes) => <Form leadTimes={leadTimes} />}
  </Setting>
);

const parseDays = (value: string) => {
  const n = Number(value);
  return value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= MAX_LEAD_DAYS ? n : null;
};

function Form({ leadTimes }: { readonly leadTimes: LeadTimes }) {
  const id = useId();
  const canEdit = useAccess().canCall("setLeadTimes");
  const save = useSettingSave(setLeadTimesMutation, [leadTimesKey], {
    done: "Lead times saved",
    failed: "Couldn't save the lead times",
  });
  const [sales, setSales] = useState(String(leadTimes.salesDays));
  const [purchase, setPurchase] = useState(String(leadTimes.purchaseDays));
  const salesDays = parseDays(sales);
  const purchaseDays = parseDays(purchase);
  const changed = salesDays !== leadTimes.salesDays || purchaseDays !== leadTimes.purchaseDays;
  const submit = () =>
    salesDays === null || purchaseDays === null
      ? toast.error(`Enter whole days from 0 to ${MAX_LEAD_DAYS}`)
      : save.run({ salesDays, purchaseDays });
  const box = { tight: true, inputMode: "numeric", disabled: !canEdit } as const;
  return (
    <form
      aria-label="Lead times"
      className="grid gap-4 sm:grid-cols-[12rem_12rem_auto] sm:items-end"
      onSubmit={submits(submit)}
    >
      <LabelledInput
        id={`${id}-sales`}
        label="Sales lead time (days)"
        value={sales}
        onValue={setSales}
        {...box}
      />
      <LabelledInput
        id={`${id}-purchase`}
        label="Purchase lead time (days)"
        value={purchase}
        onValue={setPurchase}
        {...box}
      />
      {canEdit && (
        <div>
          <SettingButton busy={save.busy} disabled={!changed}>
            Save lead times
          </SettingButton>
        </div>
      )}
    </form>
  );
}
