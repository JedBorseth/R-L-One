import { useAtomValue } from "@effect/atom-react";
import type { CompanySettings } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { companySettingsAtom } from "@/rpc/invoices";

/**
 * Our name, address and phone (Setup › Company) for a document's letterhead: undefined while
 * they load, so the PDF waits for them, and null when they can't be had, which prints the logo
 * alone.
 */
export const useLetterhead = (): CompanySettings | null | undefined => {
  const settings = useAtomValue(companySettingsAtom);
  if (AsyncResult.isInitial(settings)) return undefined;
  return AsyncResult.isSuccess(settings) ? settings.value : null;
};
