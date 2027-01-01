import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  uploadData: vi.fn(),
  bind: vi.fn(),
  mutation: vi.fn(),
  fetchAuthSession: vi.fn(),
  getCurrentUser: vi.fn(),
}));

vi.mock("aws-amplify/storage", () => ({ uploadData: mocks.uploadData, remove: vi.fn() }));
vi.mock("aws-amplify/auth", () => ({
  fetchAuthSession: mocks.fetchAuthSession,
  getCurrentUser: mocks.getCurrentUser,
}));
vi.mock("../amplifyClient", () => ({
  getAmplifyClient: () => ({ mutations: { bindPeerReviewStorageIdentity: mocks.mutation } }),
}));
vi.mock("../peerReviewStorage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../peerReviewStorage")>();
  return { ...actual, bindPeerReviewStorageIdentity: mocks.bind };
});

import { uploadStudentSubmission } from "../userSubmissionStorage";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.uploadData.mockReturnValue({ result: Promise.resolve({ path: "saved" }) });
  mocks.bind.mockResolvedValue(undefined);
  mocks.fetchAuthSession.mockResolvedValue({ identityId: "identity" });
  mocks.getCurrentUser.mockResolvedValue({ userId: "owner", username: "owner" });
});

describe("submission peer identity binding", () => {
  const input = {
    file: new Blob(["audio"], { type: "audio/mpeg" }),
    gradeId: "grade",
    nodeKey: "question",
    fileType: "mp3",
  };

  it("binds the owner after a successful private upload", async () => {
    await uploadStudentSubmission(input);
    expect(mocks.bind).toHaveBeenCalledWith("grade");
  });

  it("preserves the upload and reports a failed peer binding", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      mocks.bind.mockRejectedValue(new Error("unavailable"));
      await expect(uploadStudentSubmission(input)).resolves.toMatchObject({ path: "saved" });
      expect(warning).toHaveBeenCalled();
    } finally {
      warning.mockRestore();
    }
  });

  it("uses identity-pool authorization and rejects a failed binding", async () => {
    const { bindPeerReviewStorageIdentity } =
      await vi.importActual<typeof import("../peerReviewStorage")>("../peerReviewStorage");
    mocks.mutation.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({
      errors: [{ message: "Unauthorized" }],
    });
    await expect(bindPeerReviewStorageIdentity("grade")).resolves.toBeUndefined();
    expect(mocks.mutation).toHaveBeenCalledWith(
      { gradeId: "grade" }, { authMode: "identityPool" },
    );
    await expect(bindPeerReviewStorageIdentity("grade")).rejects.toThrow("Unauthorized");
  });
});
