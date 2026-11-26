import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { serverList, clientList, joins, otherList } = vi.hoisted(() => ({
  serverList: vi.fn(),
  clientList: vi.fn(),
  joins: vi.fn(async () => ({ data: [], nextToken: null })),
  otherList: vi.fn(async () => ({ data: [], nextToken: null })),
}));

vi.mock("next/headers", () => ({ cookies: vi.fn() }));
vi.mock("aws-amplify/auth/server", () => ({
  fetchAuthSession: async () => ({
    tokens: { idToken: { payload: { "cognito:groups": ["Admins"] } } },
  }),
}));
vi.mock("@/utils/amplifyServerUtils", () => ({
  runWithAmplifyServerContext: ({
    operation,
  }: {
    operation: () => Promise<unknown>;
  }) => operation(),
}));
vi.mock("@/utils/amplifyServerClient", () => ({
  getServerClient: () => ({
    models: {
      File: { list: serverList },
      Unit: { list: otherList },
      Grade: { list: otherList },
      Word: { list: otherList },
      Question: { list: otherList },
      UnitFile: { list: joins },
      WordFile: { list: joins },
      QuestionFile: { list: joins },
      AssistantChatFile: { list: joins },
    },
  }),
}));
vi.mock("@/utils/amplifyClient", () => ({
  getAmplifyClient: () => ({ models: { File: { list: clientList } } }),
}));
vi.mock("../../app/[locale]/admin/_components/AdminRouteGuard", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../app/[locale]/admin/_components/adminSemanticSearch", () => ({
  useAdminSemanticSearch: () => ({ hits: null, searching: false }),
  mergeSearchResults: (
    items: unknown[],
    _hits: unknown,
    matches: (item: unknown) => boolean,
  ) => items.filter(matches),
}));

import FileListMaintenancePage from "../../app/[locale]/admin/files/page";
import ModerationDashboardPage from "../../app/[locale]/admin/moderation/page";

describe("admin file maintenance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const listFiles = async ({
      selectionSet,
    }: {
      selectionSet: readonly string[];
    }) => {
      return {
        data: [
          {
            id: "file-1",
            name: "Lesson audio",
            path: "protected/files/lesson.mp3",
            mimeType: "audio/mpeg",
            size: 1024,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
            moderation: selectionSet.includes("moderation.*")
              ? { status: "flagged", flags: null, checkedAt: null }
              : null,
          },
        ],
        nextToken: null,
      };
    };
    serverList.mockImplementation(listFiles);
    clientList.mockImplementation(listFiles);
  });

  it("loads and refreshes file moderation status without losing the flagged filter", async () => {
    const user = userEvent.setup();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(await FileListMaintenancePage());

      expect(screen.getByText("Lesson audio")).toBeInTheDocument();
      expect(screen.getAllByText("Flagged")).toHaveLength(2);
      expect(screen.queryByText("OK")).not.toBeInTheDocument();

      await act(async () => {
        await user.click(screen.getByRole("button", { name: /refresh/i }));
      });

      await waitFor(() => expect(clientList).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /refresh/i })).toBeEnabled(),
      );
      expect(screen.getByText("Lesson audio")).toBeInTheDocument();
      expect(screen.getAllByText("Flagged")).toHaveLength(2);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("includes flagged files from later pages in the moderation queue", async () => {
    serverList.mockReset()
      .mockResolvedValueOnce({
        data: [{
          id: "approved-file",
          owner: "approved-owner",
          moderation: { status: "approved" },
        }],
        nextToken: "page-2",
      })
      .mockResolvedValueOnce({
        data: [{
          id: "flagged-file",
          owner: "flagged-owner",
          moderation: {
            status: "flagged",
            flags: JSON.stringify({ categories: { violence: true } }),
            checkedAt: "2026-01-02T00:00:00Z",
          },
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-02T00:00:00Z",
        }],
        nextToken: null,
      });

    render(await ModerationDashboardPage());

    expect(screen.getByText("flagged-owner")).toBeInTheDocument();
    expect(screen.getByText("violence")).toBeInTheDocument();
    expect(screen.queryByText("approved-owner")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /review/i }))
      .toHaveAttribute("href", "/admin/files");
    expect(serverList).toHaveBeenNthCalledWith(1, {
      limit: 100,
      nextToken: undefined,
      selectionSet: ["id", "owner", "createdAt", "updatedAt", "moderation.*"],
    });
    expect(serverList).toHaveBeenNthCalledWith(2, {
      limit: 100,
      nextToken: "page-2",
      selectionSet: ["id", "owner", "createdAt", "updatedAt", "moderation.*"],
    });
  });
});
