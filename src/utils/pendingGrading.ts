/**
 * Grading work still in flight in this browser: answers being graded on the
 * server (serverGrading.ts) and answers being saved (useResponseRecorder).
 *
 * Finishing a practice drill completes its grade from the answers the
 * backend has stored, so the drill waits here first: an answer graded a
 * moment before "Finish" would otherwise arrive after the grade is final.
 */

const pending = new Set<Promise<unknown>>();

/** Tracks `work` until it settles, and returns it. */
export function trackGrading<T>(work: Promise<T>): Promise<T> {
  pending.add(work);
  const done = () => {
    pending.delete(work);
  };
  work.then(done, done);
  return work;
}

export function hasPendingGrading(): boolean {
  return pending.size > 0;
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Resolves once no grading work is in flight, or after `timeoutMs`. A step
 * that settles may start the next one (grading, then saving), so this waits
 * until a task passes with nothing new started.
 */
export async function settleGrading(timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await nextTask();
    if (pending.size === 0) return;
    const left = deadline - Date.now();
    if (left <= 0) return;
    await Promise.race([
      Promise.allSettled([...pending]),
      new Promise<void>((resolve) => setTimeout(resolve, left)),
    ]);
  }
}
