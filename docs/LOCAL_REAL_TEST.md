# Local real-money rehearsal (XRP -> USDT -> payout)

This is the checklist for the first **real-funds** rehearsal. It is deliberately
local and isolated: no production deploy, no production database, no committed
keys.

> Status: the code paths below are built and have passed mocked/isolated tests.
> A real provider order has **not** been executed yet. Do not advertise
> "650 assets accepted" until this rehearsal succeeds.

## What you need

1. A **rotated** ChangeNOW API key. Never paste it into chat or commit it.
2. A dedicated **test wallet mnemonic** (not the production seed). Put it in
   `.env.local`, which is gitignored.
3. A USDT-BEP20 address to receive the converted funds (your own wallet).
4. A small amount of XRP (the test invoice can be $0.20; the observed provider
   minimum is ~0.041 XRP).
5. A local database file (SQLite). Do not point `DATABASE_URL` at Supabase.

## 1. Local environment

Create `.env.local` in the repository root (never commit it):

```dotenv
DATABASE_URL="file:./local-real.db"
APP_URL="http://localhost:3012"
APP_SECRET="<32+ random chars>"
WALLET_MNEMONIC="<dedicated test seed, 12/24 words>"
NETWORK="mainnet"
CHANGENOW_API_KEY="<rotated key>"
CHANGENOW_LINK_ID="<your partner link id>"
AUTO_PAYOUT_ENABLED="false"
SWAP_ENABLED="false"
WATCHER_ENABLED="false"
```

`AUTO_PAYOUT_ENABLED=false` keeps automatic payouts off during the pay-in test.
Cross-chain **pay-in** still works; it needs a settlement address (next step).

## 2. Create the schema and start the app

```powershell
$env:DATABASE_URL="file:./local-real.db"
npx prisma db push --skip-generate
npm run build:next
npx next start -p 3012
```

Open `http://localhost:3012`, sign up as a merchant, and create an API key on
`/dashboard/api-keys`.

## 3. Set the settlement address

Log in as the admin (`/admin/login`), open **Settings**, and set the
**USDT-BEP20 payout address** to the wallet that should receive the converted
funds. Cross-chain pay-in fails closed if this is empty and auto-payout is off.

## 4. Create a cross-chain invoice

Use the merchant API key:

```powershell
curl.exe -X POST http://localhost:3012/api/v1/payment `
  -H "Authorization: Bearer igp_live_..." `
  -H "content-type: application/json" `
  -d '{\"amount\":\"0.20\",\"currency\":\"XRP\",\"order_id\":\"xrp-rehearsal-1\"}'
```

Open the returned `checkout_url`. The page shows:

- the exact XRP amount,
- the provider's pay-in address,
- a memo/destination tag when the provider requires one.

Send **exactly** that amount on the XRP Ledger. If a memo/tag is shown, include
it. Do not send a different asset or network.

## 5. Verify

The checkout polls the provider. A successful order moves to `finished` and the
merchant ledger is credited in USDT-BEP20. Check:

- checkout status becomes **finished**,
- the dashboard payment shows `XRP` as the pay-in asset and the credited USDT,
- the merchant balance increases by the settled USDT,
- the webhook (`payment.finished`) includes `payin_currency`, `payin_amount`,
  `payin_extra_id`, and `expected_usdt`.

Also run the negative checks on a second invoice:

- send less than the quoted amount -> `underpaid`, not credited,
- let the order expire -> `expired`, not credited.

## 6. Payout rehearsal

After the pay-in settles:

1. Go to **Instant Withdrawals**.
2. Choose the payout asset (e.g. XRP), enter the destination address, request a
   small withdrawal.
3. With `AUTO_PAYOUT_ENABLED=false`, the request stays queued for the operator.
   Set it to `true` only for the duration of the test if you want the automatic
   path, or use the admin **Pay cross-chain** action.
4. Verify the provider order reaches `finished` and the withdrawal becomes
   `paid` with the payout txid.

## Safety rules

- Never commit `.env.local`, keys, or the mnemonic.
- Never use the production mnemonic for this rehearsal.
- Start with the smallest amount the provider minimum allows.
- If a deposit is sent without the memo/tag, stop and reconcile with the
  provider; do not retry the same order.
- Production financial execution remains blocked until this rehearsal and an
  independent review are complete.
