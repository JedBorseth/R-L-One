import { PrintedAddress } from "@rl-one/domain";

type Address = ConstructorParameters<typeof PrintedAddress>[0];

/** A made-up address: in BC and with no phone, unless `more` says otherwise. */
export const address = (
  name: string,
  lines: ReadonlyArray<string>,
  city: string,
  postcode: string,
  more: Partial<Address> = {},
): Address => ({ name, lines, city, region: "BC", postcode, country: "CA", phone: "", ...more });

/** The same, as a document that has been saved carries it. */
export const printedAddress = (...of: Parameters<typeof address>) =>
  new PrintedAddress(address(...of));
