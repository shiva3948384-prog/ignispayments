"USDT" is not one network. The same stablecoin exists on BNB Smart Chain (BEP20), Ethereum (ERC-20), Tron (TRC-20), Solana, Polygon and several more. They all track the dollar, but they do not cost the same to move — and that difference decides where your money should land.

This article compares the three networks merchants meet most often, and explains why a payment gateway usually settles on BNB Smart Chain.

# The short version

- **BEP20 (BNB Smart Chain):** cents to move, seconds to confirm, accepted by every major exchange and wallet. The default for high-volume settlement.
- **ERC-20 (Ethereum):** the most liquid and most battle-tested, but gas can cost more than the transfer itself during busy periods.
- **TRC-20 (Tron):** cheap and fast, widely used in Asia, but less universally supported by merchant tooling.

If your goal is "move small amounts often without losing money to fees", BEP20 wins. If your goal is "park a large treasury in the most liquid venue", ERC-20 still has the deepest ecosystem.

# Why fees differ so much

Every transfer is a transaction on a blockchain, and every blockchain prices computation differently.

On Ethereum, a simple USDT transfer can consume tens of thousands of gas units, and the base fee rises sharply when demand spikes. A transfer that costs a few cents at 2 a.m. can cost several dollars during a mint or a market crash. That is fine for a $50,000 treasury move. It is painful for a $20 sale.

On BNB Smart Chain, the same transfer uses a similar amount of gas, but the gas price is a fraction of Ethereum's. In practice a USDT-BEP20 transfer costs well under a cent at normal network conditions. That predictability is what makes it suitable for merchant payouts, where you might send dozens of small withdrawals a day.

Tron sits in between: cheap and fast, but with its own account-activation quirks and a wallet ecosystem that is stronger in some regions than others.

# "But is BEP20 safe?"

This is the right question to ask. A few points settle it:

- **USDT-BEP20 is issued by Tether**, the same issuer as ERC-20 and TRC-20. It is backed by the same reserves and redeemable through the same channels.
- **BNB Smart Chain is secured by a large validator set** and has processed billions of transactions. It is not a research project.
- **The risk is operational, not cryptographic.** The dangerous mistakes are sending to the wrong network, pasting a wrong address, or approving a malicious contract — and those apply to every chain.

The practical rule is simple: **the network must match on both ends.** Sending ERC-20 USDT to a BEP20 address is a loss in most cases. Always copy the address from the destination wallet's "receive" screen, where the network is fixed for you.

# Why IgnisPayments settles in USDT-BEP20

A gateway has to pick one settlement rail. We picked BEP20 for four reasons:

1. **Low, predictable cost.** Moving a merchant's balance should not eat the balance. BEP20 keeps transfers in the fractions of a cent.
2. **Fast finality.** Seconds, not minutes, which matters for auto-withdraw and for merchants who want their money promptly.
3. **Universal support.** Binance, Trust Wallet, MetaMask, Ledger, OKX, Bybit and virtually every other wallet and exchange support BEP20 USDT.
4. **Clean conversion path.** BNB and USDT-BEP20 convert on-chain automatically. Other coins are converted and settled into the same asset, so a merchant holds exactly one balance.

That last point is underrated. A merchant with one settlement asset has one balance, one withdrawal flow and one line in their accounting software.

# How the conversion works

When a buyer pays in a coin that is not USDT-BEP20, the value has to be converted. IgnisPayments charges a **0.5% swap fee** for that, and **0% when the buyer pays directly in USDT-BEP20** because nothing needs to change.

The conversion never happens at a loss to the merchant: the credit you see is the dollar value of the sale, and the fee is charged to the buyer on top of the invoice, not subtracted from your balance.

# What about receiving on multiple networks?

You can. Nothing stops you from also holding ERC-20 or TRC-20 USDT in a personal wallet. But keep the two jobs separate:

- **Settlement** is the rail your gateway uses to pay you. Keep it simple and cheap: BEP20.
- **Treasury** is where you park long-term holdings. Move larger sums there deliberately, when gas is cheap, and not on every sale.

Mixing the two is how merchants end up paying Ethereum gas on a $12 payout.

# A note on bridges

Cross-chain bridges let you move USDT from one network to another, but they add smart-contract risk and a fee. For most merchants the cheaper route is an exchange: deposit on one network, withdraw on another. It is custodial for a few minutes, but it is well understood and usually free or near-free for stablecoins.

# The takeaway

Pick the settlement network that matches your transaction sizes. For a business accepting many small payments, that is almost always **USDT-BEP20**: cheap enough that fees never decide whether a sale is worth it, fast enough that payouts feel instant, and supported everywhere your customers already are.

IgnisPayments settles every payment there by default — one balance, one withdrawal flow, no network roulette.