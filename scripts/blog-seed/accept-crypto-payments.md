Crypto payments used to be a science project. You ran a node, generated addresses by hand, watched a block explorer, and prayed the price did not move before you could convert. In 2026 none of that is necessary — but the choices still matter.

This guide explains the three ways to accept crypto, what actually happens between a buyer tapping "pay" and money landing in your account, and the checklist we would use if we were launching a store today.

# The three ways to accept crypto

**1. Self-hosted nodes.** You run Bitcoin, Ethereum and other nodes, generate addresses, and reconcile deposits yourself. Maximum control, maximum maintenance. One missed upgrade and you stop seeing payments.

**2. A payment gateway.** A provider gives you checkout pages, address generation, chain monitoring and webhooks. You integrate once and stop thinking about infrastructure. This is what most merchants want.

**3. Direct wallet transfers.** You post a wallet address and ask buyers to send money. It works for donations, but it is impossible to reconcile at scale: no order matching, no confirmations, no refunds, no audit trail.

A gateway is the only option that scales without a dedicated blockchain team. The interesting question is *how* the gateway settles.

# What a modern checkout actually does

When a buyer chooses a coin, a good gateway does five things:

- Issues a **fresh deposit address** for that payment, so two orders never collide.
- Locks the **coin amount** at a live rate, with a countdown, so the price cannot drift mid-payment.
- Watches the chain and waits for **enough confirmations** before calling the payment final.
- Fires a **signed webhook** to your server the moment the status changes.
- **Settles** the value in the currency you actually want to hold.

That last step is where most of the cost and complexity hides. If you accept ten coins and keep ten balances, you are now a small exchange. If the gateway converts everything into one settlement asset, your accounting stays simple.

# Settle in a stablecoin, not in volatility

A merchant does not want to be long Bitcoin because a customer paid with Bitcoin. You want the dollar value of the sale. That is why IgnisPayments credits every payment in **USDT on BNB Smart Chain (BEP20)** regardless of which coin the buyer used.

The buyer pays in the coin they already hold — BTC, ETH, USDT, USDC, SOL, BNB, TRX, TON and more — and your balance is denominated in USDT. No exposure, no conversion spreadsheet.

# The fee model, in plain numbers

IgnisPayments keeps the pricing deliberately boring:

- A flat **$0.01 network (gas) fee** is added to each payment, in the buyer's coin.
- A **0.5% swap fee** applies when the paid coin has to be converted to USDT. Paying in **USDT-BEP20 carries 0% swap**, because no conversion is needed.
- A **5% commission** applies when you withdraw, and that is the only gateway cut taken from your money.

So a $100 USDT-BEP20 invoice costs the buyer $100.01. A $100 Bitcoin invoice costs the buyer $100.01 plus 0.5% of the coin value. Your balance is credited with the $100, not the fees.

# A five-minute integration

Create a payment with one request. You price it in USD; the gateway returns a hosted checkout URL and a fresh address.

```bash
curl -X POST https://ignispayments.in/api/v1/payment \
  -H "Authorization: Bearer igp_live_xxx" \
  -H "Content-Type: application/json" \
  -d '{"amount": 49.99, "order_id": "ORD-1042", "callback_url": "https://shop.example.com/ipn"}'
```

Send the buyer to the returned `checkout_url`. When the payment confirms, your `callback_url` receives a JSON body signed with `X-IgnisPayments-Signature`. Verify the HMAC, check the status is `finished`, then fulfil the order.

Everything is idempotent on `order_id`: retrying the same request returns the existing payment instead of creating a duplicate. That single detail prevents most double-charge bugs.

# The security checklist

- **Verify every webhook signature.** Never trust an unsigned callback, even if the URL is secret.
- **Fulfil on `finished`, not `confirming`.** Confirmations exist for a reason.
- **Keep the API key server-side.** The hosted checkout exists so your browser never needs the key.
- **Double-check payout addresses.** On-chain transfers are final.
- **Log the payment id and txid.** They are your audit trail if a customer disputes a charge.

# Frequently asked questions

**Do I need to hold crypto to start?** No. You need a BEP20 wallet to receive USDT withdrawals, and that is it.

**What is the minimum payment?** Invoices are priced in USD. Because the gas fee is fixed at $0.01, the smallest practical invoice is around $1.

**How fast is settlement?** USDT-BEP20 confirms in seconds. Your balance is credited when the payment reaches the required confirmations, and auto-withdraw can pay it out on a schedule.

**Can I refund a buyer?** Yes. Refunds are paid in USDT-BEP20 to an address the buyer supplies, and a `payment.refunded` webhook fires when the refund is sent.

# Where to start

If you already have a checkout flow, the fastest path is: create one test payment, confirm the webhook arrives, then wire it into your order system. You can be live the same afternoon.