/**
 * observeQuery with a polling fallback.
 *
 * Models read through a per-record group field (Squad's learnerGroup and
 * instructorGroup, SectionProgress's instructorGroup) get a live-update filter
 * listing the user's Cognito groups. AppSync accepts at most 5 values there,
 * so for a user in more than 5 groups the subscription fails with "exceeds
 * maximum value limit". Instead of going blank, this switches to re-listing
 * the same records every `pollMs` for that user.
 */

interface ObservableModel<T> {
  observeQuery(args?: any): {
    subscribe(observer: {
      next: (value: { items: T[] }) => void;
      error: (err: unknown) => void;
    }): { unsubscribe(): void };
  };
  list(args?: any): Promise<{ data?: T[] | null; nextToken?: string | null }>;
}

export interface ObserveHandlers<T> {
  next: (items: T[]) => void;
  error?: (err: unknown) => void;
}

export function isSubscriptionFilterLimitError(err: unknown): boolean {
  const messages: string[] = [];
  const e = err as { message?: unknown; errors?: Array<{ message?: unknown }> };
  if (typeof e?.message === "string") messages.push(e.message);
  if (Array.isArray(e?.errors)) {
    for (const inner of e.errors) {
      if (typeof inner?.message === "string") messages.push(inner.message);
    }
  }
  if (typeof err === "string") messages.push(err);
  return messages.some((m) => /exceeds maximum value limit/i.test(m));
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
        if (!stopped) handlers.next(items);
      } catch (err) {
        if (!stopped) handlers.error?.(err);
      }
    }
    if (!stopped) timer = setTimeout(poll, pollMs);
  };

  const subscription = model.observeQuery(args).subscribe({
    next: ({ items }) => {
      if (!stopped) handlers.next(items);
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
