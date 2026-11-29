# PROPOSED IgnisPayments smart contracts

> **Status: PROPOSED · UNAUDITED · NOT DEPLOYED.** These contracts are a design
> artifact staged for independent review (register gate **XR-13**). They have
> been compiled with `solc 0.8.20` and exercised by a local Hardhat test suite,
> but they have **not** been audited, tested on a public testnet, or deployed.
> Do not use with real funds.

| Contract | Purpose |
|---|---|
| `contracts/PaymentFeeSplitter.sol` | Non-custodial pay-in router: splits an incoming native/ERC-20 payment atomically 99.70% → merchant / 0.30% → admin fee wallet, or 100% → merchant for a backend-signed Free Tier payment. |
| `contracts/BatchPayoutRouter.sol` | Multi-recipient ERC-20 / native payouts in one transaction, with a flat per-recipient gateway fee routed to the admin fee wallet. |
| `contracts/mocks/MockERC20.sol` | Test-only ERC-20. Not for production. |

## Toolchain

Isolated from the app build. `@openzeppelin/contracts` is pinned to **5.0.2**
(5.x later releases raise the pragma to `^0.8.24`; these contracts target
`^0.8.20`).

```bash
cd contracts/proposed
npm install
npm test          # hardhat compile + mocha/ethers tests
```

## Test evidence

`npm test` → **18 passing**:

- `PaymentFeeSplitter` (10): defaults, native 99.70/0.30 split + event,
  fee-up/no-dust rounding, ERC-20 split, signed Free Tier 100%, replay reject,
  expiry reject, wrong-key reject, fee cap + owner-only admin, pause, token
  rescue.
- `BatchPayoutRouter` (8): defaults, ERC-20 self batch + flat fee, native batch
  with exact funding, relayer happy path with merchant EIP-712 signature +
  replay reject, non-relayer / forged-signature reject, array length + 500-cap
  validation, owner-only rescue, pause.

## Deployment

`scripts/deploy.cjs` prints a plan and only broadcasts with
`IGNIS_CONFIRM_DEPLOY=DEPLOY`. It never holds a key. See the script header.

## Security notes / known limitations

- Contracts are **UNAUDITED**; see `docs/architecture/PART3_CONTRACTS_AND_CROSSCHAIN_SWAP.md`.
- `PaymentFeeSplitter` trusts a single `backendSigner` for Free Tier; key
  custody/rotation is an operational control, not enforced on-chain.
- Native payouts send to arbitrary recipients (`Address.sendValue`), so a
  reverting recipient reverts the whole batch (atomic by design).
- No upgradeability: a bug requires redeploying and migrating.