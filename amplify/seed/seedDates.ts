/**
 * Dates for the seeded classes and homework, all relative to the day the seed
 * runs so a fresh demo never starts with stale work.
 */
import { buildAssignmentDates } from "../../src/utils/assignmentTiming";

/** The seeded classes meet here; "end of day" means their end of day. */
export const SEED_TIME_ZONE = "America/Los_Angeles";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar date (YYYY-MM-DD) in the classes' time zone. */
function classDate(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SEED_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/**
 * A wall-clock time in the classes' time zone, `days` from now. Pacific time
 * is UTC-8 or UTC-7; the right one is whichever reads back as the same time.
 */
export function classTime(days: number, time: string, now = new Date()): Date {
  const [year, month, day] = classDate(now).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
  const candidates = ["-08:00", "-07:00"].map(
    (offset) => new Date(`${date}T${time}:00${offset}`),
  );
  const readsBack = (at: Date) =>
    at.toLocaleTimeString("en-GB", {
      timeZone: SEED_TIME_ZONE,
      hour: "2-digit",
      minute: "2-digit",
    }) === time;
  return candidates.find(readsBack) ?? candidates[0];
}

/**
 * Homework dates by the same rule as the app: due at 11:59 PM that day, open
 * as soon as it is assigned unless an opening day is given.
 */
export function seedAssignmentDates(
  { dueInDays, opensInDays }: { dueInDays: number; opensInDays?: number },
  now = new Date(),
) {
  return buildAssignmentDates({
    dueDate: classTime(dueInDays, "23:59", now),
    opensAt:
      opensInDays === undefined ? undefined : classTime(opensInDays, "08:00", now),
  });
}

/**
 * First and last day of a class: its calendar term, stretched when the seed
 * runs near either end so the seeded answers (up to 6 days old) and due dates
 * (up to 14 days out) always fall while the class is running.
 */
export function seedTermDates(
  startMonth: number,
  months: number,
  now = new Date(),
) {
  const year = now.getUTCFullYear();
  const start = Math.min(
    Date.UTC(year, startMonth, 1),
    now.getTime() - 21 * DAY_MS,
  );
  const end = Math.max(
    Date.UTC(year, startMonth + months, 0),
    now.getTime() + 42 * DAY_MS,
  );
  return {
    startDate: new Date(start).toISOString().slice(0, 10),
    endDate: new Date(end).toISOString().slice(0, 10),
  };
}
