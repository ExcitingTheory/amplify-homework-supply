import { describe, expect, it } from "vitest";
import {
  classTime,
  seedAssignmentDates,
  seedTermDates,
} from "../../amplify/seed/seedDates";
import { japaneseVerbsContent } from "../../amplify/seed/japaneseVerbsUnit";
import { isNotOpenYet } from "../../src/utils/assignmentTiming";

const DECEMBER = new Date("2026-12-22T20:00:00Z");

describe("seeded homework dates", () => {
  it("is due at the end of the class's day and open straight away", () => {
    const dates = seedAssignmentDates({ dueInDays: 7 }, DECEMBER);
    expect(dates.dueDate).toBe("2026-12-30T07:59:00.000Z");
    expect(dates.availableUntil).toBe(dates.dueDate);
    expect(dates).not.toHaveProperty("availableFrom");
    expect(isNotOpenYet(dates, DECEMBER)).toBe(false);
  });

  it("opens later only when an opening day is given", () => {
    const dates = seedAssignmentDates(
      { dueInDays: 14, opensInDays: 7 },
      DECEMBER,
    );
    expect(dates.availableFrom).toBe("2026-12-29T16:00:00.000Z");
    expect(isNotOpenYet(dates, DECEMBER)).toBe(true);
    expect(isNotOpenYet(dates, new Date("2026-12-29T16:00:01Z"))).toBe(false);
  });

  it("follows daylight saving time", () => {
    const june = new Date("2026-06-10T20:00:00Z");
    expect(classTime(1, "23:59", june).toISOString()).toBe(
      "2026-06-12T06:59:00.000Z",
    );
    // Clocks change on 8 March 2026, between the seed day and the due date.
    const march = new Date("2026-03-05T20:00:00Z");
    expect(classTime(7, "23:59", march).toISOString()).toBe(
      "2026-03-13T06:59:00.000Z",
    );
  });

  it("keeps recent answers and due dates inside the class term all year", () => {
    for (let day = 0; day < 365; day++) {
      const now = new Date(Date.UTC(2026, 0, 1 + day, 20));
      const month = now.getUTCMonth();
      const answered = new Date(now.getTime() - 6 * 86400000).toISOString();
      const { dueDate } = seedAssignmentDates({ dueInDays: 14 }, now);
      for (const months of [6, 4, 3]) {
        const term = seedTermDates(
          Math.floor(month / months) * months,
          months,
          now,
        );
        expect(term.startDate <= answered.slice(0, 10)).toBe(true);
        expect(term.endDate >= dueDate.slice(0, 10)).toBe(true);
      }
    }
  });
});

it("gives the lesson that opens later a quiz with one right answer", () => {
  const quiz = japaneseVerbsContent.root.children.find(
    (node) => node.type === "quiz",
  ) as { data: Array<{ correct: boolean }> };
  expect(quiz.data.filter((option) => option.correct)).toHaveLength(1);
});
