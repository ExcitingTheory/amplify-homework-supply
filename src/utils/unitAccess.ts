/** Units are written by instructors and admins; students only work through them. */
export function canCreateUnits(groups?: readonly string[] | null): boolean {
  return Boolean(
    groups?.some((group) => group === "Instructors" || group === "Admins"),
  );
}
