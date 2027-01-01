import { phoneCutShort, telHref } from "@rl-one/domain";

/**
 * A phone number to click and call. One missing its last digits (`phoneCutShort`) can't be
 * called, so it says so instead of being a link.
 */
export function PhoneNumber({ value }: { readonly value: string }) {
  if (phoneCutShort(value)) {
    return (
      <span
        className="tabular whitespace-nowrap"
        title="The last digits are missing. Look the number up and correct it."
      >
        {value}… <span className="text-warning-ink">incomplete</span>
      </span>
    );
  }
  return (
    <a
      href={telHref(value)}
      className="tabular whitespace-nowrap underline-offset-4 hover:underline"
      onClick={(e) => e.stopPropagation()}
    >
      {value}
    </a>
  );
}
