/**
 * Hard timeout for stop-path awaits.
 *
 * Races `promise` against a timer that rejects with `message` after `ms`, so a
 * wedged stop can never hang the caller. The losing branch clears the timer
 * (no stray timers after a fast settle), and because `Promise.race` keeps its
 * handlers attached to both promises, a late rejection of the losing promise
 * stays handled — the helper can never produce an unhandled rejection. The
 * wrapped promise is never cancelled; use this only on paths where continuing
 * after a timeout is always safe (force-stop, session teardown).
 *
 * Pure aside from the timer: no clock reads, no globals, fully testable with
 * fake timers.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(message));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  });
}
