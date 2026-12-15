/** A member of staff as a field suggests them. */
export interface StaffSuggestion {
  readonly email: string;
  readonly name: string;
}

/**
 * The staff to suggest for what has been typed, `me` first. Typing matches any part of a
 * name or of an email before its @ (every email has the same domain, so matching that would
 * match everyone); once an @ is typed the email must start with it.
 */
export function suggestStaff<T extends StaffSuggestion>(
  staff: ReadonlyArray<T>,
  query: string,
  options: { readonly me?: string; readonly exclude?: ReadonlyArray<string> } = {},
): ReadonlyArray<T> {
  const q = query.trim().toLowerCase();
  const me = options.me?.toLowerCase();
  const found = staff.filter((s) => {
    const email = s.email.toLowerCase();
    if (options.exclude?.includes(email)) return false;
    if (q.includes("@")) return email.startsWith(q);
    return s.name.toLowerCase().includes(q) || (email.split("@")[0] ?? "").includes(q);
  });
  return [
    ...found.filter((s) => s.email.toLowerCase() === me),
    ...found.filter((s) => s.email.toLowerCase() !== me),
  ];
}
