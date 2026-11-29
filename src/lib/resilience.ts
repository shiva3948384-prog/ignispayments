// In-process resilience primitives.
//
// The single biggest cause of a crashed gateway is unbounded work piling up
// behind a slow database: requests keep arriving, every one opens a query, and
// the Node process runs out of memory before the database ever recovers. These
// helpers bound that:
//
//   * Semaphore       — caps how many database operations run at once. Extra
//                       work waits briefly and, if the queue is also full, is
//                       rejected fast with a 503 instead of queuing forever.
//   * withTimeout     — turns a hung query into a bounded failure.
//   * CircuitBreaker  — after a burst of failures, fail fast for a short
//                       cooldown so a struggling database can catch its breath.
//
// Everything here is per-process and dependency-free (no Redis): exactly what a
// single-instance deployment behind Cloudflare needs to stay up under load.

export class OverloadedError extends Error {
  readonly code = "OVERLOADED";
  readonly retryAfterSec: number;
  constructor(
    message = "Server is busy. Please retry shortly.",
    retryAfterSec = 2,
  ) {
    super(message);
    this.name = "OverloadedError";
    this.retryAfterSec = retryAfterSec;
  }
}

export class TimeoutError extends Error {
  readonly code = "TIMEOUT";
  constructor(label: string, ms: number) {
    super(`${label} timed out after ${ms}ms`);
    this.name = "TimeoutError";
  }
}

type Waiter = {
  settle: (release: () => void) => void;
  fail: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  done: boolean;
};

/**
 * Counting semaphore with a bounded wait queue.
 *
 * `acquire()` resolves with a `release` callback (idempotent). If all slots are
 * taken it queues the caller; if the queue is full or the wait exceeds the
 * deadline it rejects with `OverloadedError` so the HTTP layer can shed load.
 */
export class Semaphore {
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(
    private readonly max: number,
    private readonly maxWaiters: number,
  ) {}

  get inflight(): number {
    return this.active;
  }

  get waiting(): number {
    return this.waiters.length;
  }

  acquire(timeoutMs: number, retryAfterSec = 2): Promise<() => void> {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve(this.makeRelease());
    }
    if (this.waiters.length >= this.maxWaiters) {
      return Promise.reject(
        new OverloadedError("Server is busy. Please retry shortly.", retryAfterSec),
      );
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        settle: resolve,
        fail: reject,
        done: false,
        timer: setTimeout(() => {
          if (waiter.done) return;
          waiter.done = true;
          const i = this.waiters.indexOf(waiter);
          if (i >= 0) this.waiters.splice(i, 1);
          reject(
            new OverloadedError(
              "Server is busy. Please retry shortly.",
              retryAfterSec,
            ),
          );
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  private makeRelease(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      const next = this.waiters.shift();
      if (next && !next.done) {
        // Hand the slot straight to the waiter — `active` stays the same.
        next.done = true;
        clearTimeout(next.timer);
        next.settle(this.makeRelease());
      } else {
        this.active--;
      }
    };
  }
}

/** Reject `p` if it has not settled within `ms`. */
export function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return p;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(label, ms)), ms);
    p.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Opens ("fails fast") for `cooldownMs` after `threshold` consecutive failures.
 * `threshold <= 0` disables the breaker entirely.
 */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;

  constructor(
    private readonly threshold: number,
    private readonly cooldownMs: number,
  ) {}

  get open(): boolean {
    return this.openUntil > Date.now();
  }

  get retryAfterSec(): number {
    return Math.max(1, Math.ceil((this.openUntil - Date.now()) / 1000));
  }

  success(): void {
    this.failures = 0;
    this.openUntil = 0;
  }

  failure(): void {
    if (this.threshold <= 0) return;
    if (++this.failures >= this.threshold) {
      this.openUntil = Date.now() + this.cooldownMs;
      this.failures = 0;
    }
  }
}
