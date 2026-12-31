/**
 * Provinces and states, and telling whether two addresses are in the same one. Which tax code
 * a province takes is set on Setup > Tax by province; `taxPlaces` are the rows of that table
 * (docs/departures.md, "Tax codes come from a table by province").
 */

/** The Canadian provinces and territories by name, upper case. */
export const provinceCodes: Readonly<Record<string, string>> = {
  ALBERTA: "AB",
  "BRITISH COLUMBIA": "BC",
  MANITOBA: "MB",
  "NEW BRUNSWICK": "NB",
  "NEWFOUNDLAND AND LABRADOR": "NL",
  NEWFOUNDLAND: "NL",
  "NORTHWEST TERRITORIES": "NT",
  "NOVA SCOTIA": "NS",
  NUNAVUT: "NU",
  ONTARIO: "ON",
  "PRINCE EDWARD ISLAND": "PE",
  QUEBEC: "QC",
  SASKATCHEWAN: "SK",
  YUKON: "YT",
};

/** Other ways people write them, without dots. */
const provinceAliases: Readonly<Record<string, string>> = {
  ALTA: "AB",
  MAN: "MB",
  NF: "NL",
  NFLD: "NL",
  NWT: "NT",
  ONT: "ON",
  PEI: "PE",
  PQ: "QC",
  QUE: "QC",
  SASK: "SK",
  "YUKON TERRITORY": "YT",
};

/** The US states and DC. None shares its two letters with a Canadian province. */
export const usStates: ReadonlySet<string> = new Set(
  (
    "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ " +
    "NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC"
  ).split(" "),
);

const canadian = new Set(Object.values(provinceCodes));

const provinceNames: Readonly<Record<string, string>> = {
  AB: "Alberta",
  BC: "British Columbia",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland and Labrador",
  NS: "Nova Scotia",
  NT: "the Northwest Territories",
  NU: "Nunavut",
  ON: "Ontario",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  YT: "Yukon",
};

/**
 * The two-letter code of a province or state however it was typed ("ON", "Ontario", "ont.",
 * "Québec"); null when it is blank or not one we know.
 */
export const provinceCode = (text: string): string | null => {
  const word = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/\./g, "")
    .replace(/&/g, " AND ")
    .replace(/\s+/g, " ")
    .trim();
  if (canadian.has(word) || usStates.has(word)) return word;
  return provinceCodes[word] ?? provinceAliases[word] ?? null;
};

/** The country a province or state is in, "CA" or "US"; null when blank or not one we know. */
export const countryOfRegion = (region: string): "CA" | "US" | null => {
  const code = provinceCode(region);
  return code === null ? null : canadian.has(code) ? "CA" : "US";
};

/**
 * Why an account's province or state cannot go with its country ("WA is a US state: the
 * country is US"); null when they agree, or either is blank or unknown. Addresses used to be
 * saved as Canadian whatever their state, which taxed a US customer as Canadian.
 */
export const regionCountryMismatch = (region: string, country: string): string | null => {
  const within = countryOfRegion(region);
  const given = country.trim().toUpperCase();
  if (within === null || given === "" || within === given) return null;
  const code = provinceCode(region)!;
  return within === "US"
    ? `${code} is a US state: the country is US`
    : `${code} is a Canadian province: the country is CA`;
};

/** The part of an address that decides its tax. */
export interface TaxPlace {
  readonly region: string;
  readonly country: string;
}

const placeOf = ({ region, country }: TaxPlace) => {
  const abroad = country.trim().toUpperCase();
  // We keep no list of the regions of other countries, so only the country is compared.
  if (abroad !== "" && abroad !== "CA" && abroad !== "US") return { country: abroad, region: null };
  const code = provinceCode(region);
  // With no province, "CA" may only be what the address started with. Nobody says US by accident.
  if (code === null) return abroad === "US" ? { country: abroad, region: null } : null;
  // Of CA and US the region decides: addresses are saved as Canadian unless someone says
  // otherwise, so a Washington address can carry "CA".
  return { country: canadian.has(code) ? "CA" : "US", region: code };
};

/**
 * Whether two addresses are in different provinces, states or countries. False when either
 * one's place cannot be told: there is nothing to warn about for certain. The database's
 * `tax_place` and `tax_for_place` work it out the same way.
 */
export const inDifferentProvinces = (a: TaxPlace, b: TaxPlace): boolean => {
  const [one, other] = [placeOf(a), placeOf(b)];
  if (one === null || other === null) return false;
  if (one.country !== other.country) return true;
  return one.region !== null && other.region !== null && one.region !== other.region;
};

/** A place's province for a sentence: "Ontario", "WA", or the country code ("MX") abroad. */
export const provinceLabel = (place: TaxPlace): string => {
  const at = placeOf(place);
  if (at === null) return place.region.trim();
  return at.region === null ? at.country : (provinceNames[at.region] ?? at.region);
};

/**
 * The rows of Setup > Tax by province, west to east then the territories: each Canadian
 * province, `US` for every state and `OTHER` for every other country. Keep in step with the
 * CHECK on `province_tax_codes`.
 */
export const taxPlaces = [
  "BC",
  "AB",
  "SK",
  "MB",
  "ON",
  "QC",
  "NB",
  "NS",
  "PE",
  "NL",
  "YT",
  "NT",
  "NU",
  "US",
  "OTHER",
] as const;
export type TaxPlaceKey = (typeof taxPlaces)[number];

/** The row an address is taxed by; null when its place cannot be told. */
export const taxPlaceOf = (place: TaxPlace): TaxPlaceKey | null => {
  const at = placeOf(place);
  if (at === null) return null;
  if (at.country !== "CA") return at.country === "US" ? "US" : "OTHER";
  return taxPlaces.find((row) => row === at.region) ?? null;
};

/** A row's name: "Ontario", "United States", "Other countries". */
export const taxPlaceName = (place: TaxPlaceKey): string =>
  place === "US"
    ? "United States"
    : place === "OTHER"
      ? "Other countries"
      : place === "NT"
        ? "Northwest Territories"
        : (provinceNames[place] ?? place);

/**
 * What can be wrong with the tax code goods to a place are charged at. The database's
 * `tax_code_problem` works it out:
 *
 * - `no_code`: there is none, so an invoice can't be issued.
 * - `no_rate`: the code has no rate, so an invoice can't be issued at it.
 * - `wrong_tax`: Setup > Tax by province has a code for the place that charges another tax.
 * - `no_place_code`: Setup has none for the place, so nothing says what is right there.
 * - `no_pst`: only the place's PST is left off, which is right for a PST-exempt customer.
 */
export const taxProblems = ["no_code", "no_rate", "wrong_tax", "no_place_code", "no_pst"] as const;
export type TaxProblem = (typeof taxProblems)[number];

/**
 * Goods going to an address are not simply taxed at the customer's code: it is not in the
 * customer's billing province and has no tax code of its own, so the province's decides
 * (`taxForShipTo`).
 */
export const taxedByProvince = (
  customer: TaxPlace,
  address: TaxPlace & { readonly taxCode: string | null },
): boolean => address.taxCode === null && inDifferentProvinces(customer, address);
