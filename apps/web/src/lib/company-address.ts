import type { CompanySettings } from "@rl-one/domain";

/** Our address from Setup › Company, a line each: street lines, "City BC V2T 1A1", country. */
export const companyAddressLines = (company: CompanySettings) =>
  [
    ...company.addressLines,
    [company.city, company.region, company.postcode].filter(Boolean).join(" "),
    company.country,
  ].filter(Boolean);

/** RL Packaging as the letterhead names it, with its address and how to reach it. */
export const companyLetterhead = (company: CompanySettings | null) => {
  const name = company?.name || "RL Packaging";
  const address = company ? companyAddressLines(company) : [];
  const lines = company
    ? [
        ...address,
        [company.phone && `Tel. ${company.phone}`, company.email].filter(Boolean).join(" · "),
      ].filter(Boolean)
    : [];
  return { name, address, lines };
};
