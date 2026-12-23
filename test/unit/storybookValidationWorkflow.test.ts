// @vitest-environment node
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it, vi } from "vitest";

const workflow = load(
  readFileSync(".github/workflows/storybook-validation.yml", "utf8"),
) as {
  permissions: Record<string, string>;
  jobs: { validate: { steps: { name: string; with?: { script: string } }[] } };
};
const script = workflow.jobs.validate.steps.find(
  (step) => step.name === "Comment PR with story stats",
)?.with?.script;

async function runCommentScript(createComment: ReturnType<typeof vi.fn>) {
  if (!script) throw new Error("Storybook comment script not found");
  const run = new (Object.getPrototypeOf(async () => {}).constructor)(
    "require",
    "github",
    "context",
    script,
  );
  await run(
    () => ({
      existsSync: () => true,
      readFileSync: () =>
        "**Total Story Files:** 1\n**Total Story Variants:** 2\n**Stories with Interaction Tests:** 1",
    }),
    { rest: { issues: { createComment } } },
    { issue: { number: 51 }, repo: { owner: "owner", repo: "repository" } },
  );
}

describe("Storybook validation PR comment", () => {
  it("uses the repository context and has permission to create a comment", async () => {
    const createComment = vi.fn().mockResolvedValue({});
    await runCommentScript(createComment);
    expect(workflow.permissions["pull-requests"]).toBe("write");
    expect(createComment).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "owner", repo: "repository", issue_number: 51 }),
    );
  });

  it("propagates comment failures", async () => {
    await expect(runCommentScript(vi.fn().mockRejectedValue(new Error("request failed"))))
      .rejects.toThrow("request failed");
  });
});
