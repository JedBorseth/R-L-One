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

/**
 * A phone number as a phone dials it, apart from its extension: "604-555-0142 ext. 313" is
 * 6045550142 and 313. A North American number is ten digits, so what follows them is the
 * extension though nothing says so ("604-555-0142 313"); a second whole number is not one.
 */
export const dialled = (phone: string): { readonly number: string; readonly ext: string } => {
  const text = phone.trim();
  const said = /^(.*?\d.*?)[\s,;(]*(?:extension|ext|x|#)[\s.:=#]*(\d{1,6})\)?$/i.exec(text);
  const number = (said?.[1] ?? text).replace(/[^0-9+]/g, "");
  const ext = said?.[2] ?? "";
  const whole = /^(\+?1)?[2-9]\d{9}/.exec(number)?.[0];
  if (whole === undefined || whole === number) return { number, ext };
  const rest = number.slice(whole.length).replace(/\D/g, "");
  return { number: whole, ext: ext === "" && rest.length <= 6 ? rest : ext };
};

/** The link that calls it: the number, then after a pause its extension, as phones take it. */
export const telHref = (phone: string): string => {
  const { number, ext } = dialled(phone);
  return `tel:${number}${ext === "" ? "" : `,${ext}`}`;
};
