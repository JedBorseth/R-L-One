/**
 * Provinces and states, and telling whether two addresses are in the same one. Used to warn
 * that goods going to another province are taxed at the customer's own tax code. Which code a
 * province should take is not here: the owner has not confirmed a tax table
 * (docs/departures.md).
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
  if (region.trim() === "") return null;
  const abroad = country.trim().toUpperCase();
  // We keep no list of the regions of other countries, so only the country is compared.
  if (abroad !== "" && abroad !== "CA" && abroad !== "US") return { country: abroad, region: null };
  const code = provinceCode(region);
  if (code === null) return null;
  // Of CA and US the region decides: addresses are saved as Canadian unless someone says
  // otherwise, so a Washington address can carry "CA".
  return { country: canadian.has(code) ? "CA" : "US", region: code };
};

/**
 * Whether two addresses are in different provinces, states or countries. False when either
 * one's province is blank or not one we know: there is nothing to warn about for certain.
 */
export const inDifferentProvinces = (a: TaxPlace, b: TaxPlace): boolean => {
  const [one, other] = [placeOf(a), placeOf(b)];
  if (one === null || other === null) return false;
  return one.country !== other.country || one.region !== other.region;
};

/** A place's province for a sentence: "Ontario", "WA", or the country code ("MX") abroad. */
export const provinceLabel = (place: TaxPlace): string => {
  const at = placeOf(place);
  if (at === null) return place.region.trim();
  return at.region === null ? at.country : (provinceNames[at.region] ?? at.region);
};

/**
 * The tax warning for goods going to an address: its province is not the customer's billing
 * province and it has no tax code of its own, so they are taxed at the customer's. A warning
 * only; staff choose the code.
 */
export const taxedAtCustomersCode = (
  customer: TaxPlace,
  address: TaxPlace & { readonly taxCode: string | null },
): boolean => address.taxCode === null && inDifferentProvinces(customer, address);
