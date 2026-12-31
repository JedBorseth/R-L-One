/**
 * Whether a phone number is missing its last digits. The old system kept 12 characters of a
 * supplier's number, so "(604) 555-0142" came over as "(604) 555-01". Only a number written the
 * North American way, with an area code, is judged: how long others should be isn't known.
 */
export const phoneCutShort = (phone: string): boolean => {
  const text = phone.trim();
  if (!/^(\(\d{3}\)|1[\s.-]|\d{3}[\s.-]\d{3}[\s.-])/.test(text)) return false;
  const digits = text.replace(/\D/g, "").replace(/^1/, "");
  return digits.length > 3 && digits.length < 10;
};

/** The number to print on paper: none when it is cut short, as nobody can dial it. */
export const printedPhone = (phone: string | null | undefined): string =>
  !phone || phoneCutShort(phone) ? "" : phone;
