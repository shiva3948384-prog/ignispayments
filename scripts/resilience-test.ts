// Resilience primitives: bounded concurrency, timeouts and the circuit breaker
// (offline, deterministic).
//
//   npx tsx scripts/resilience-test.ts   (or: npm run resilience-test)
//
// These are the guards that keep the server alive under heavy load, so we prove
// the exact behaviours the HTTP layer relies on: shedding with a 503 rather than
// queueing forever, timing queries out, and failing fast after a burst of errors.

import {
  Semaphore,
  CircuitBreaker,
  withTimeout,
  OverloadedError,
  TimeoutError,
} from "../src/lib/resilience";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main(): Promise<void> {
  // ---- OverloadedError -----------------------------------------------------
  {
    const e = new OverloadedError();
    check("overloaded: default retryAfterSec is 2", e.retryAfterSec === 2);
    check("overloaded: code is OVERLOADED", e.code === "OVERLOADED");
    const e2 = new OverloadedError("busy", 5);
    check("overloaded: custom retryAfterSec", e2.retryAfterSec === 5);
  }

  // ---- withTimeout ---------------------------------------------------------
  {
    const fast = await withTimeout(Promise.resolve(42), 100, "fast");
    check("timeout: resolves a fast promise", fast === 42);

    let timedOut: unknown = null;
    try {
      await withTimeout(new Promise((r) => setTimeout(() => r(1), 60)), 10, "slow");
    } catch (err) {
      timedOut = err;
    }
    check("timeout: rejects with TimeoutError", timedOut instanceof TimeoutError);

    // ms <= 0 disables the timeout (pass-through).
    const passthrough = await withTimeout(Promise.resolve("ok"), 0, "off");
    check("timeout: 0 disables the limit", passthrough === "ok");

    // A promise that rejects after the timeout must not crash the process
    // (its rejection is still handled).
    await withTimeout(
      new Promise((_, rej) => setTimeout(() => rej(new Error("late")), 30)),
      5,
      "late",
    ).catch(() => {});
    await new Promise((r) => setTimeout(r, 40));
    check("timeout: late rejection is absorbed", true);
  }

  // ---- Semaphore: capacity, queue, release ---------------------------------
  {
    const gate = new Semaphore(2, 1);

    const r1 = await gate.acquire(1000);
    const r2 = await gate.acquire(1000);
    check("semaphore: two slots acquired", gate.inflight === 2 && gate.waiting === 0);

    // Third caller queues (not resolved yet).
    let thirdResolved = false;
    const p3 = gate.acquire(1000).then((rel) => {
      thirdResolved = true;
      return rel;
    });
    check("semaphore: third caller waits", gate.waiting === 1 && !thirdResolved);

    // Queue is full (maxWaiters = 1): the next caller is shed immediately.
    let shed: unknown = null;
    try {
      await gate.acquire(1000);
    } catch (err) {
      shed = err;
    }
    check("semaphore: sheds when the queue is full", shed instanceof OverloadedError);

    // Releasing hands the slot straight to the waiter.
    r1();
    const rel3 = await p3;
    check("semaphore: waiter runs after a release", thirdResolved && gate.inflight === 2);

    r2();
    rel3();
    check("semaphore: fully drained", gate.inflight === 0 && gate.waiting === 0);
  }

  // ---- Semaphore: queue wait timeout ---------------------------------------
  {
    const gate = new Semaphore(1, 5);
    const held = await gate.acquire(1000);

    let err: unknown = null;
    const start = Date.now();
    try {
      await gate.acquire(30); // all slots busy, short deadline
    } catch (e) {
      err = e;
    }
    const waited = Date.now() - start;
    check("semaphore: waiting caller times out", err instanceof OverloadedError);
    check(
      "semaphore: timeout respected",
      waited >= 25 && waited < 1000,
      `waited ${waited}ms`,
    );
    check("semaphore: timed-out waiter is removed", gate.waiting === 0);

    held();
  }

  // ---- CircuitBreaker ------------------------------------------------------
  {
    const b = new CircuitBreaker(2, 50);
    check("breaker: starts closed", b.open === false);
    b.failure();
    check("breaker: stays closed below threshold", b.open === false);
    b.failure();
    check("breaker: opens at threshold", b.open === true);

    b.success();
    check("breaker: success resets it", b.open === false);

    const off = new CircuitBreaker(0, 50);
    for (let i = 0; i < 100; i++) off.failure();
    check("breaker: threshold 0 disables it", off.open === false);
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
