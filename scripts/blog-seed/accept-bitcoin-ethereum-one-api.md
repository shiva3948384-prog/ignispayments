If your store already takes cards, adding crypto should not mean a second checkout codebase. The whole point of a payment API is that one request creates a payment, one webhook tells you it succeeded, and the rest is someone else's infrastructure.

This walkthrough shows the full loop with IgnisPayments: create a payment, redirect the buyer, verify the webhook, and handle the states your order system needs.

# What you get

IgnisPayments is a custodial gateway with a single REST API:

- **18 coins and networks** accepted through the same endpoint — Bitcoin, Ethereum, USDT, USDC, SOL, BNB, TRX, TON, DOGE, LTC, BCH, AVAX, POL, DAI, LINK and more.
- **Automatic settlement in USDT-BEP20**, so you hold one balance.
- **Hosted checkout** with a live QR code, countdown and status page.
- **HMAC-signed webhooks** with retries and replay.
- **1,200 requests per minute** per API key, plenty for a storefront.

# Step 1 — authenticate

Create a merchant account, confirm your email, and copy the `igp_live_...` key from the dashboard. Send it as a bearer token:

```bash
curl https://ignispayments.in/api/v1/ping \
  -H "Authorization: Bearer igp_live_xxx"
```

A `200` with `"ok": true` means the key works. Keep it on your server; never ship it to a browser.

# Step 2 — create a payment

Price the order in USD. The gateway returns the exact coin amount, a deposit address and a checkout URL.

```bash
curl -X POST https://ignispayments.in/api/v1/payment \
  -H "Authorization: Bearer igp_live_xxx" \
  -H "Content-Type: application/json" \
  -d '{
    "amount": 49.99,
    "order_id": "ORD-1042",
    "order_description": "Pro plan — November",
    "callback_url": "https://shop.example.com/api/crypto/ipn",
    "success_url": "https://shop.example.com/orders/1042?paid=1",
    "cancel_url": "https://shop.example.com/cart"
  }'
```

Two fields do most of the work:

- **`order_id`** is your reference and your idempotency key. Retries with the same value return the same payment, so a flaky network cannot double-charge a customer.
- **`callback_url`** is where the signed webhook goes. It must be a public HTTPS URL.

The response includes `checkout_url`. Redirect the buyer there. If they would rather stay on your site, the same response has the `address`, `amount` and `currency` so you can render your own screen.

# Step 3 — let the buyer pay

The hosted checkout handles the hard parts:

- A **QR code** with the address (and amount where the network supports it) that works in Binance, Trust Wallet, MetaMask and any standard wallet.
- A **countdown** to the invoice expiry, defaulting to 30 minutes.
- **Live status** polling, so the page flips to "processing" as soon as the transaction is seen and to "paid" once it reaches confirmations.
- A **coin switcher**, if you did not fix the currency, so a buyer without the exact coin can pay with another.

No wallet connection, no seed phrase, no gas setup on the buyer's side beyond sending the transfer.

# Step 4 — receive the webhook

When the payment status changes, we POST JSON to your `callback_url`, signed with your webhook secret:

```
X-IgnisPayments-Signature: sha256=<hmac>
X-IgnisPayments-Event: payment.finished
X-IgnisPayments-Delivery: <unique id>
```

Verify it before trusting it:

```js
import crypto from "node:crypto";

const expected =
  "sha256=" +
  crypto
    .createHmac("sha256", process.env.IGNISPAYMENTS_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");

if (expected !== req.headers["x-ignispayments-signature"]) {
  return res.status(401).end();
}
```

Use the **raw** request body — re-serialising the JSON changes the bytes and breaks the signature. Return any `2xx` within ten seconds. If your endpoint is down, we retry with backoff for up to 24 hours, and the delivery id lets you de-duplicate.

# Step 5 — handle the states

Fulfil only on `finished`. The other states exist so you can react sensibly:

- **waiting** — address issued, nothing seen yet.
- **confirming** — the amount arrived, waiting for confirmations. Show "processing".
- **finished** — enough confirmations. This is your green light.
- **partially_paid** — less than the exact amount; the invoice stays open so the buyer can top up.
- **overpaid** — more than expected; settle the difference with the customer.
- **underpaid** — the window closed short; refund or follow up.
- **expired** — nothing arrived before the deadline.
- **cancelled** — the buyer backed out before paying.
- **refunded** — money was returned.

Store the `payment_id` and `txid` against the order. They are your audit trail.

# Step 6 — get paid

Your balance is credited in **USDT-BEP20** at the invoice price. Turn on **auto-withdraw** to have it sent to your BEP20 wallet on a schedule, or withdraw manually from the dashboard once you reach the $1 minimum. Either way the payout is a normal BEP20 transfer you can verify on-chain.

# Testing before launch

1. Create an invoice for a small amount.
2. Pay it from your own wallet.
3. Confirm the webhook arrives and the signature verifies.
4. Confirm your order system fulfils exactly once.
5. Withdraw the balance and check the txid.

If all five pass, you are done. The gateway handles the chain; you handle the order.

# Common integration mistakes

- Fulfilling on the checkout redirect instead of the webhook. A buyer can close the tab after paying; the redirect is a convenience, not proof.
- Comparing the signature as a normal string instead of a constant-time check. Use your language's timing-safe compare.
- Forgetting idempotency. If your webhook handler runs twice, the order must not ship twice — key on `payment_id`.
- Blocking the webhook on slow work. Acknowledge first, process the order asynchronously.

# Start building

Create a merchant account, grab a key, and send one test payment. The API reference covers every field, status and error code, and the hosted checkout means you can accept crypto before you finish your own UI.