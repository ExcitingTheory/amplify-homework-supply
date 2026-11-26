import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getUnit, send } = vi.hoisted(() => ({
  getUnit: vi.fn(),
  send: vi.fn(),
}));

vi.mock("@/utils/amplifyServerClient", () => ({
  getServerClient: () => ({ models: { Unit: { get: getUnit } } }),
}));

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send = send;
  },
  GetObjectCommand: class {
    constructor(public input: { Bucket: string; Key: string }) {}
  },
}));

import { loadPublishedUnitContent } from "@/utils/publishedUnitContent";

describe("loadPublishedUnitContent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("AMPLIFY_STORAGE_BUCKET_NAME", "test-bucket");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("loads the same type-scoped object used by published units", async () => {
    getUnit.mockResolvedValue({
      data: { id: "unit-1", publishedContentVersion: 1 },
    });
    send.mockResolvedValue({
      Body: { transformToString: async () => "published content" },
    });

    await expect(loadPublishedUnitContent("unit-1")).resolves.toBe(
      "published content",
    );
    expect(send.mock.calls[0][0].input).toEqual({
      Bucket: "test-bucket",
      Key: "protected/units/unit-1/published.json",
    });
  });

  it("does not fetch an unpublished unit", async () => {
    getUnit.mockResolvedValue({ data: { publishedContentVersion: null } });

    await expect(loadPublishedUnitContent("unit-1")).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});
