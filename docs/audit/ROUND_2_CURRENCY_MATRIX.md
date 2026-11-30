# Round 2 — Currency Capability Matrix

Harness: `scripts/audit/currency-matrix.ts` — **44 passed, 0 failed**, offline.
Fixture source: `src/lib/audit/currencyFixtures.ts`.

Outputs:
- `docs/audit/ROUND_2_CURRENCY_CAPABILITY_MATRIX.csv` (813 lines = 1 header + 812 rows)
- `docs/audit/CURRENCY_CAPABILITY_MATRIX.csv` (refreshed, unchanged format)

---

## 1. The Round 1 defect

Round 1's fixture carried only **65 distinct symbols**. That is too thin to
exercise symbol/network ambiguity, memo requirements, or maintenance states.
Round 2 raises coverage and, crucially, stops conflating "distinct symbols" with
"asset-network combinations".

## 2. Round 2 counts (measured, not claimed live)

| Metric | Value |
|---|---|
| **Distinct symbols** | **360** (asserted ≥ 350) |
| **Asset-network combinations** (rows) | **812** |
| App-supported pairs | 18 |
| Provider-declared fixtures | 671 |
| Synthetic fixtures | 123 |
| Independently-verified capabilities | 41 |
| Unsupported (capability,row) cells | 4301 |
| Rows in maintenance | 7 |
| Rows requiring a memo/tag | 6 |

The fixture asserts `uniqueSymbols ≥ 350` **and** reports the combination count
**separately**, so "360 symbols" can never be read as "360 live assets". The CSV
is keyed by `id` (e.g. `USDT.BEP20`), one row per **(symbol, network)**.

## 3. The seven capabilities

Every row carries seven capability booleans:

`checkout`, `deposit`, `exchange`, `swap`, `settlement`, `withdrawal`, `payout`.

Plus per-row: `decimals`, `min_simulated_amount`, `max_simulated_amount`,
`requires_memo`, `maintenance`, and provenance/verification columns.

## 4. Provenance and verification (no trust inflation)

| `provenance` | Meaning |
|---|---|
| `LIVE_DECLARED` | present in the live currency list (`src/lib/currencies.ts`) |
| `PROVIDER_DECLARED` | declared by a provider fixture |
| `SYNTHETIC` | generated for coverage |

`verification` is `LIVE_VERIFIED` only for independently checked rows;
provider-declared rows are `PROVIDER_DECLARED_UNVERIFIED`. **Only
`USDT.BEP20` is treated as live settlement/withdrawal/payout.** Synthetic rows
have **all capabilities false** — they pad symbol coverage and nothing else.

## 5. Same symbol, different network

The matrix makes the `USDT` ambiguity explicit: `USDT.BEP20`, `USDT.TRC20` and
`USDT.ERC20` are three rows with the same symbol, different decimals (18 / 6 / 6),
different min/max, and independent capabilities. They are **never** a direct
transfer. This is exercised end-to-end in `ROUND_2_CHANGENOW_LIFECYCLE.md`.

## 6. Memo / tag and maintenance

- `requires_memo: true` for 6 rows (e.g. XRP, TON). A checkout to such an asset
  must collect a destination tag/memo; the matrix records it.
- `maintenance: true` for 7 rows. Maintenance rows are excluded from quoting.

## 7. Min / max

`min_simulated_amount` / `max_simulated_amount` are per row. The lifecycle
harness enforces them (below-min and above-max quotes are rejected). These are
**simulated** bounds, labelled as such in the column name.

## 8. What the matrix does **not** claim

- Not "350+ live currencies". Live settlement/withdrawal/payout remains
  **USDT.BEP20 only**.
- Not that provider-declared capabilities are real. Those rows are explicitly
  `PROVIDER_DECLARED_UNVERIFIED`.
- Min/max are simulation bounds, not provider guarantees.

---

ISOLATED DEVELOPMENT AND SIMULATION ONLY — PRODUCTION FINANCIAL EXECUTION BLOCKED PENDING INDEPENDENT SPECIALIST REVIEW AND AUTHORIZED OPERATOR APPROVAL.
