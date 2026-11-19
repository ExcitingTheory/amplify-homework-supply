export const REWARDS_CONNECTION_TYPE = "homework-supply:storybook-rewards";

export interface RewardsProgress {
  completedTasks: string[];
  completedPersonas: string[];
}

export interface RewardsCredentials {
  type: typeof REWARDS_CONNECTION_TYPE;
  connectionId: string;
  endpoint: string;
  token: string;
  expiresAt: number;
  username: string;
}

export interface RewardsClaimResult {
  newBadges: string[];
  updatedBadges: string[];
  totalBadges: number;
}

export function getRewardsBackendOrigin(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    (url.hostname !== "homework.supply" &&
      !url.hostname.endsWith(".homework.supply")) ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Enter an HTTPS homework.supply address without a path or port.",
    );
  }
  return url.origin;
}

export function isStorybookOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.origin === value &&
      !url.username &&
      !url.password &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

export function isRewardsCredentials(
  value: unknown,
): value is RewardsCredentials {
  if (!isRecord(value)) return false;
  return (
    value.type === REWARDS_CONNECTION_TYPE &&
    typeof value.connectionId === "string" &&
    typeof value.endpoint === "string" &&
    /^https:\/\/[a-z0-9]+\.appsync-api\.[a-z0-9-]+\.amazonaws\.com\/graphql$/.test(
      value.endpoint,
    ) &&
    typeof value.token === "string" &&
    value.token.length > 0 &&
    typeof value.expiresAt === "number" &&
    Number.isFinite(value.expiresAt) &&
    value.expiresAt > Date.now() &&
    typeof value.username === "string" &&
    value.username.length > 0
  );
}

export function parseRewardsClaimResponse(value: unknown): RewardsClaimResult {
  if (!isRecord(value)) throw new Error("Invalid badge claim response.");
  if (Array.isArray(value.errors) && value.errors.length) {
    const first = value.errors[0];
    throw new Error(
      isRecord(first) && typeof first.message === "string"
        ? first.message
        : "Badge claim was rejected.",
    );
  }
  const data = isRecord(value.data)
    ? value.data.claimStorybookBadges
    : undefined;
  const result: unknown = typeof data === "string" ? JSON.parse(data) : data;
  if (
    !isRecord(result) ||
    !isStringArray(result.newBadges) ||
    !isStringArray(result.updatedBadges) ||
    typeof result.totalBadges !== "number" ||
    !Number.isInteger(result.totalBadges) ||
    result.totalBadges < 0
  ) {
    throw new Error("The backend did not return a valid badge claim result.");
  }
  return {
    newBadges: result.newBadges,
    updatedBadges: result.updatedBadges,
    totalBadges: result.totalBadges,
  };
}
