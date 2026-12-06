/**
 * observeQuery with a polling fallback.
 *
 * Models read through a per-record group field (Squad's learnerGroup and
 * instructorGroup, SectionProgress's instructorGroup) get a live-update filter
 * listing the user's Cognito groups. AppSync accepts at most 5 values there,
 * so for a user in more than 5 groups the subscription fails with "exceeds
 * maximum value limit". It also allows at most 10 filter combinations, and a
 * model with an owner rule and two group fields (Grade: instructorGroup and
 * peerReviewGroup) passes that for a learner in 5 groups ("Filters
 * combination exceed maximum limit 10"). Instead of going blank, this
 * switches to re-listing the same records every `pollMs` for that user.
 */

interface ObservableModel<T> {
  observeQuery(args?: any): {
    subscribe(observer: {
      next: (value: { items: T[]; isSynced?: boolean }) => void;
      error: (err: unknown) => void;
    }): { unsubscribe(): void };
  };
  list(args?: any): Promise<{ data?: T[] | null; nextToken?: string | null }>;
}

export interface ObserveHandlers<T> {
  /** `isSynced` is false while observeQuery is still loading pages; a poll is always complete. */
  next: (items: T[], meta: { isSynced?: boolean }) => void;
  error?: (err: unknown) => void;
}

type ErrorShape = {
  message?: unknown;
  errors?: Array<{ message?: unknown }>;
  error?: unknown;
};

export function isSubscriptionFilterLimitError(err: unknown): boolean {
  const messages: string[] = [];
  // observeQuery reports a failed subscription as { type, error: { errors } }.
  const collect = (value: unknown, depth: number) => {
    if (typeof value === "string") {
      messages.push(value);
      return;
    }
    const e = value as ErrorShape | null | undefined;
    if (!e || typeof e !== "object" || depth > 3) return;
    if (typeof e.message === "string") messages.push(e.message);
    if (Array.isArray(e.errors)) {
      for (const inner of e.errors) {
        if (typeof inner?.message === "string") messages.push(inner.message);
      }
    }
    collect(e.error, depth + 1);
  };
  collect(err, 0);
  return messages.some((m) =>
    /exceeds maximum value limit|filters combination exceed maximum limit/i.test(
      m,
    ),
  );
}

export function observeQueryWithPolling<T>(
  model: ObservableModel<T>,
  args: Record<string, unknown> | undefined,
  handlers: ObserveHandlers<T>,
  options: { pollMs?: number } = {},
): { unsubscribe(): void } {
  const pollMs = options.pollMs ?? 30_000;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const listAll = async (): Promise<T[]> => {
    const items: T[] = [];
    let nextToken: string | null | undefined;
    do {
      const page = await model.list({
        ...(args ?? {}),
        ...(nextToken ? { nextToken } : {}),
      });
      items.push(...(page?.data ?? []));
      nextToken = page?.nextToken;
    } while (nextToken && !stopped);
    return items;
  };

  const poll = async () => {
    if (stopped) return;
    const hidden = typeof document !== "undefined" && document.hidden;
    if (!hidden) {
      try {
        const items = await listAll();
        if (!stopped) handlers.next(items, { isSynced: true });
      } catch (err) {
        if (!stopped) handlers.error?.(err);
      }
    }
    if (!stopped) timer = setTimeout(poll, pollMs);
  };

  const subscription = model.observeQuery(args).subscribe({
    next: ({ items, isSynced }) => {
      if (!stopped) handlers.next(items, { isSynced });
    },
    error: (err) => {
      if (stopped) return;
      if (isSubscriptionFilterLimitError(err)) {
        void poll();
        return;
      }
      handlers.error?.(err);
    },
  });

  return {
    unsubscribe() {
      stopped = true;
      if (timer) clearTimeout(timer);
      subscription.unsubscribe();
    },
  };
}
