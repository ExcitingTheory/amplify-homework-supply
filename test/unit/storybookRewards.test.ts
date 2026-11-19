import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getRewardsBackendOrigin,
  parseRewardsClaimResponse,
  REWARDS_CONNECTION_TYPE,
} from "../../src/utils/storybookRewards";
import {
  getRewardsProgress,
  RewardsConnection,
} from "../../.storybook/code/rewards-connection";
import { getOnboardingEmitter } from "../../.storybook/code/onboarding-events";
import { ONBOARDING_TASKS } from "../../.storybook/code/onboarding-tasks";

const backend = "https://school.homework.supply";
const endpoint = "https://example.appsync-api.us-east-1.amazonaws.com/graphql";
const emitter = getOnboardingEmitter();
const fetchMock = vi.fn<typeof fetch>();
let connection: RewardsConnection;
let connectionId: string;

function complete(taskId: string) {
  emitter.emit({
    type: "task-completed",
    taskId,
    persona: "instructor",
    timestamp: Date.now(),
  });
}

function credentials(overrides = {}) {
  return {
    type: REWARDS_CONNECTION_TYPE,
    connectionId,
    endpoint,
    token: "test-id-token",
    expiresAt: Date.now() + 60_000,
    username: "real-account",
    ...overrides,
  };
}

function approve(
  data = credentials(),
  origin = backend,
  source: Window | null = window,
) {
  window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
}

beforeEach(() => {
  emitter.reset();
  connection = new RewardsConnection();
  vi.spyOn(window, "open").mockImplementation((url) => {
    connectionId = new URL(String(url)).searchParams.get("connection")!;
    return window;
  });
  vi.spyOn(window, "close").mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(
    new Response(
      JSON.stringify({
        data: {
          claimStorybookBadges: {
            newBadges: ["DOCS_EXPLORER"],
            updatedBadges: [],
            totalBadges: 1,
          },
        },
      }),
    ),
  );
});

afterEach(() => {
  connection.disconnect();
  emitter.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  fetchMock.mockReset();
});

describe("rewards backend boundary", () => {
  it.each([
    "https://homework.supply",
    "https://school.homework.supply",
    "https://nested.school.homework.supply/",
  ])("accepts a Homework Supply origin: %s", (value) => {
    expect(getRewardsBackendOrigin(value)).toBe(new URL(value).origin);
  });

  it.each([
    "http://school.homework.supply",
    "https://homework.supply.evil.example",
    "https://evilhomework.supply",
    "https://user:password@school.homework.supply",
    "https://school.homework.supply:444",
    "https://school.homework.supply/redirect",
    "https://school.homework.supply?redirect=evil",
    "https://school.homework.supply#fragment",
  ])("rejects unsafe backend addresses: %s", (value) => {
    expect(() => connection.connect(value)).toThrow();
    expect(window.open).not.toHaveBeenCalled();
  });

  it("rejects missing data and GraphQL errors instead of claiming success", () => {
    expect(() => parseRewardsClaimResponse({ data: {} })).toThrow(
      /valid badge claim/,
    );
    expect(() =>
      parseRewardsClaimResponse({ errors: [{ message: "Unauthorized" }] }),
    ).toThrow("Unauthorized");
  });
});

describe("separate rewards connection", () => {
  it("rejects credentials from another origin, window, connection, or endpoint", () => {
    connection.connect(backend);
    approve(credentials(), "https://other.homework.supply");
    approve(credentials(), backend, null);
    approve(credentials({ connectionId: "another-connection" }));
    approve(credentials({ endpoint: "https://evil.example/graphql" }));
    expect(connection.getSnapshot().status).toBe("connecting");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("closes the approved popup and automatically syncs existing and new progress", async () => {
    complete("instructor-setup-class");
    connection.connect(backend);
    approve();
    await vi.waitFor(() =>
      expect(connection.getSnapshot().status).toBe("connected"),
    );
    expect(window.close).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      endpoint,
      expect.objectContaining({
        credentials: "omit",
        headers: expect.objectContaining({ Authorization: "test-id-token" }),
      }),
    );
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.variables.completedTasks).toEqual(["instructor-setup-class"]);
    expect(connection.getSnapshot()).not.toHaveProperty("token");

    // Each fetch needs its own Response body.
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            claimStorybookBadges: {
              newBadges: [],
              updatedBadges: ["DOCS_EXPLORER"],
              totalBadges: 1,
            },
          },
        }),
      ),
    );
    complete("instructor-add-quiz");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const nextBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(nextBody.variables.completedTasks).toEqual([
      "instructor-add-quiz",
      "instructor-setup-class",
    ]);
    expect(nextBody.variables).not.toHaveProperty("xp");
    await vi.waitFor(() =>
      expect(connection.getSnapshot().status).toBe("connected"),
    );
  });

  it("does not resend unchanged progress and does not sync after disconnecting", async () => {
    complete("instructor-setup-class");
    connection.connect(backend);
    approve();
    await vi.waitFor(() =>
      expect(connection.getSnapshot().status).toBe("connected"),
    );
    await connection.sync();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    connection.disconnect();
    complete("instructor-add-quiz");
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("expires the in-memory connection without keeping a window open", async () => {
    vi.useFakeTimers();
    connection.connect(backend);
    approve(credentials({ expiresAt: Date.now() + 1000 }));
    expect(connection.getSnapshot().username).toBe("real-account");
    await vi.advanceTimersByTimeAsync(1001);
    expect(connection.getSnapshot().status).toBe("disconnected");
    expect(connection.getSnapshot().username).toBeUndefined();
    expect(connection.getSnapshot().message).toContain("expired");
  });

  it("surfaces failed claims and retries the same progress", async () => {
    complete("instructor-setup-class");
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: {} })));
    connection.connect(backend);
    approve();
    await vi.waitFor(() =>
      expect(connection.getSnapshot().status).toBe("error"),
    );
    expect(connection.getSnapshot().message).toContain("valid badge claim");
    await connection.sync();
    expect(connection.getSnapshot().status).toBe("connected");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports blocked popups without touching the simulated identity", () => {
    emitter.setPersona("learner");
    vi.mocked(window.open).mockReturnValueOnce(null);
    expect(() => connection.connect(backend)).toThrow(
      /Allow the sign-in popup/,
    );
    expect(emitter.getPersona()).toBe("learner");
  });

  it("certifies the core persona tasks without requiring extra-credit tasks", () => {
    for (const task of ONBOARDING_TASKS.filter(
      (task) => task.persona === "instructor",
    )) {
      complete(task.id);
    }
    complete("getting-started-storybook-basics");
    const progress = getRewardsProgress();
    expect(progress.completedPersonas).toEqual(["instructor"]);
    expect(progress.completedTasks).toHaveLength(
      new Set(progress.completedTasks).size,
    );
  });
});
