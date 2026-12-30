import type { CompanySettings } from "@rl-one/domain";

/** The end of a letter from whoever sends it: their name, the company and its phone. */
export const signOff = (senderName: string, company: CompanySettings | null): string =>
  ["Thanks,", senderName, company?.name ?? "", company?.phone ?? ""]
    .filter((line) => line.trim() !== "")
    .join("\n");
