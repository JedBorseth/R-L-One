/**
 * The fields of `next` that differ from what a form opened with. A form that saves only these
 * leaves alone whatever somebody else changed in the same record meanwhile.
 */
export function changedFields<T extends object>(next: T, opened: Partial<T>): Partial<T> {
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(opened[key as keyof T]),
    ),
  ) as Partial<T>;
}
