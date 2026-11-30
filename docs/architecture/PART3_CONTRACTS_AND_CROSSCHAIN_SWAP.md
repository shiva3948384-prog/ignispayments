# Part 3 — Smart Contracts & Cross-Chain 350+ Swap Routing

> **Status: PROPOSED · UNAUDITED · NOT WIRED · NOT DEPLOYED.**
> This document describes a new, isolated Part 3 package. Nothing here is
> imported by the live app, no contract is deployed, and no swap provider is
> called with real keys or real funds. Activation is gated on independent
> review — **XR-12** (payments/fees model) and **XR-13** (smart contracts /
> on-chain settlement) in `docs/audit/EXTERNAL_REVIEW_REGISTER.md`.

---

## 1. Scope

Part 3 adds two deliverables, both staged in isolation:

1. **On-chain fee/payout routers** (`contracts/proposed/`) — two Solidity
   contracts that make the pricing model *enforceable on-chain*, plus a Hardhat
   toolchain and tests.
2. **Cross-chain swap routing service** (`src/lib/swap/`) — a 350+ asset
   routing layer over **ChangeNOW API v2** (cross-chain) and **1inch Swap API**
   (same-chain EVM), returning every cost as a separate line item.

The design goal is the same as Part 1: **no hidden fees, every cost visible**,
with the money math done in integer minor units.

---

## 2. On-chain contracts

### 2.1 `PaymentFeeSplitter.sol`

Non-custodial pay-in router. Funds **never rest** in the contract: an incoming
payment is split atomically in one transaction.

| Function | What it does |
|---|---|
| `splitNative(invoiceId, merchant, validUntil, freeTier, signature)` | Splits `msg.value`; `msg.value` must equal the authorized gross amount. |
| `splitERC20(token, invoiceId, merchant, amount, validUntil, freeTier, signature)` | Pulls `amount` from the payer (`safeTransferFrom`) and forwards both shares. |
| `setGatewayFeeBps(bps)` | Owner-only; hard-capped at `MAX_GATEWAY_FEE_BPS = 100` (1.00%). |
| `setAdminFeeWallet`, `setBackendSigner` | Owner-only, non-zero. |
| `pause` / `unpause` | Owner-only circuit breaker. |
| `rescueToken` | Owner-only recovery of tokens accidentally sent to the (non-custodial) contract. |
| `hashPayInAuth(...)` | Returns the EIP-712 digest a backend/key can sign for a Free Tier pay-in. |

**Fee math.** `gatewayFee = ceil(amount * bps / 10_000)`,
`merchantAmount = amount - gatewayFee`. The two parts therefore **always sum
exactly to the gross** — no rounding dust is ever stranded.

**Default split.** 30 bps = **0.30%** to the admin fee wallet, **99.70%** to the
merchant. A `freeTier` payment sends **100%** to the merchant.

**Free Tier authorization.** The backend signs an EIP-712 `PayInAuth` struct:

```
PayInAuth(bytes32 invoiceId,address merchant,address token,uint256 amount,uint256 validUntil,bool freeTier)
```

Verification checks the recovered signer equals `backendSigner`, the
authorization is unexpired, and `invoiceId` has not been used before (replay
guard). Domain: `EIP712("IgnisPayments", "1")` + chainId + verifying contract.

**Event.**

```solidity
event PaymentSplitExecuted(
    bytes32 indexed invoiceId,
    address indexed merchant,
    address indexed payer,
    address token,               // address(0) for native
    uint256 grossAmount,
    uint256 merchantAmount,
    uint256 gatewayFee,
    bool freeTier
);
```

### 2.2 `BatchPayoutRouter.sol`

Multi-recipient payout router: pay many recipients in one transaction and route
the **flat per-recipient gateway fee** to the admin fee wallet in the same call.

| Function | Mode |
|---|---|
| `payoutERC20(token, recipients[], amounts[], feePerRecipient)` | **Self**: merchant calls directly, funds via allowance. |
| `payoutERC20ByRelayer(Batch, recipients[], amounts[], signature)` | **Relayer**: an authorized relayer executes a **merchant-signed** batch. |
| `payoutNative(recipients[], amounts[], feePerRecipient)` | Native coin; `msg.value` must equal principal + fees exactly. |
| `setRelayer`, `setAdminFeeWallet`, `pause`/`unpause`, `rescueToken`, `rescueNative` | Owner-only admin. |

**Safety invariants.**

- `MAX_RECIPIENTS = 500` (matches the Part 1B API cap).
- Array lengths must match; empty batch rejected.
- `ReentrancyGuard` on every payout entry point.
- Relayer batches are bound to an EIP-712 `BatchAuth` that commits to the
  **exact** `recipients[]` and `amounts[]` arrays via
  `recipientsHash = keccak256(abi.encode(recipients, amounts))`, plus a
  `batchId` replay guard and `validUntil` expiry.
- Native payouts use `Address.sendValue`, so any reverting recipient reverts the
  whole batch — atomic, never partially paid.

**Event.**

```solidity
event BatchPayoutExecuted(
    bytes32 indexed batchId,
    address indexed merchant,
    address indexed token,
    uint256 recipientCount,
    uint256 totalPrincipal,
    uint256 totalGatewayFee,
    address relayer
);
```

### 2.3 Toolchain & tests

- **Compiler:** `solc 0.8.20` (EVM target `paris`), optimizer on, 200 runs.
- **OpenZeppelin:** pinned to `@openzeppelin/contracts@5.0.2`. Later 5.x point
  releases raise the pragma to `^0.8.24`, so the pin is deliberate.
- **Runner:** Hardhat 2 + `@nomicfoundation/hardhat-ethers` + ethers v6, in the
  isolated `contracts/proposed/package.json`.

```bash
cd contracts/proposed
npm install
npm test
```

**Result:** `18 passing`.

- `PaymentFeeSplitter` (10): defaults; native 99.70/0.30 + event; fee-up and
  no-dust rounding; ERC-20 split; signed Free Tier 100%; replay rejected;
  expiry rejected; wrong-key rejected; fee cap + owner-only admin; pause;
  token rescue.
- `BatchPayoutRouter` (8): defaults; ERC-20 self batch + flat fee; native batch
  with exact funding; relayer happy path (merchant EIP-712) + replay rejected;
  non-relayer and forged-signature rejected; length/size validation; owner-only
  rescue; pause.

> A real defect was caught while compiling rather than by inspection: OZ v5
> `ECDSA.tryRecover` returns **three** values `(address, RecoverError, bytes32)`,
> and a second one in testing — the EIP-712 `BatchAuth` type string used
> `uint256 recipientsHash` while the signer used `bytes32`, producing a
> different type hash. Both are fixed and covered by the passing suite.

### 2.4 Explicit limitations (must be reviewed)

- **UNAUDITED.** Local tests are not an audit.
- `backendSigner` / `owner` are single keys — key custody, rotation and
  compromise response are off-chain operational controls.
- No upgradeability: a defect requires redeploy + migration.
- No on-chain access control on *who* may call `splitNative`/`splitERC20` (by
  design: anyone can pay an invoice); the merchant/token/amount binding in
  Free Tier mode is what is signed.
- The contracts do not enforce the monthly ₹5,00,000 Free-Tier **volume cap**;
  that is a backend decision expressed through signing or not signing.

---

## 3. Cross-chain swap routing (`src/lib/swap/swapRouter.service.ts`)

A 350+ asset routing layer behind injected `JsonHttp` and `PriceOracle` ports,
so the whole service is **hermetic-testable** offline.

### 3.1 Route selection

```
if (from.chain === to.chain && from.family === "evm") -> 1inch  (SAME_CHAIN_DEX)
else                                                   -> ChangeNOW (CROSS_CHAIN)
```

Note: a "same ticker, different network" pair (e.g. USDT-BEP20 → USDT-TRC20) is
**cross-chain** by construction and goes to ChangeNOW.

### 3.2 ChangeNOW API v2 (350+ universe, cross-chain)

| Method | Endpoint | Purpose |
|---|---|---|
| `listCurrencies(flow)` | `GET /exchange/currencies?active=true&flow=…` | Active currency universe (350+). |
| `getMinAmount(from,to,flow)` | `GET /exchange/min-amount` | Minimum deposit, in asset units **and** USD cents. |
| `quote(req)` | `GET /exchange/estimated-amount` | Estimated output, with `linkId` (partner commission) and `type=direct`. |
| `createOrder(...)` | `POST /exchange` | Pay-in order; funds go **straight to the payout address** (non-custodial). |
| `orderStatus(id)` | `GET /exchange/by-id` | Poll order status / payout hash. |

An API key, when configured, is sent as `x-changenow-api-key`.

### 3.3 1inch Swap API (same-chain EVM)

`OneInchSwapApi` supports `quote` and `swap` (unsigned tx: `to`, `data`,
`value`, `gas`) with chain IDs for Ethereum, BSC, Polygon, Arbitrum, Base and
Optimism. An API key, when configured, is sent as `Authorization: Bearer …`. The
service never signs or broadcasts; it returns calldata for the caller's wallet.

### 3.4 Fee separation (the honesty rule)

Every quote returns **three distinct, explicit** cost lines:

| Line | Meaning |
|---|---|
| `networkGasFee` | Blockchain gas (from the gas oracle, or ChangeNOW's `networkFee`). |
| `liquidityProviderFee` | Third-party DEX / bridge / exchange spread (`fromUsd - toUsd - gas`, floored at zero). |
| `gatewayFee` | **Our** 0.30% (`applyBps`, rounded up). |

Derived totals:

- `totalProviderCostUsdCents = networkGas + liquidity`
- `totalFeeUsdCents = providerCost + gateway`
- `totalDebitUsdCents = fromUsd + gateway`
- `netUsdCents = toUsd` (what the user receives)
- `lineItems[]` sums exactly to `totalFeeUsdCents`

**Partner commission nuance.** ChangeNOW pays a partner revenue share through
`linkId`. That is reported separately as `partnerCommissionUsdCents`
(informational) and is **not** added to `totalFeeUsdCents`. Live policy must
choose **exactly one** collection mechanism (explicit gateway fee *or* partner
share) so a user is never double-charged — this is an open policy decision for
the reviewer.

### 3.5 Test evidence

`npm run swap-router-test` → **78 assertions**, all hermetic (fake HTTP):
currency list parsing (array + envelope, API-key header), min-amount in units
and USD, cross-chain quote (route, units, all three fee lines, partner
commission, TTL, `linkId` in URL), missing-`networkFee` handling, warning
surfacing, same-chain 1inch quote (chain id, token addresses, base units, gas
oracle), non-EVM routing, order creation body + status, 1inch swap calldata, and
error paths (same asset, unsupported chain, malformed responses, bearer key).

---

## 4. How to run Part 3

```bash
# TypeScript swap service (part of the main hermetic suite)
npm run typecheck
npm run swap-router-test          # 78 assertions

# Solidity contracts (isolated package)
cd contracts/proposed
npm install
npm test                          # 18 passing
```

The root `npm test` now runs **20** hermetic files (Part 3 swap tests added).
The contracts are intentionally **not** part of the root build: `hardhat` and
OpenZeppelin are not root dependencies, and the contracts must never be pulled
into the Next.js/Worker bundle.

---

## 5. Activation gaps (what stands between "tested" and "live")

1. **Independent review** — XR-12 (fees/custody/payouts) and XR-13 (contracts /
   on-chain settlement). Not self-certifiable.
2. **Audit** — the contracts are unaudited; a chain-security reviewer must
   review `PaymentFeeSplitter` and `BatchPayoutRouter`.
3. **Testnet rehearsal** — deploy to BSC/Polygon testnet + Tron Nile + a
   ChangeNOW sandbox order; verify split amounts and events on-chain.
4. **Provider accounts & keys** — ChangeNOW API key + `linkId`, 1inch API key,
   provisioned as Worker secrets (not committed).
5. **Policy choice** — gateway fee *or* ChangeNOW partner commission, never both.
6. **Address book** — `adminFeeWallet`, `backendSigner`, `owner`, relayer
   addresses, per-chain deployments.
7. **Wiring** — no route handler imports `src/lib/swap/`; no backend signs
   Free-Tier authorizations or relayer batches yet.

---

## 6. Gate

Nothing in this package resolves an external review. Both deliverables remain
**unwired, undeployed and unaudited** until the XR-12 / XR-13 reviews sign off
and a testnet rehearsal is recorded.

---

## Deployment Status

- **Deployed this round?** **YES — inert code only.** The Part 3 source (and
  Part 1B) was merged and shipped in Worker `6b4404e3…`; **no contract was
  deployed, no swap provider was called, and no live route was wired.**
- **Live version:** `6b4404e3-cc7f-49fd-ac18-e6473a5b9f1b` (rollback
  `046d6e57-e9e2-4ecd-b978-74cb78f91a96`).
- **Local vs live:** the production bundle contains **no Part 3 symbol**
  (verified against `.open-next`); activation remains off.
- **Pending production actions:** independent review (XR-12/XR-13), contract
  audit, testnet rehearsal, provider keys, fee policy choice.
- **Rollback pointer:** `docs/deployment/ROLLBACK_PLAN.md`.
