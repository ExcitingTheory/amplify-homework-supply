/**
 * Feature video 7: scheduling an assignment.
 *
 * On a published unit's Assignments tab: pick a class, choose a due-date
 * preset, send it to one student rather than the whole class, and assign.
 * The unit is the seed's Japanese Numbers, which no class has yet, and the
 * class is Japanese 101, so the lesson fits the class it goes to.
 *
 * Output: test-results/demos/v07-scheduling.mp4
 */

import { test, expect } from "@playwright/test";
import { INSTRUCTOR } from "../journeys/helpers";
import { recordDemo } from "./demoKit";
import { openUnitForEditing } from "./featureSteps";

test("Feature 7: Scheduling an assignment", async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  let sectionName = "";
  await recordDemo(
    browser,
    {
      name: "v07-scheduling",
      user: INSTRUCTOR,
      startPath: "/units",
      warmPaths: ["/units"],
      // Remove the assignment again from the same list, so learners'
      // dashboards in the other videos stay as seeded.
      afterRecording: async (page) => {
        if (!sectionName) return;
        const remove = page.getByRole("button", { name: `Remove the assignment for ${sectionName}` }).last();
        if (!(await remove.isVisible().catch(() => false))) return;
        await remove.click();
        await expect(remove).toHaveCount(0, { timeout: 15_000 }).catch(() => {
          console.log(`Could not remove the demo assignment for ${sectionName}`);
        });
      },
    },
    async (page, demo) => {
      await demo.chapter("Scheduling an assignment", "Choose the class, a due date and who gets it");
      await openUnitForEditing(page, demo, /Japanese Numbers/);
      await demo.click(page.locator('[data-tour="assignments-tab"]'), { label: "Assignments tab" });
      const settings = page.locator('[data-tour="assignment-settings"]');
      await expect(settings).toBeVisible({ timeout: 30_000 });
      await demo.beat(1500);

      // The Japanese class (classes the unit already has are greyed out).
      const section = page.getByRole("combobox", { name: "Section", exact: true });
      await demo.click(section, { label: "Section" });
      const openSection = page.getByRole("listbox").last()
        .getByRole("option", { name: /^Japanese 101/, disabled: false }).first();
      await expect(openSection).toBeVisible({ timeout: 15_000 });
      sectionName = (await openSection.innerText()).split("\n")[0].trim();
      await demo.beat(600);
      await demo.click(openSection, { label: "Class" });
      await demo.beat(1000);

      // A due-date preset instead of picking a date by hand.
      const preset = settings.getByRole("button", { name: /Due Date (Friday|Next Class)/i }).first();
      await demo.click(preset, { label: "Due-date preset" });
      await demo.beat(1500);

      const retries = page.getByRole("checkbox", { name: /Allow retries/i }).or(page.getByRole("switch", { name: /Allow retries/i })).first();
      if (await retries.isVisible().catch(() => false)) {
        await demo.check(retries);
        await demo.beat(1000);
      }

      // Send it to one student rather than the whole class. The class roster
      // loads when the class is picked.
      const who = settings.getByRole("combobox", { name: /Student Label|student/i }).first();
      if (await who.isVisible().catch(() => false)) {
        await demo.click(who, { label: "Assign to" });
        const student = page.getByRole("listbox").last()
          .getByRole("option", { name: /Liam|Chen|Aiko|Nakamura|Emma|Johnson|Marcus|Sofia|Noah/ }).first();
        await student.waitFor({ timeout: 4000 }).catch(() => {});
        if (await student.isVisible().catch(() => false)) await demo.click(student, { label: "Student" });
        else await demo.press("Escape");
        await demo.beat(1200);
      }

      const assign = page.getByRole("button", { name: "Assign Button", exact: true });
      await demo.reveal(assign);
      await demo.beat(1200);
      await demo.click(assign, { label: "Assign" });
      await demo.offCamera(
        () => expect(page.getByRole("alert").filter({ hasText: /Assignment Success|Assignment created successfully/ })).toBeVisible({ timeout: 60_000 }),
        { keepMs: 1500 },
      );
      await demo.rest();
      await demo.beat(3000);

    },
  );
});
