"What does it actually cost?" is the first question every merchant asks about crypto payments — and the one most providers answer with a wall of asterisks.

This article breaks down the three fees you will meet, shows a worked example, and explains how to keep the total near zero without sacrificing reliability.

# The three fees

Almost every crypto payment involves some combination of these:

1. **Network gas.** The blockchain charges to move value. Someone has to pay it.
2. **Swap or conversion spread.** If the buyer pays in a coin you do not hold, that coin must be converted.
3. **Withdrawal commission.** What the gateway charges to send your balance out.

Confusingly, providers bundle these differently. Some hide gas inside a "processing fee". Some advertise "0% fees" and take the difference in the exchange rate. The only honest comparison is the total cost per dollar settled.

# IgnisPayments' model

We use three explicit, separate fees:

- **Flat $0.01 gas fee per payment**, added on top of the invoice in the buyer's coin.
- **0.5% swap fee** when the buyer's coin is not USDT-BEP20. **0%** when it is.
- **5% commission on withdrawals.** This is the only cut taken from your money.

That is it. No monthly fee, no setup fee, no per-seat fee, no charge for creating payment links or issuing API keys.

# Why a flat gas fee is unusual

Most gateways pass through whatever the network charged, which means your cost changes with congestion. A flat fee is a promise: the buyer always pays one cent, and the operator absorbs the variance. It also makes invoices predictable, which matters for checkout conversion — a buyer who sees "plus network fee (calculated at send time)" hesitates.

The trade-off is that the operator must keep gas wallets funded. We handle that with automatic sweeps and a small BNB reserve, so the buyer never sees a "gas unavailable" error.

# A worked example

**Scenario A — $100 paid in USDT-BEP20.**

- Invoice: $100.00
- Gas fee: $0.01
- Swap fee: 0% (already the settlement coin)
- Buyer sends: **$100.01** worth of USDT-BEP20
- Merchant credited: **$100.00**

**Scenario B — $100 paid in Bitcoin.**

- Invoice: $100.00
- Gas fee: $0.01
- Swap fee: 0.5% = $0.50
- Buyer sends: **$100.51** worth of BTC
- Merchant credited: **$100.00**

In both cases the merchant is credited the full $100. The fees are paid by the buyer on top, which is exactly how card processing works — the customer pays the sticker price and the processor's cost is baked into the merchant's rate.

**Scenario C — withdrawing $100.**

- Requested: $100.00
- Withdrawal commission (5%): $5.00
- Merchant receives: **$95.00 USDT-BEP20**

The 5% applies to the withdrawal request, not to each payment. A merchant who lets their balance grow and withdraws once a month pays 5% once, not 5% per sale.

# Is 0.5% for a swap fair?

A swap is not free to perform. Converting an arbitrary coin into USDT-BEP20 means trading on a decentralized exchange, which charges a liquidity-provider fee and can suffer slippage. The 0.5% covers that and keeps the conversion from running at a loss.

For context, card processors typically charge 2.9% plus a fixed fee, and many crypto gateways charge 1% or more on every transaction. A 0.5% conversion fee on non-stablecoin payments — and zero on USDT-BEP20 — is deliberately at the low end.

# How to pay the least

- **Let buyers pay in USDT-BEP20 when possible.** It is the only coin with a 0% swap fee.
- **Batch your withdrawals.** The 5% is per withdrawal, so one larger withdrawal beats five small ones.
- **Price in USD, not in coin.** Your invoice amount is fixed at creation, so price swings during checkout do not change what you are owed.
- **Use auto-withdraw for regular payouts.** It removes manual work and keeps the cadence predictable.

# What "no hidden fees" actually means

It means you can compute your cost before you sign up:

```
total cost = $0.01 + (0.5% of invoice, non-USDT-BEP20 only) + (5% of each withdrawal)
```

If a provider cannot give you a formula that simple, assume the difference is somewhere in the exchange rate.

# Frequently asked questions

**Who pays the gas fee?** The buyer, in their own coin, added to the invoice total. It never comes out of your balance.

**Does the 5% apply to refunds?** No. The withdrawal commission applies when you withdraw your balance. Refunds are a separate flow and are paid in USDT-BEP20.

**Is there a minimum withdrawal?** Yes, $1. Smaller balances stay in your account until they reach the threshold.

**Are there fees for creating payments, links or API keys?** No. Those are free; you only pay the three fees above.

# The bottom line

Crypto payment fees are small — but only if they are transparent. A flat cent for gas, half a percent for a swap, and five percent when you cash out is a model you can plan around. Everything else should be visible in your balance, not buried in a rate.