import {
  getRewardsBackendOrigin,
  isRewardsCredentials,
  parseRewardsClaimResponse,
  type RewardsCredentials,
  type RewardsProgress,
} from "../../src/utils/storybookRewards";
import { getOnboardingEmitter } from "./onboarding-events";
import { ONBOARDING_TASKS } from "./onboarding-tasks";

export interface RewardsConnectionState {
  status: "disconnected" | "connecting" | "connected" | "syncing" | "error";
  backend?: string;
  username?: string;
  expiresAt?: number;
  message: string;
}

const CLAIM_MUTATION = `mutation ClaimStorybookBadges($completedTasks: [String!]!, $completedPersonas: [String!]!) {
  claimStorybookBadges(completedTasks: $completedTasks, completedPersonas: $completedPersonas)
}`;

export function getRewardsProgress(): RewardsProgress {
  const emitter = getOnboardingEmitter();
  const personas = ["instructor", "learner", "translator"] as const;
  const completedTasks = new Set<string>();
  const completedPersonas: string[] = [];
  for (const persona of personas) {
    for (const task of ONBOARDING_TASKS) {
      if (
        (task.persona === persona || task.persona === "all") &&
        emitter.isTaskCompleted(task.id, persona)
      ) {
        completedTasks.add(task.id);
      }
    }
    // Shared exploration/extra-credit tasks don't gate persona certification.
    const tasks = ONBOARDING_TASKS.filter((task) => task.persona === persona);
    if (tasks.length && tasks.every((task) => completedTasks.has(task.id))) {
      completedPersonas.push(persona);
    }
  }
  return { completedTasks: [...completedTasks].sort(), completedPersonas };
}

export class RewardsConnection {
  private state: RewardsConnectionState = {
    status: "disconnected",
    message:
      "Story users stay simulated. Connect a real account for badges only.",
  };
  private listeners = new Set<() => void>();
  private credentials?: RewardsCredentials;
  private pending?: { popup: Window; backend: string; connectionId: string };
  private cleanup?: () => void;
  private abort?: AbortController;
  private lastSynced?: string;
  private syncing = false;
  private syncAgain = false;

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(state: RewardsConnectionState) {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }

  disconnect = () => {
    this.cleanup?.();
    this.cleanup = undefined;
    this.pending?.popup.close();
    this.pending = undefined;
    this.credentials = undefined;
    this.abort?.abort();
    this.abort = undefined;
    this.lastSynced = undefined;
    this.syncing = false;
    this.syncAgain = false;
    this.update({
      status: "disconnected",
      message: "Rewards disconnected. Story users and app login are unchanged.",
    });
  };

  connect = (value: string) => {
    const backend = getRewardsBackendOrigin(value);
    this.disconnect();
    const connectionId = crypto.randomUUID();
    const url = new URL("/storybook-rewards", backend);
    url.searchParams.set("origin", window.location.origin);
    url.searchParams.set("connection", connectionId);
    const popup = window.open(url.href, "_blank", "popup,width=560,height=760");
    if (!popup) throw new Error("Allow the sign-in popup, then connect again.");
    this.pending = { popup, backend, connectionId };
    this.update({
      status: "connecting",
      backend,
      message: "Sign in and approve in the popup. It will close automatically.",
    });

    const handleMessage = (event: MessageEvent<unknown>) => {
      if (
        event.origin !== backend ||
        event.source !== popup ||
        !isRewardsCredentials(event.data) ||
        event.data.connectionId !== connectionId
      ) {
        return;
      }
      this.credentials = event.data;
      this.pending = undefined;
      window.removeEventListener("message", handleMessage);
      window.clearInterval(closedTimer);
      window.clearTimeout(connectionTimer);
      popup.close();
      this.update({
        status: "connected",
        backend,
        username: event.data.username,
        expiresAt: event.data.expiresAt,
        message:
          "Connected. Completed tasks sync automatically; no XP is awarded.",
      });
      const expiryTimer = window.setTimeout(
        () => {
          this.disconnect();
          this.update({
            status: "disconnected",
            backend,
            message: "Rewards session expired. Reconnect to continue syncing.",
          });
        },
        Math.min(event.data.expiresAt - Date.now(), 2_147_483_647),
      );
      const unsubscribe = getOnboardingEmitter().on((onboardingEvent) => {
        if (onboardingEvent.type === "task-completed") {
          // The emitter notifies listeners before persisting the completion.
          queueMicrotask(() => void this.sync());
        }
      });
      this.cleanup = () => {
        window.clearTimeout(expiryTimer);
        unsubscribe();
      };
      void this.sync();
    };
    window.addEventListener("message", handleMessage);
    const closedTimer = window.setInterval(() => {
      if (popup.closed) {
        this.disconnect();
        this.update({
          status: "error",
          message: "The sign-in popup closed before approval. Connect again.",
        });
      }
    }, 500);
    const connectionTimer = window.setTimeout(() => {
      this.disconnect();
      this.update({
        status: "error",
        message:
          "Connection timed out. Check that the selected instance supports rewards.",
      });
    }, 300_000);
    this.cleanup = () => {
      window.removeEventListener("message", handleMessage);
      window.clearInterval(closedTimer);
      window.clearTimeout(connectionTimer);
    };
  };

  sync = async () => {
    const credentials = this.credentials;
    if (!credentials) return;
    if (this.syncing) {
      this.syncAgain = true;
      return;
    }
    if (credentials.expiresAt <= Date.now()) {
      this.disconnect();
      this.update({
        status: "disconnected",
        message: "Rewards session expired. Reconnect to continue syncing.",
      });
      return;
    }
    const progress = getRewardsProgress();
    const key = JSON.stringify(progress);
    if (!progress.completedTasks.length || key === this.lastSynced) return;
    const abort = new AbortController();
    this.abort = abort;
    this.syncing = true;
    this.update({
      ...this.state,
      status: "syncing",
      message: "Syncing documentation badges...",
    });
    const requestTimer = window.setTimeout(
      () => abort.abort(new Error("Badge sync timed out. Retry sync.")),
      30_000,
    );
    try {
      const response = await fetch(credentials.endpoint, {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: credentials.token,
        },
        body: JSON.stringify({ query: CLAIM_MUTATION, variables: progress }),
        signal: abort.signal,
      });
      if (!response.ok)
        throw new Error(`Badge sync failed (HTTP ${response.status}).`);
      const body: unknown = await response.json();
      const result = parseRewardsClaimResponse(body);
      if (this.credentials !== credentials) return;
      this.lastSynced = key;
      this.update({
        ...this.state,
        status: "connected",
        message: `Badges synced. ${result.newBadges.length} new; ${result.totalBadges} total. No XP awarded.`,
      });
    } catch (error) {
      if (this.credentials !== credentials) return;
      this.update({
        ...this.state,
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Badge sync failed. Retry or reconnect.",
      });
    } finally {
      window.clearTimeout(requestTimer);
      if (this.credentials === credentials) {
        this.syncing = false;
        if (this.syncAgain) {
          this.syncAgain = false;
          void this.sync();
        }
      }
    }
  };
}

export const rewardsConnection = new RewardsConnection();
