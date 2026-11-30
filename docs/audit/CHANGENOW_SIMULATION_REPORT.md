# ChangeNOW / 1inch Swap Simulation Report

**Harness:** `scripts/audit/changenow-simulation.ts`
**Command:** `npx tsx scripts/audit/changenow-simulation.ts`
**Result:** **45 passed, 0 failed** (exit 0, 0.3 s)
**Isolation:** a `node:http` server on `127.0.0.1:0` impersonates the ChangeNOW v2 and 1inch v6 quote endpoints. Every request is recorded. No real API key exists, no order is created, no funds move.

---

## 1. What is simulated

| Endpoint | Mock response |
|---|---|
| `GET /v2/exchange/estimated-amount` | `{ estimatedAmount, transactionId: "mock-cn-tx-1", validUntil }` |
| `GET /swap/v6.0/{chainId}/quote` | `{ dstAmount: "99000000000000000000" }` (99 DAI for $100) |
| failure modes | HTTP 500; malformed `estimatedAmount` (`"not-a-number"`) |

The mock deliberately returns **99% of a $100 swap**, so $1 is *third-party liquidity* (provider cost), **not** our fee. That distinction is the point of the suite.

## 2. Assertions

### ChangeNOW cross-chain (18)

| Assertion | Result |
|---|---|
| Quote is valid | ✓ |
| Provider recorded as `changenow` | ✓ |
| Provider quote id (`mock-cn-tx-1`) carried through | ✓ |
| Quote expiry = `min(engine TTL, provider validUntil)` | ✓ |
| Third-party liquidity = **$1.00** | ✓ |
| Our swap-partner fee = **0.30% ($0.30)** | ✓ |
| No separate gas line (folded by the provider) | ✓ |
| **Gateway fee is zero on a swap** | ✓ |
| **Total fees = $1.00 + $0.30 (never $0.60 gateway too)** | ✓ |
| Merchant net = $100 − $1.30 = **$98.70** | ✓ |
| Line items sum to the total | ✓ |
| Called `/exchange/estimated-amount` | ✓ |
| `fromCurrency` ticker = `usdtbsc` | ✓ |
| `toCurrency` ticker = `btc` | ✓ |
| `fromAmount` in base units (USDT.BEP20, 18 dp) = `100000000000000000000` | ✓ |
| `flow=standard` | ✓ |
| `type=direct` | ✓ |
| `x-changenow-api-key` header present when configured | ✓ |

### Routing (2)

- `USDT.BEP20 → USDT.TRC20` is **CROSS_CHAIN** (same symbol, different network — a symbol is not a network).
- `BTC → ETH` is **CROSS_CHAIN**.

### Quote expiry (4)

- Engine DTO never outlives a **shorter** provider `validUntil`.
- A short-lived quote is still valid.
- An **already-stale** provider quote is **invalid**.
- `SWAP_QUOTE_EXPIRED` is surfaced in `errors`.

### 1inch same-chain (10)

| Assertion | Result |
|---|---|
| Quote is valid, provider `1inch` | ✓ |
| Liquidity = $1.00 | ✓ |
| Partner = $0.30 | ✓ |
| Total = $1.30 | ✓ |
| **Gateway = 0** | ✓ |
| Line items sum | ✓ |
| Called `/swap/v6.0/1/quote` | ✓ |
| `src=usdterc20`, `dst=dai` | ✓ |
| `amount=100000000` (base units) | ✓ |
| `Authorization: Bearer` present | ✓ |

### Provider failures (3)

- HTTP 500 → quote **invalid**, `SWAP_QUOTE_FAILED` surfaced.
- An unpriceable swap charges **no** partner fee and **no** liquidity (never invents a number).
- Malformed `estimatedAmount` → quote **invalid**.

### No key leak (2)

- With no key configured, **no** `x-changenow-api-key` header is sent.
- With no key configured, **no** `Authorization` header is sent.

## 3. Why this matters

1. **Fee honesty.** The provider's own cost (liquidity) and our 0.30% partner fee are separate lines. A merchant can see exactly who took what. Nothing is folded into the swap rate.
2. **No double charge.** The single most dangerous bug in a two-fee system is charging both the 0.30% gateway fee and the 0.30% partner fee (0.60%). The suite asserts the gateway line is **0** on every swap, for both ChangeNOW and 1inch.
3. **Quote integrity.** A DTO must not advertise a price past the provider's `validUntil`. The suite asserts the clamp and the stale-rejection.
4. **Fail closed.** A provider outage produces an **invalid** quote, not a zero-fee one.

## 4. Not covered here (separate gates)

- Real ChangeNOW / 1inch API keys and rate limits → needs provider credentials (blocked).
- On-chain order creation / payout → never executed here.
- Slippage/failure of a *live* swap mid-flight → needs a funded testnet account.
- The Solidity `BatchPayoutRouter` / `PaymentFeeSplitter` → separate Hardhat suite (`contracts/proposed`, **18 passing**), **UNAUDITED**.

**ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.**