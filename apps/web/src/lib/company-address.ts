import type { CompanySettings } from "@rl-one/domain";

/** Our address from Setup › Company, a line each: street lines, "City BC V2T 1A1", country. */
export const companyAddressLines = (company: CompanySettings) =>
  [
    ...company.addressLines,
    [company.city, company.region, company.postcode].filter(Boolean).join(" "),
    company.country,
  ].filter(Boolean);
