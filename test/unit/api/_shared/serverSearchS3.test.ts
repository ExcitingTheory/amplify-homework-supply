/**
 * How the search-bundle loaders read S3 errors.
 */
import { describe, expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send = send;
  },
  GetObjectCommand: class {
    constructor(public input: unknown) {}
  },
}));

process.env.AMPLIFY_STORAGE_BUCKET_NAME = "bucket";
const { loadBundleObject, loadBundleFromS3 } = await import(
  "../../../../app/api/_shared/serverSearch"
);

const s3Error = (name: string, status: number) =>
  Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });

describe("search bundle loading", () => {
  it.each([
    ["NoSuchKey", 404],
    // What S3 says for a missing key when the caller lacks s3:ListBucket,
    // as the hosting role does
    ["AccessDenied", 403],
  ])("treats %s as a bundle that does not exist yet", async (name, status) => {
    send.mockRejectedValueOnce(s3Error(name, status));
    await expect(loadBundleObject("search-index/instructor/x.json")).resolves.toBeNull();
    send.mockRejectedValueOnce(s3Error(name, status));
    await expect(loadBundleFromS3("search-index/instructor/x.json")).resolves.toBeNull();
  });

  it("still reports other failures", async () => {
    send.mockRejectedValueOnce(s3Error("InternalError", 500));
    await expect(loadBundleObject("search-index/instructor/x.json")).rejects.toThrow("InternalError");
  });
});
