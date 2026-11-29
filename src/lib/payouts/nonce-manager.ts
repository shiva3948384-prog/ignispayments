// PROPOSED — thread-safe EVM nonce manager (Part 1B). NOT wired.
//
// A batch fires many transactions from one hot wallet. If two jobs read the
// same "pending" nonce, one tx replaces the other (or is dropped) and a payout
// silently fails. This manager reserves *consecutive* nonces under a per-address
// async lock, so concurrent workers never collide.
//
// Multi-process note: the in-process lock is exact within one Node/BullMQ
// worker. For several worker processes, back `fetchPendingNonce` with a Redis
// INCR or a DB `UPDATE ... RETURNING` so reservation is atomic across processes
// (see the architecture doc).

export interface NonceSource {
  /** `eth_getTransactionCount(address, "pending")` for (chain, address). */
  fetchPendingNonce(chain: string, address: string): Promise<bigint>;
}

export class EvmNonceManager {
  private readonly state = new Map<string, { next: bigint }>();
  private readonly tails = new Map<string, Promise<void>>();

  constructor(private readonly deps: NonceSource) {}

  private key(chain: string, address: string): string {
    return `${chain}:${address.toLowerCase()}`;
  }

  /** Run `fn` exclusively for a key (serialises concurrent reservations). */
  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => gate);
    this.tails.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }

  /** Reserve `count` consecutive nonces. Returns them in order. */
  async acquire(chain: string, address: string, count = 1): Promise<bigint[]> {
    if (count <= 0) return [];
    const key = this.key(chain, address);
    return this.withLock(key, async () => {
      let st = this.state.get(key);
      if (!st) {
        st = { next: await this.deps.fetchPendingNonce(chain, address) };
        this.state.set(key, st);
      }
      const start = st.next;
      st.next += BigInt(count);
      const out: bigint[] = [];
      for (let i = 0; i < count; i++) out.push(start + BigInt(i));
      return out;
    });
  }

  /**
   * Release a reserved nonce, but only if it is the most recently reserved one
   * (so we never hand out a nonce that a later tx already uses). Only call this
   * when the tx was definitely NOT broadcast.
   */
  async release(chain: string, address: string, nonce: bigint): Promise<void> {
    const key = this.key(chain, address);
    await this.withLock(key, async () => {
      const st = this.state.get(key);
      if (!st) return;
      if (st.next === nonce + 1n) st.next = nonce;
    });
  }

  /** Forget the local counter so the next acquire re-reads the chain. */
  async reset(chain: string, address: string): Promise<void> {
    const key = this.key(chain, address);
    await this.withLock(key, async () => {
      this.state.delete(key);
    });
  }

  /** Current next nonce (observability/tests); null if never acquired. */
  peek(chain: string, address: string): bigint | null {
    return this.state.get(this.key(chain, address))?.next ?? null;
  }
}